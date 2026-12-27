import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { gitInfo } from '../../src/daemon/git';
import { installZshIntegration } from '../../src/daemon/shell';
import type { DaemonMessage, SessionMeta } from '../../src/shared/protocol';
import { TestClient, TestDaemon } from './harness';

type SessionMsg = Extract<DaemonMessage, { t: 'session' }>;

let root: string;
let repo: string;
let tree: string;
let zdotdir: string;
let daemon: TestDaemon | null = null;
let client: TestClient | null = null;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'pipe' });

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'sbg-')));
  repo = join(root, 'parametric-demo');
  tree = join(root, 'demo-wt');
  execFileSync('git', ['init', '-q', '-b', 'feature/ENG-123-wall-snap', repo]);
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(repo, 'worktree', 'add', '-q', '-b', 'ENG-456-tv-units', tree);
  zdotdir = installZshIntegration(join(root, 'shell'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  client?.close();
  daemon?.stop();
  client = null;
  daemon = null;
});

async function terminal(): Promise<{ c: TestClient; s: SessionMeta }> {
  daemon = new TestDaemon({ zshIntegrationDir: zdotdir });
  await daemon.start();
  client = await TestClient.connect(daemon.paths.daemonSock);
  client.send({ t: 'create', req: 1, opts: { cols: 100, rows: 30 } });
  const created = await client.next<Extract<DaemonMessage, { t: 'created' }>>((m) => m.t === 'created');
  client.send({ t: 'attach', id: created.session.id, cols: 100, rows: 30 });
  await client.next<SessionMsg>((m) => m.t === 'session' && m.session.shell.integrated);
  return { c: client, s: created.session };
}

describe('workspaces', () => {
  it('reads repo, branch, ticket and worktree from git', async () => {
    expect(await gitInfo(repo)).toEqual({
      root: repo,
      repo: 'parametric-demo',
      branch: 'feature/ENG-123-wall-snap',
      ticket: 'ENG-123',
      worktree: false,
      mainRoot: repo,
    });
    expect(await gitInfo(tree)).toEqual({
      root: tree,
      repo: 'parametric-demo',
      branch: 'ENG-456-tv-units',
      ticket: 'ENG-456',
      worktree: true,
      mainRoot: repo,
    });
    expect(await gitInfo(root)).toBeNull();
  });

  it('follows the shell into a worktree', async () => {
    const { c, s } = await terminal();
    c.send({ t: 'input', id: s.id, data: `cd ${tree}\r` });
    const seen = await c.next<SessionMsg>((m) => m.t === 'session' && m.session.git?.root === tree);
    expect(seen.session.git?.ticket).toBe('ENG-456');
    expect(basename(seen.session.git!.mainRoot)).toBe('parametric-demo');
  });

  it('restarts a running service: interrupt, then rerun at the next prompt', async () => {
    const { c, s } = await terminal();
    // The shell reports "running" from preexec, before the program owns the terminal; wait for the program itself.
    c.send({ t: 'input', id: s.id, data: `perl -e '$|=1; print "ser"."vice-up\\n"; sleep 30'\r` });
    await c.waitForOutput(s.id, 'service-up');
    c.send({ t: 'run', id: s.id, command: 'echo restarted-$((2+2))', interrupt: true });
    await c.next<SessionMsg>((m) => m.t === 'session' && !m.session.shell.running && m.session.shell.lastExitCode === 130);
    await c.waitForOutput(s.id, 'restarted-4');
  });
});
