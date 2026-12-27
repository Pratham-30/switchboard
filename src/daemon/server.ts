import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { encodeFrame, FrameDecoder } from '../shared/frames';
import {
  PROTOCOL_VERSION,
  type ClientRole,
  type CreateOptions,
  type DaemonMessage,
  type StartupAction,
} from '../shared/protocol';
import type { Logger } from './log';
import type { Registry } from './registry';
import type { Peer } from './session';

const HELLO_TIMEOUT_MS = 5_000;
const MAX_INPUT_CHARS = 1_000_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 4096): v is string => typeof v === 'string' && v.length <= max;
const isInt = (v: unknown): v is number => Number.isInteger(v);

function sanitizeStartup(v: unknown): StartupAction | undefined {
  if (!isObj(v)) return undefined;
  if (v.kind === 'command' && isStr(v.command)) return { kind: 'command', command: v.command };
  if (v.kind === 'claude-resume' && isStr(v.sessionId, 64)) return { kind: 'claude-resume', sessionId: v.sessionId };
  return undefined;
}

function sanitizeCreate(o: Obj): CreateOptions {
  return {
    cols: isInt(o.cols) ? o.cols : 80,
    rows: isInt(o.rows) ? o.rows : 24,
    cwd: isStr(o.cwd) ? o.cwd : undefined,
    name: isStr(o.name, 200) ? o.name : null,
    color: isStr(o.color, 32) ? (o.color as CreateOptions['color']) : null,
    workspaceId: isStr(o.workspaceId, 200) ? o.workspaceId : null,
    startup: sanitizeStartup(o.startup),
  };
}

class Conn implements Peer {
  private static seq = 0;
  readonly id = ++Conn.seq;
  role: ClientRole | null = null;
  private readonly decoder: FrameDecoder;

  constructor(
    readonly socket: Socket,
    onMessage: (conn: Conn, msg: unknown) => void,
    log: Logger,
  ) {
    this.decoder = new FrameDecoder((json) => {
      let msg: unknown;
      try {
        msg = JSON.parse(json);
      } catch {
        return;
      }
      onMessage(this, msg);
    });
    socket.on('data', (chunk: Buffer) => {
      try {
        this.decoder.push(chunk);
      } catch (e) {
        log.warn(`dropping client ${this.id}: ${String(e)}`);
        socket.destroy();
      }
    });
  }

  send(msg: DaemonMessage): void {
    if (!this.socket.destroyed && this.socket.writable) this.socket.write(encodeFrame(JSON.stringify(msg)));
  }
}

// Unix socket only, 0600 in a 0700 dir: anything that reaches it can type into a login shell.
export class DaemonServer {
  private server: Server | null = null;
  private readonly conns = new Set<Conn>();
  onShutdownRequest: (() => void) | null = null;

  constructor(
    private readonly registry: Registry,
    private readonly info: { version: string },
    private readonly log: Logger,
  ) {}

  get clientCount(): number {
    return this.conns.size;
  }

  broadcast(msg: DaemonMessage): void {
    for (const c of this.conns) if (c.role) c.send(msg);
  }

  listen(path: string): Promise<void> {
    // The lock file guarantees no live daemon owns this path.
    if (existsSync(path)) unlinkSync(path);
    return new Promise((resolve, reject) => {
      const srv = createServer((socket) => this.accept(socket));
      srv.once('error', reject);
      srv.listen(path, () => {
        chmodSync(path, 0o600);
        this.server = srv;
        resolve();
      });
    });
  }

  close(): void {
    for (const c of this.conns) c.socket.destroy();
    this.conns.clear();
    this.server?.close();
    this.server = null;
  }

  private accept(socket: Socket): void {
    const conn = new Conn(socket, (c, m) => this.handle(c, m), this.log);
    this.conns.add(conn);
    const helloTimer = setTimeout(() => {
      if (!conn.role) socket.destroy();
    }, HELLO_TIMEOUT_MS);
    socket.on('close', () => {
      clearTimeout(helloTimer);
      this.conns.delete(conn);
      this.registry.detachPeer(conn);
    });
    socket.on('error', () => {
      // 'close' follows.
    });
  }

  private handle(conn: Conn, m: unknown): void {
    if (!isObj(m) || typeof m.t !== 'string') return;

    if (!conn.role) {
      if (m.t !== 'hello') return;
      if (m.protocol !== PROTOCOL_VERSION) {
        conn.send({ t: 'refused', reason: `client speaks protocol ${String(m.protocol)}`, protocol: PROTOCOL_VERSION });
        conn.socket.end();
        return;
      }
      conn.role = m.role === 'control' ? 'control' : 'window';
      conn.send({
        t: 'welcome',
        protocol: PROTOCOL_VERSION,
        daemonVersion: this.info.version,
        pid: process.pid,
        sessions: this.registry.list(),
        closed: this.registry.closed(),
      });
      return;
    }

    switch (m.t) {
      case 'create': {
        if (!isInt(m.req) || !isObj(m.opts)) return;
        try {
          const s = this.registry.create(sanitizeCreate(m.opts));
          conn.send({ t: 'created', req: m.req, session: s.meta });
        } catch (e) {
          this.log.error('create failed', e);
          conn.send({ t: 'error', req: m.req, message: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case 'attach': {
        const s = this.registry.get(m.id);
        if (!s) {
          conn.send({ t: 'error', id: isStr(m.id, 64) ? m.id : undefined, message: 'no such terminal' });
          return;
        }
        if (isInt(m.cols) && isInt(m.rows)) s.attach(conn, m.cols, m.rows);
        return;
      }
      case 'detach':
        this.registry.get(m.id)?.detach(conn);
        return;
      case 'input':
        if (isStr(m.data, MAX_INPUT_CHARS)) this.registry.get(m.id)?.write(m.data);
        return;
      case 'resize':
        if (isInt(m.cols) && isInt(m.rows)) this.registry.get(m.id)?.resize(m.cols, m.rows);
        return;
      case 'ack':
        if (isInt(m.chars) && m.chars > 0) this.registry.get(m.id)?.ack(conn, m.chars);
        return;
      case 'update': {
        const fields: { name?: unknown; color?: unknown; workspaceId?: unknown } = {};
        if ('name' in m) fields.name = m.name;
        if ('color' in m) fields.color = m.color;
        if ('workspaceId' in m) fields.workspaceId = m.workspaceId;
        this.registry.get(m.id)?.update(fields);
        return;
      }
      case 'restart':
        this.registry.get(m.id)?.restart();
        return;
      case 'run':
        if (isStr(m.command)) this.registry.get(m.id)?.run(m.command, m.interrupt === true);
        return;
      case 'kill':
        this.registry.get(m.id)?.kill();
        return;
      case 'seen':
        this.registry.get(m.id)?.seen();
        return;
      case 'reopen': {
        if (!isInt(m.req) || !isStr(m.id, 64)) return;
        const s = this.registry.reopen(m.id);
        if (s) conn.send({ t: 'created', req: m.req, session: s.meta });
        else conn.send({ t: 'error', req: m.req, message: 'that terminal is no longer in recently closed' });
        return;
      }
      case 'forget':
        if (m.id === null || isStr(m.id, 64)) this.registry.forget(m.id as string | null);
        return;
      case 'shutdown':
        this.onShutdownRequest?.();
        return;
      default:
        return;
    }
  }
}
