import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileDiff, listChanges } from '../../src/main/changes';

const dirs: string[] = [];
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };

function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sbg-')));
  dirs.push(dir);
  execFileSync('git', ['init', '-q', '-b', 'master', dir]);
  return dir;
}

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
const write = (dir: string, path: string, text: string) => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const commit = (dir: string, message: string) => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
};

beforeAll(() => {
  // The user's own git config (diff.noprefix, external diff tools, …) must not leak into these.
  const config = join(mkdtempSync(join(tmpdir(), 'sbg-cfg-')), 'gitconfig');
  dirs.push(join(config, '..'));
  writeFileSync(config, '[user]\n\tname = Test\n\temail = test@example.com\n[diff]\n\tnoprefix = true\n\texternal = false\n');
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = saved.global;
  if (saved.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
  else process.env.GIT_CONFIG_NOSYSTEM = saved.nosystem;
});

describe('Changes: listing', () => {
  it('lists modified, added, deleted, renamed and untracked files, sorted, with line counts', async () => {
    const dir = repo();
    write(dir, 'src/app.ts', 'const a = 1;\nconst b = 2;\n');
    write(dir, 'README.md', '# hi\n');
    write(dir, 'old/name.txt', 'one\ntwo\nthree\nfour\nfive\n');
    write(dir, 'logo.bin', 'x\0y');
    commit(dir, 'first');

    write(dir, 'src/app.ts', 'const a = 1;\nconst b = 3;\nconst c = 4;\n');
    rmSync(join(dir, 'README.md'));
    mkdirSync(join(dir, 'new'));
    git(dir, 'mv', 'old/name.txt', 'new/name.txt');
    write(dir, 'src/staged.ts', 'export {};\n');
    git(dir, 'add', 'src/staged.ts');
    write(dir, 'notes/todo.md', 'a\nb\nc');
    write(dir, 'logo.bin', 'x\0z');

    // From a subfolder: the panel follows the terminal's cwd, wherever it is in the repo.
    const r = await listChanges(join(dir, 'src'), 'uncommitted');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.root).toBe(dir);
    expect(r.branch).toBe('master');
    expect(r.base).toBe('HEAD');
    expect(r.files.map((f) => [f.path, f.kind, f.added, f.removed])).toEqual([
      ['README.md', 'deleted', 0, 1],
      ['logo.bin', 'modified', null, null],
      ['new/name.txt', 'renamed', 0, 0],
      ['notes/todo.md', 'untracked', 3, 0],
      ['src/app.ts', 'modified', 2, 1],
      ['src/staged.ts', 'added', 1, 0],
    ]);
    expect(r.files.find((f) => f.kind === 'renamed')?.oldPath).toBe('old/name.txt');
  });

  it('says so outside a repository, and handles a repository with no commits yet', async () => {
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'sbg-')));
    dirs.push(plain);
    const none = await listChanges(plain, 'uncommitted');
    expect(none.ok).toBe(false);
    expect(!none.ok && none.reason).toBe('not-a-repo');

    const fresh = repo();
    write(fresh, 'a.txt', 'hello\n');
    write(fresh, 'b.txt', 'staged\n');
    git(fresh, 'add', 'b.txt');
    const r = await listChanges(fresh, 'uncommitted');
    expect(r.ok && r.files.map((f) => [f.path, f.kind])).toEqual([
      ['a.txt', 'untracked'],
      ['b.txt', 'added'],
    ]);
    const branch = await listChanges(fresh, 'branch');
    expect(!branch.ok && branch.reason).toBe('no-base');
  });

  it('compares a branch with where it left master, like a pull request, ignoring uncommitted work', async () => {
    const dir = repo();
    write(dir, 'a.txt', 'base\n');
    commit(dir, 'base');
    git(dir, 'checkout', '-q', '-b', 'feature/ENG-1');
    write(dir, 'feature.txt', 'new\n');
    commit(dir, 'feature');
    git(dir, 'checkout', '-q', 'master');
    write(dir, 'master-only.txt', 'later\n');
    commit(dir, 'master moves on');
    git(dir, 'checkout', '-q', 'feature/ENG-1');
    write(dir, 'a.txt', 'uncommitted\n');

    const r = await listChanges(dir, 'branch');
    expect(r.ok && r.base).toBe('master');
    expect(r.ok && r.files.map((f) => [f.path, f.kind])).toEqual([['feature.txt', 'added']]);
  });
});

describe('Changes: one file', () => {
  it('returns the whole file as context so unchanged lines can unfold', async () => {
    const dir = repo();
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`);
    write(dir, 'f.txt', `${lines.join('\n')}\n`);
    commit(dir, 'first');
    lines[24] = 'line 25 changed';
    write(dir, 'f.txt', `${lines.join('\n')}\n`);

    const d = await fileDiff(dir, 'uncommitted', { path: 'f.txt', oldPath: null, kind: 'modified' });
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.partial).toBe(false);
    expect(d.hunks).toHaveLength(1);
    const all = d.hunks[0]!.lines;
    expect(all).toHaveLength(51);
    expect(all.filter((l) => l.kind === 'del').map((l) => [l.oldNo, l.text])).toEqual([[25, 'line 25']]);
    expect(all.filter((l) => l.kind === 'add').map((l) => [l.newNo, l.text])).toEqual([[25, 'line 25 changed']]);

    const again = await fileDiff(dir, 'uncommitted', { path: 'f.txt', oldPath: null, kind: 'modified' });
    expect(again.ok && again.sig).toBe(d.sig);
  });

  it('shows untracked, renamed and binary files', async () => {
    const dir = repo();
    write(dir, 'old.txt', 'keep\nme\n');
    write(dir, 'pic.bin', 'a\0b');
    commit(dir, 'first');
    git(dir, 'mv', 'old.txt', 'new.txt');
    write(dir, 'new.txt', 'keep\nyou\n');
    write(dir, 'fresh.txt', 'brand\nnew\n');
    write(dir, 'pic.bin', 'a\0c');

    const fresh = await fileDiff(dir, 'uncommitted', { path: 'fresh.txt', oldPath: null, kind: 'untracked' });
    expect(fresh.ok && fresh.hunks[0]!.lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['add:brand', 'add:new']);

    const moved = await fileDiff(dir, 'uncommitted', { path: 'new.txt', oldPath: 'old.txt', kind: 'renamed' });
    expect(moved.ok && moved.hunks[0]!.lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['ctx:keep', 'del:me', 'add:you']);

    const bin = await fileDiff(dir, 'uncommitted', { path: 'pic.bin', oldPath: null, kind: 'modified' });
    expect(bin.ok && bin.binary).toBe(true);
  });

  it('refuses paths outside the repository', async () => {
    const dir = repo();
    write(dir, 'a.txt', 'a\n');
    commit(dir, 'first');
    for (const path of ['../../etc/passwd', '/etc/passwd', '', 'a\0b']) {
      const d = await fileDiff(dir, 'uncommitted', { path, oldPath: null, kind: 'untracked' });
      expect(d.ok).toBe(false);
    }
    const sneaky = await fileDiff(dir, 'uncommitted', { path: 'a.txt', oldPath: '../x', kind: 'renamed' });
    expect(sneaky.ok).toBe(false);
  });
});
