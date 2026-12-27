import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeFrame, FrameDecoder } from '../../src/shared/frames';
import { resolvePaths, type Paths } from '../../src/shared/paths';
import { FLOW, PROTOCOL_VERSION, type ClientMessage, type DaemonMessage } from '../../src/shared/protocol';
import * as headlessNs from '@xterm/headless';
import { cjsExport } from '../../src/daemon/cjs';
import { silentLogger } from '../../src/daemon/log';
import { Registry } from '../../src/daemon/registry';
import { startHookServer } from '../../src/daemon/hooks';
import { DaemonServer } from '../../src/daemon/server';
import { Store } from '../../src/daemon/store';

/** An in-process daemon on a temp home, with shells whose HOME is an empty temp dir (no user dotfiles). */
export class TestDaemon {
  readonly paths: Paths;
  readonly shellHome: string;
  registry!: Registry;
  server!: DaemonServer;
  private hooks: import('node:http').Server | null = null;
  private readonly root: string;

  constructor(readonly opts: { shell?: string; zshIntegrationDir?: string | null; env?: Record<string, string> } = {}) {
    this.root = mkdtempSync(join(tmpdir(), 'sb-'));
    this.paths = resolvePaths(join(this.root, 'h'));
    this.shellHome = join(this.root, 'home');
    mkdirSync(this.shellHome, { recursive: true });
    // An empty .zshrc keeps zsh from offering its new-user setup menu.
    writeFileSync(join(this.shellHome, '.zshrc'), '');
  }

  async start(): Promise<void> {
    const store = new Store(this.paths.sessionsDir, silentLogger);
    let server: DaemonServer | null = null;
    this.registry = new Registry(
      {
        shell: this.opts.shell ?? '/bin/zsh',
        version: '0.0.0-test',
        hookSock: this.paths.hookSock,
        scrollback: 10_000,
        zshIntegrationDir: this.opts.zshIntegrationDir ?? null,
        baseEnv: {
          PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
          HOME: this.shellHome,
          USER: process.env.USER ?? 'test',
          SHELL: this.opts.shell ?? '/bin/zsh',
          ...this.opts.env,
        },
        log: silentLogger,
      },
      store,
      (msg) => server?.broadcast(msg),
    );
    server = new DaemonServer(this.registry, { version: '0.0.0-test' }, silentLogger);
    this.server = server;
    this.registry.restoreAll();
    this.hooks = await startHookServer(this.paths.hookSock, (sid, ev) => this.registry.get(sid)?.claudeEvent(ev), silentLogger);
    await server.listen(this.paths.daemonSock);
  }

  /** Simulates the daemon dying: sockets and processes go, records stay on disk. */
  crash(): void {
    this.hooks?.close();
    this.server.close();
    this.registry.disposeAll();
  }

  stop(): void {
    this.crash();
    rmSync(this.root, { recursive: true, force: true });
  }
}

type Pred = (m: DaemonMessage) => boolean;

export class TestClient {
  readonly messages: DaemonMessage[] = [];
  private cursor = 0;
  private waiters: Array<{ pred: Pred; resolve: (m: DaemonMessage) => void }> = [];
  private readonly unacked = new Map<string, number>();
  private closed = false;

  private constructor(
    private readonly socket: Socket,
    private readonly autoAck: boolean,
  ) {
    const decoder = new FrameDecoder((json) => this.receive(JSON.parse(json) as DaemonMessage));
    socket.on('data', (chunk: Buffer) => decoder.push(chunk));
    socket.on('close', () => {
      this.closed = true;
    });
  }

  static async connect(path: string, opts: { autoAck?: boolean; hello?: boolean } = {}): Promise<TestClient> {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const s = connect(path, () => resolve(s));
      s.once('error', reject);
    });
    const client = new TestClient(socket, opts.autoAck ?? true);
    if (opts.hello !== false) {
      client.send({ t: 'hello', protocol: PROTOCOL_VERSION, role: 'window' });
      await client.next((m) => m.t === 'welcome');
    }
    return client;
  }

  send(msg: ClientMessage): void {
    this.socket.write(encodeFrame(JSON.stringify(msg)));
  }

  /** Resolves with the first message from the read cursor on that matches, consuming up to it. */
  next<T extends DaemonMessage = DaemonMessage>(pred: Pred, timeoutMs = 15_000): Promise<T> {
    for (let i = this.cursor; i < this.messages.length; i += 1) {
      const m = this.messages[i]!;
      if (pred(m)) {
        this.cursor = i + 1;
        return Promise.resolve(m as T);
      }
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms waiting for a message`)), timeoutMs);
      this.waiters.push({
        pred,
        resolve: (m) => {
          clearTimeout(timer);
          this.cursor = this.messages.length;
          resolve(m as T);
        },
      });
    });
  }

  /** Everything this client saw for a terminal: its last snapshot, then the data after it. */
  screenStream(id: string): string {
    let out = '';
    for (const m of this.messages) {
      if (m.t === 'snapshot' && m.id === id) out = m.data;
      else if (m.t === 'data' && m.id === id) out += m.data;
    }
    return out;
  }

  async waitForOutput(id: string, needle: string | RegExp, timeoutMs = 15_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const hit = () => (typeof needle === 'string' ? this.screenStream(id).includes(needle) : needle.test(this.screenStream(id)));
    while (!hit()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${String(needle)}; tail: ${JSON.stringify(this.screenStream(id).slice(-300))}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  close(): void {
    if (!this.closed) this.socket.destroy();
  }

  private receive(m: DaemonMessage): void {
    this.messages.push(m);
    if (this.autoAck && m.t === 'data') {
      const n = (this.unacked.get(m.id) ?? 0) + m.data.length;
      if (n >= FLOW.ackChars) {
        this.send({ t: 'ack', id: m.id, chars: n });
        this.unacked.set(m.id, 0);
      } else {
        this.unacked.set(m.id, n);
      }
    }
    const i = this.waiters.findIndex((w) => w.pred(m));
    if (i >= 0) this.waiters.splice(i, 1)[0]!.resolve(m);
  }
}

export const stripAnsi = (s: string): string =>
  // CSI, OSC (BEL or ST terminated), and two-char escapes.
  s.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '');

/** What a terminal of this size would show after the stream: redraws applied, not just escapes stripped. */
export function renderScreen(stream: string, cols: number, rows: number, scrollback = 10_000): Promise<string> {
  const Terminal = cjsExport<typeof headlessNs.Terminal>(headlessNs, 'Terminal');
  const t = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
  return new Promise((resolve) => {
    t.write(stream, () => {
      const b = t.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < b.length; i += 1) lines.push(b.getLine(i)?.translateToString(true) ?? '');
      t.dispose();
      resolve(lines.join('\n'));
    });
  });
}
