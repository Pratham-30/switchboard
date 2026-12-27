import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installZshIntegration } from '../../src/daemon/shell';
import type { DaemonMessage, SessionMeta } from '../../src/shared/protocol';
import { renderScreen, TestClient, TestDaemon } from './harness';

type Snapshot = Extract<DaemonMessage, { t: 'snapshot' }>;
type SessionMsg = Extract<DaemonMessage, { t: 'session' }>;

let shellRoot: string;
let zdotdir: string;
let daemon: TestDaemon | null = null;
const clients: TestClient[] = [];

beforeAll(() => {
  shellRoot = mkdtempSync(join(tmpdir(), 'sbh-'));
  zdotdir = installZshIntegration(shellRoot);
});
afterAll(() => rmSync(shellRoot, { recursive: true, force: true }));
afterEach(() => {
  for (const c of clients.splice(0)) c.close();
  daemon?.stop();
  daemon = null;
});

async function connect(d: TestDaemon): Promise<TestClient> {
  const c = await TestClient.connect(d.paths.daemonSock);
  clients.push(c);
  return c;
}

async function terminal(c: TestClient, name: string | null = null): Promise<SessionMeta> {
  c.send({ t: 'create', req: 1, opts: { cols: 100, rows: 30, name } });
  const created = await c.next<Extract<DaemonMessage, { t: 'created' }>>((m) => m.t === 'created');
  c.send({ t: 'attach', id: created.session.id, cols: 100, rows: 30 });
  await c.next<SessionMsg>((m) => m.t === 'session' && m.session.id === created.session.id && m.session.shell.integrated);
  return created.session;
}

async function restartAndAttach(d: TestDaemon, id: string): Promise<{ c: TestClient; snap: Snapshot }> {
  d.registry.persist(true);
  for (const c of clients.splice(0)) c.close();
  d.crash();
  await d.start();
  const c = await connect(d);
  c.send({ t: 'attach', id, cols: 100, rows: 30 });
  const snap = await c.next<Snapshot>((m) => m.t === 'snapshot' && m.id === id);
  return { c, snap };
}

describe('terminal history', () => {
  it('keeps the whole scrollback across a daemon restart, not just the tail', async () => {
    daemon = new TestDaemon({ zshIntegrationDir: zdotdir });
    await daemon.start();
    const c = await connect(daemon);
    const s = await terminal(c);
    c.send({ t: 'input', id: s.id, data: "seq 1 6000 | sed 's/^/line-/'; echo seq-$((2*3))-done\r" });
    await c.waitForOutput(s.id, 'seq-6-done');
    const { snap } = await restartAndAttach(daemon, s.id);
    const screen = await renderScreen(snap.data, 100, 30);
    expect(screen).toContain('line-1\n');
    expect(screen).toContain('line-6000\n');
  });

  it('brings command blocks back with the screen', async () => {
    daemon = new TestDaemon({ zshIntegrationDir: zdotdir });
    await daemon.start();
    const c = await connect(daemon);
    const s = await terminal(c);
    c.send({ t: 'input', id: s.id, data: 'echo one\r' });
    await c.next<SessionMsg>((m) => m.t === 'session' && m.session.shell.command === 'echo one' && !m.session.shell.running);
    c.send({ t: 'input', id: s.id, data: 'false\r' });
    await c.next<SessionMsg>((m) => m.t === 'session' && m.session.shell.lastExitCode === 1 && !m.session.shell.running);
    const { snap } = await restartAndAttach(daemon, s.id);
    const ran = snap.marks.filter((m) => m.command !== null).map((m) => [m.command, m.exitCode]);
    expect(ran).toEqual([
      ['echo one', 0],
      ['false', 1],
    ]);
    const lines = (await renderScreen(snap.data, 100, 30)).split('\n');
    expect(lines[snap.marks.find((m) => m.command === 'echo one')!.outputLine!]).toBe('one');
  });

  it('keeps a closed terminal in recently closed and reopens it with its history and name', async () => {
    daemon = new TestDaemon({ zshIntegrationDir: zdotdir });
    await daemon.start();
    const c = await connect(daemon);
    const s = await terminal(c, 'build');
    c.send({ t: 'input', id: s.id, data: 'echo before-close-$((4*4))\r' });
    await c.waitForOutput(s.id, 'before-close-16');
    c.send({ t: 'kill', id: s.id });
    const listed = await c.next<Extract<DaemonMessage, { t: 'closed' }>>((m) => m.t === 'closed' && m.closed.some((x) => x.id === s.id));
    expect(listed.closed[0]).toMatchObject({ id: s.id, name: 'build' });

    c.send({ t: 'reopen', req: 7, id: s.id });
    const back = await c.next<Extract<DaemonMessage, { t: 'created' }>>((m) => m.t === 'created' && m.req === 7);
    expect(back.session).toMatchObject({ id: s.id, name: 'build', status: 'running' });
    expect(back.session.pid).not.toBe(s.pid);
    c.send({ t: 'attach', id: s.id, cols: 100, rows: 30 });
    const snap = await c.next<Snapshot>((m) => m.t === 'snapshot' && m.id === s.id);
    const screen = await renderScreen(snap.data, 100, 30);
    expect(screen).toContain('before-close-16');
    expect(screen).toContain('reopened');
    // The list update is broadcast before the reply, so look back for it rather than wait.
    const latest = c.messages.filter((m): m is Extract<DaemonMessage, { t: 'closed' }> => m.t === 'closed').at(-1)!;
    expect(latest.closed.some((x) => x.id === s.id)).toBe(false);
  });
});
