import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DaemonMessage, SessionMeta } from '../../src/shared/protocol';
import { stripAnsi, TestClient, TestDaemon } from './harness';

type Created = Extract<DaemonMessage, { t: 'created' }>;
type Welcome = Extract<DaemonMessage, { t: 'welcome' }>;

let daemon: TestDaemon | null = null;
const clients: TestClient[] = [];

async function setup(opts?: ConstructorParameters<typeof TestDaemon>[0]) {
  daemon = new TestDaemon(opts);
  await daemon.start();
  return daemon;
}

async function client(d: TestDaemon, opts?: Parameters<typeof TestClient.connect>[1]) {
  const c = await TestClient.connect(d.paths.daemonSock, opts);
  clients.push(c);
  return c;
}

async function newTerminal(c: TestClient, extra: Record<string, unknown> = {}): Promise<SessionMeta> {
  c.send({ t: 'create', req: 1, opts: { cols: 100, rows: 30, ...extra } });
  const created = await c.next<Created>((m) => m.t === 'created');
  c.send({ t: 'attach', id: created.session.id, cols: 100, rows: 30 });
  await c.next((m) => m.t === 'snapshot' && m.id === created.session.id);
  return created.session;
}

afterEach(() => {
  for (const c of clients.splice(0)) c.close();
  daemon?.stop();
  daemon = null;
});

describe('daemon', () => {
  it('runs a shell and streams its output', async () => {
    const d = await setup();
    const c = await client(d);
    const s = await newTerminal(c);
    expect(s.status).toBe('running');
    expect(s.pid).toBeGreaterThan(0);
    c.send({ t: 'input', id: s.id, data: 'echo hello-$((40+2))\r' });
    await c.waitForOutput(s.id, 'hello-42');
  });

  it('keeps a terminal running after its client disconnects, and replays its screen to the next one', async () => {
    const d = await setup();
    const a = await client(d);
    const s = await newTerminal(a);
    a.send({ t: 'input', id: s.id, data: 'echo before-$((1+1)); sleep 30\r' });
    await a.waitForOutput(s.id, 'before-2');
    a.close();

    const b = await client(d);
    const welcome = b.messages.find((m): m is Welcome => m.t === 'welcome')!;
    const again = welcome.sessions.find((x) => x.id === s.id)!;
    expect(again.status).toBe('running');
    expect(again.pid).toBe(s.pid);
    b.send({ t: 'attach', id: s.id, cols: 100, rows: 30 });
    const snap = await b.next<Extract<DaemonMessage, { t: 'snapshot' }>>((m) => m.t === 'snapshot');
    expect(stripAnsi(snap.data)).toContain('before-2');
  });

  const numbersIn = (text: string) => [...stripAnsi(text).matchAll(/\bn(\d+)\b/g)].map((m) => Number(m[1]));

  function expectContiguous(numbers: number[]): void {
    for (let i = 1; i < numbers.length; i += 1) {
      if (numbers[i] !== numbers[i - 1]! + 1) {
        throw new Error(`gap or duplicate at index ${i}: ${numbers[i - 1]} then ${numbers[i]}`);
      }
    }
  }

  it('flow control holds a flood for a slow client, and a client attaching mid-flood loses and repeats nothing', async () => {
    const d = await setup();
    const slow = await client(d, { autoAck: false });
    const s = await newTerminal(slow);
    slow.send({ t: 'input', id: s.id, data: "seq 1 200000 | sed 's/^/n/'; echo flood-$((1+1))-done\r" });

    // The non-acking client pushes the pty past the high watermark; output must stop there.
    await slow.waitForOutput(s.id, /n1\d{4}\r\n/);
    let seen = -1;
    for (;;) {
      await new Promise((r) => setTimeout(r, 300));
      const now = slow.screenStream(s.id).length;
      if (now === seen) break;
      seen = now;
    }
    expect(slow.screenStream(s.id)).not.toContain('flood-2-done');

    // Attach inside the stall: the snapshot boundary falls mid-flood.
    const b = await client(d);
    b.send({ t: 'attach', id: s.id, cols: 100, rows: 30 });
    const snap = await b.next<Extract<DaemonMessage, { t: 'snapshot' }>>((m) => m.t === 'snapshot');
    const lastInSnapshot = numbersIn(snap.data).at(-1)!;
    expect(lastInSnapshot).toBeGreaterThan(1000);
    expect(lastInSnapshot).toBeLessThan(200_000);

    // Releasing the slow client resumes the pty; the rest must follow the snapshot with no seam.
    slow.close();
    await b.waitForOutput(s.id, /flood-2-done\r?\n/, 60_000);
    const numbers = numbersIn(b.screenStream(s.id));
    expect(numbers.at(-1)).toBe(200_000);
    expect(numbers.length).toBeGreaterThan(200_000 - lastInSnapshot);
    expectContiguous(numbers);
  }, 90_000);

  it('a client attaching while the mirror is still parsing a free-running flood sees a seamless stream', async () => {
    const d = await setup();
    const a = await client(d);
    const s = await newTerminal(a);
    a.send({ t: 'input', id: s.id, data: "seq 1 300000 | sed 's/^/n/'; echo flood-$((1+1))-done\r" });
    await a.waitForOutput(s.id, /n2\d{3}\r\n/);

    const b = await client(d);
    b.send({ t: 'attach', id: s.id, cols: 100, rows: 30 });
    await b.waitForOutput(s.id, /flood-2-done\r?\n/, 60_000);
    const numbers = numbersIn(b.screenStream(s.id));
    expect(numbers.at(-1)).toBe(300_000);
    expectContiguous(numbers);
  }, 90_000);

  it('restores terminals after the daemon dies: same id, new shell, old screen', async () => {
    const d = await setup();
    const a = await client(d);
    const s = await newTerminal(a, { name: 'api server', color: 'crimson' });
    a.send({ t: 'input', id: s.id, data: 'echo before-$((2+3))\r' });
    await a.waitForOutput(s.id, 'before-5');
    d.registry.persist(true);
    a.close();
    d.crash();

    await d.start();
    const b = await client(d);
    const welcome = b.messages.find((m): m is Welcome => m.t === 'welcome')!;
    const back = welcome.sessions.find((x) => x.id === s.id)!;
    expect(back).toBeDefined();
    expect(back.name).toBe('api server');
    expect(back.color).toBe('crimson');
    expect(back.restoredFrom).not.toBeNull();
    expect(back.status).toBe('running');
    expect(back.pid).not.toBe(s.pid);
    b.send({ t: 'attach', id: s.id, cols: 100, rows: 30 });
    const snap = await b.next<Extract<DaemonMessage, { t: 'snapshot' }>>((m) => m.t === 'snapshot');
    const text = stripAnsi(snap.data);
    expect(text).toContain('before-5');
    expect(text).toContain('restored');
  });

  it('saves output once it goes quiet, even right after another save', async () => {
    const d = await setup();
    const c = await client(d);
    const s = await newTerminal(c);
    d.registry.persist(true);
    const record = join(d.paths.sessionsDir, `${s.id}.json`);
    c.send({ t: 'input', id: s.id, data: 'echo fresh-$((6*7))\r' });
    await c.waitForOutput(s.id, 'fresh-42');
    d.registry.persist();
    expect(readFileSync(record, 'utf8')).not.toContain('fresh-42');
    await new Promise((r) => setTimeout(r, 2_100));
    d.registry.persist();
    expect(readFileSync(record, 'utf8')).toContain('fresh-42');
  });

  it('is busy only while the program prints on its own, not while you type', async () => {
    const d = await setup();
    const c = await client(d);
    const s = await newTerminal(c);
    const busy = (on: boolean) => (m: DaemonMessage) => m.t === 'session' && m.session.id === s.id && m.session.busy === on;
    for (const ch of 'echo typed-slowly') {
      c.send({ t: 'input', id: s.id, data: ch });
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(c.messages.some(busy(true))).toBe(false);
    c.send({ t: 'input', id: s.id, data: '\x15for i in $(seq 1 25); do echo tick-$i; sleep 0.1; done\r' });
    await c.next(busy(true), 10_000);
    await c.waitForOutput(s.id, 'tick-25');
    await new Promise((r) => setTimeout(r, 1_700));
    d.registry.checkStalls();
    await c.next(busy(false), 5_000);
  });

  it('kill removes the terminal and its record', async () => {
    const d = await setup();
    const c = await client(d);
    const s = await newTerminal(c);
    d.registry.persist(true);
    const record = join(d.paths.sessionsDir, `${s.id}.json`);
    expect(existsSync(record)).toBe(true);
    c.send({ t: 'kill', id: s.id });
    await c.next((m) => m.t === 'removed' && m.id === s.id);
    expect(existsSync(record)).toBe(false);
    expect(d.registry.size).toBe(0);
  });

  it('an exited terminal stays listed and restarts on Enter', async () => {
    const d = await setup();
    const c = await client(d);
    const s = await newTerminal(c);
    c.send({ t: 'input', id: s.id, data: 'exit 3\r' });
    const exited = await c.next<Extract<DaemonMessage, { t: 'session' }>>(
      (m) => m.t === 'session' && m.session.id === s.id && m.session.status === 'exited',
    );
    expect(exited.session.exitCode).toBe(3);
    c.send({ t: 'input', id: s.id, data: '\r' });
    const running = await c.next<Extract<DaemonMessage, { t: 'session' }>>(
      (m) => m.t === 'session' && m.session.id === s.id && m.session.status === 'running',
    );
    expect(running.session.pid).not.toBe(s.pid);
  });

  it('rename and colour reach every client', async () => {
    const d = await setup();
    const a = await client(d);
    const b = await client(d);
    const s = await newTerminal(a);
    a.send({ t: 'update', id: s.id, name: '  OSNAP agent\u0007 ', color: 'violet' });
    const seen = await b.next<Extract<DaemonMessage, { t: 'session' }>>(
      (m) => m.t === 'session' && m.session.id === s.id && m.session.name !== null,
    );
    expect(seen.session.name).toBe('OSNAP agent');
    expect(seen.session.color).toBe('violet');
    a.send({ t: 'update', id: s.id, color: 'not-a-colour' as never });
    const cleared = await b.next<Extract<DaemonMessage, { t: 'session' }>>(
      (m) => m.t === 'session' && m.session.id === s.id && m.session.color === null,
    );
    expect(cleared.session.name).toBe('OSNAP agent');
  });

  it('starts shells without inherited terminal or Claude Code markers', async () => {
    const d = await setup({
      env: {
        CLAUDECODE: '1',
        CLAUDE_CODE_CHILD_SESSION: '1',
        ELECTRON_RUN_AS_NODE: '1',
        TERM_PROGRAM: 'WarpTerminal',
        WARP_IS_LOCAL_SHELL_SESSION: '1',
      },
    });
    const c = await client(d);
    const s = await newTerminal(c);
    c.send({ t: 'input', id: s.id, data: 'env | sort; echo env-done-$((7*6))\r' });
    await c.waitForOutput(s.id, 'env-done-42');
    const out = stripAnsi(c.screenStream(s.id));
    expect(out).toContain('TERM_PROGRAM=Switchboard');
    expect(out).toContain(`SWITCHBOARD_SESSION_ID=${s.id}`);
    for (const banned of ['CLAUDECODE=', 'CLAUDE_CODE_CHILD_SESSION=', 'ELECTRON_RUN_AS_NODE=', 'WarpTerminal', 'WARP_IS_LOCAL']) {
      expect(out).not.toContain(banned);
    }
  });

  it('refuses a client that speaks another protocol', async () => {
    const d = await setup();
    const c = await client(d, { hello: false });
    c.send({ t: 'hello', protocol: 999, role: 'window' });
    const refused = await c.next((m) => m.t === 'refused');
    expect(refused.t).toBe('refused');
  });

  it('runs a startup command once the shell is ready', async () => {
    const d = await setup();
    const c = await client(d);
    const s = await newTerminal(c, { startup: { kind: 'command', command: 'echo started-$((5*5))' } });
    await c.waitForOutput(s.id, 'started-25');
  });
});
