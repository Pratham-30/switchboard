import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installZshIntegration } from '../../src/daemon/shell';
import type { DaemonMessage, SessionMeta } from '../../src/shared/protocol';
import { renderScreen, stripAnsi, TestClient, TestDaemon } from './harness';

type SessionMsg = Extract<DaemonMessage, { t: 'session' }>;

let shellRoot: string;
let zdotdir: string;
let daemon: TestDaemon | null = null;
let c: TestClient | null = null;

beforeAll(() => {
  shellRoot = mkdtempSync(join(tmpdir(), 'sbz-'));
  zdotdir = installZshIntegration(shellRoot);
});
afterAll(() => rmSync(shellRoot, { recursive: true, force: true }));
afterEach(() => {
  c?.close();
  daemon?.stop();
  c = null;
  daemon = null;
});

async function start(): Promise<{ d: TestDaemon; c: TestClient; s: SessionMeta }> {
  const d = new TestDaemon({ zshIntegrationDir: zdotdir });
  // The user's own hooks and prompt, which integration must leave working.
  writeFileSync(join(d.shellHome, '.zshrc'), 'precmd() { echo "user-precmd rc=$?" }\nPS1="custom> "\n');
  await d.start();
  daemon = d;
  const client = await TestClient.connect(d.paths.daemonSock);
  c = client;
  client.send({ t: 'create', req: 1, opts: { cols: 120, rows: 40, cwd: d.shellHome } });
  const created = await client.next<Extract<DaemonMessage, { t: 'created' }>>((m) => m.t === 'created');
  client.send({ t: 'attach', id: created.session.id, cols: 120, rows: 40 });
  await client.next((m) => m.t === 'snapshot');
  await client.next<SessionMsg>((m) => m.t === 'session' && m.session.shell.integrated);
  return { d, c: client, s: created.session };
}

const settled = (client: TestClient, id: string, test: (s: SessionMeta) => boolean) =>
  client.next<SessionMsg>((m) => m.t === 'session' && m.session.id === id && !m.session.shell.running && test(m.session));

describe('zsh integration', () => {
  it('reports exit codes and leaves the user hooks seeing the real $?', async () => {
    const { c, s } = await start();
    c.send({ t: 'input', id: s.id, data: 'false\r' });
    await settled(c, s.id, (m) => m.shell.lastExitCode === 1);
    c.send({ t: 'input', id: s.id, data: '(exit 42)\r' });
    await settled(c, s.id, (m) => m.shell.lastExitCode === 42);
    c.send({ t: 'input', id: s.id, data: 'true\r' });
    await settled(c, s.id, (m) => m.shell.lastExitCode === 0);
    await c.waitForOutput(s.id, 'user-precmd rc=42');
    expect(stripAnsi(c.screenStream(s.id))).toContain('custom> ');
  });

  it('tracks cwd, including spaces and semicolons', async () => {
    const { d, c, s } = await start();
    const odd = join(d.shellHome, 'a b;c');
    mkdirSync(odd);
    c.send({ t: 'input', id: s.id, data: `cd '${odd}'\r` });
    await settled(c, s.id, (m) => m.cwd === odd);
    c.send({ t: 'input', id: s.id, data: 'cd /usr/bin\r' });
    await settled(c, s.id, (m) => m.cwd === '/usr/bin');
  });

  it('carries the exact command line, special characters included', async () => {
    const { c, s } = await start();
    const cmd = `echo 'x;y' "a\\\\b" done`;
    c.send({ t: 'input', id: s.id, data: `${cmd}\r` });
    const done = await settled(c, s.id, (m) => m.shell.command !== null);
    expect(done.session.shell.command).toBe(cmd);
  });

  it('keeps history in the user ZDOTDIR and hands ZDOTDIR back', async () => {
    const { d, c, s } = await start();
    c.send({ t: 'input', id: s.id, data: 'echo "HIST=$HISTFILE ZD=${ZDOTDIR-unset} INT=${SWITCHBOARD_USER_ZDOTDIR-gone}"\r' });
    await c.waitForOutput(s.id, /HIST=\S+ ZD=\S+ INT=\S+\r\n/);
    const line = stripAnsi(c.screenStream(s.id)).match(/HIST=(\S+) ZD=(\S+) INT=(\S+)\r\n/)!;
    expect(line[1]).toBe(join(d.shellHome, '.zsh_history'));
    expect(line[2]).toBe('unset');
    expect(line[3]).toBe('gone');
  });

  it('sends a startup command only once the prompt is ready', async () => {
    const d = new TestDaemon({ zshIntegrationDir: zdotdir });
    writeFileSync(join(d.shellHome, '.zshrc'), 'sleep 0.6\nPS1="ready> "\n');
    await d.start();
    daemon = d;
    const client = await TestClient.connect(d.paths.daemonSock);
    c = client;
    client.send({ t: 'create', req: 1, opts: { cols: 120, rows: 40, startup: { kind: 'command', command: 'echo started-$((6*6))' } } });
    const created = await client.next<Extract<DaemonMessage, { t: 'created' }>>((m) => m.t === 'created');
    client.send({ t: 'attach', id: created.session.id, cols: 120, rows: 40 });
    await client.waitForOutput(created.session.id, 'started-36');
    const screen = await renderScreen(client.screenStream(created.session.id), 120, 40);
    expect(screen).toContain('ready> echo started-$((6*6))\nstarted-36');
  });

  it('sends command marks with a snapshot', async () => {
    const { d, c, s } = await start();
    c.send({ t: 'input', id: s.id, data: 'echo one\r' });
    await settled(c, s.id, (m) => m.shell.command === 'echo one');
    c.send({ t: 'input', id: s.id, data: 'false\r' });
    await settled(c, s.id, (m) => m.shell.lastExitCode === 1);

    const b = await TestClient.connect(d.paths.daemonSock);
    b.send({ t: 'attach', id: s.id, cols: 120, rows: 40 });
    const snap = await b.next<Extract<DaemonMessage, { t: 'snapshot' }>>((m) => m.t === 'snapshot');
    b.close();
    const ran = snap.marks.filter((m) => m.command !== null);
    expect(ran.map((m) => [m.command, m.exitCode])).toEqual([
      ['echo one', 0],
      ['false', 1],
    ]);
    expect(ran[0]!.outputLine).toBeGreaterThan(ran[0]!.line);
    expect(ran[0]!.endLine).toBeGreaterThanOrEqual(ran[0]!.outputLine!);
    expect(ran[1]!.line).toBeGreaterThan(ran[0]!.line);
  });
});
