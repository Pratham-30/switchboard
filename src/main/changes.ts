import { execFile } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  parseUnifiedDiff,
  type ChangedFile,
  type ChangeKind,
  type ChangesMode,
  type ChangesResult,
  type DiffResult,
} from '../shared/diff';

const MAX_FILES = 2_000;
const MAX_COUNTED_BYTES = 2 * 1024 * 1024;
const MAX_DIFF_CHARS = 3 * 1024 * 1024;
// Enough context to hold any file whole, so the viewer can fold and unfold unchanged lines itself.
const FULL_CONTEXT = 100_000;
const BASE_CANDIDATES = ['origin/master', 'origin/main', 'master', 'main'];

class GitError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly stdout: string,
  ) {
    super(message);
  }
}

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin:${process.env.PATH ?? ''}`,
    // Reading must never take the index lock out from under the user's own git commands.
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
  };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_EXTERNAL_DIFF']) delete env[k];
  return env;
}

function git(cwd: string, args: string[], okCodes: number[] = [0]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      'git',
      ['--literal-pathspecs', '-c', 'core.quotePath=false', ...args],
      { cwd, env: gitEnv(), timeout: 15_000, maxBuffer: MAX_DIFF_CHARS * 2 },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : null) : 0;
        if (code !== null && okCodes.includes(code)) return resolvePromise(stdout);
        const tooBig = err && /maxBuffer/i.test(err.message);
        reject(new GitError(tooBig ? 'too large' : String(stderr || err?.message || 'git failed').trim(), code, stdout));
      },
    );
  });
}

async function tryGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await git(cwd, args)).trim();
  } catch {
    return null;
  }
}

interface Repo {
  root: string;
  repo: string;
  branch: string | null;
  head: string | null;
}

async function openRepo(cwd: string): Promise<Repo | null> {
  if (!isAbsolute(cwd)) return null;
  const root = await tryGit(cwd, ['rev-parse', '--show-toplevel']);
  if (!root) return null;
  const common = await tryGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const mainRoot = common && basename(common) === '.git' ? dirname(common) : root;
  return {
    root,
    repo: basename(mainRoot),
    branch: await tryGit(root, ['symbolic-ref', '--short', '-q', 'HEAD']),
    head: await tryGit(root, ['rev-parse', '--verify', '-q', 'HEAD']),
  };
}

/** The two sides being compared, as git diff arguments: working tree vs HEAD, or the branch vs where it left the base. */
async function sides(r: Repo, mode: ChangesMode): Promise<{ args: string[]; base: string } | { error: string }> {
  if (mode === 'uncommitted') {
    if (r.head) return { args: ['HEAD'], base: 'HEAD' };
    // Before the first commit everything is new: compare with the empty tree.
    const empty = await git(r.root, ['hash-object', '-t', 'tree', '/dev/null']);
    return { args: [empty.trim()], base: 'nothing yet (no commits)' };
  }
  if (!r.head) return { error: 'This branch has no commits yet.' };
  const remoteHead = await tryGit(r.root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']);
  for (const ref of [...(remoteHead ? [remoteHead] : []), ...BASE_CANDIDATES]) {
    if (ref === r.branch) continue;
    if (!(await tryGit(r.root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]))) continue;
    const mergeBase = await tryGit(r.root, ['merge-base', ref, 'HEAD']);
    if (mergeBase) return { args: [mergeBase, 'HEAD'], base: ref };
  }
  if (r.branch && BASE_CANDIDATES.includes(r.branch)) return { error: `You are on ${r.branch} itself; a feature branch has something to compare.` };
  return { error: 'No master or main branch to compare against.' };
}

const KINDS: Record<string, ChangeKind> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'typechange' };

/** `git diff --name-status -z` output: a status, then one path, or two for renames and copies. */
export function parseNameStatus(out: string): ChangedFile[] {
  const parts = out.split('\0');
  const files: ChangedFile[] = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    if (!status) continue;
    const kind = KINDS[status[0]!] ?? 'modified';
    if (kind === 'renamed' || kind === 'copied') {
      const oldPath = parts[i++] ?? '';
      files.push({ path: parts[i++] ?? '', oldPath, kind, added: null, removed: null });
    } else {
      files.push({ path: parts[i++] ?? '', oldPath: null, kind, added: null, removed: null });
    }
  }
  return files.filter((f) => f.path);
}

/** `git diff --numstat -z` output, keyed by the new path; binary files have no counts. */
export function parseNumstat(out: string): Map<string, { added: number | null; removed: number | null }> {
  const parts = out.split('\0');
  const counts = new Map<string, { added: number | null; removed: number | null }>();
  for (let i = 0; i < parts.length; ) {
    const head = parts[i++];
    if (!head) continue;
    const [a, r, path] = head.split('\t');
    const value = { added: a === '-' ? null : Number(a), removed: r === '-' ? null : Number(r) };
    if (path) counts.set(path, value);
    else {
      // A rename: the paths follow as their own fields.
      i += 1;
      const to = parts[i++];
      if (to) counts.set(to, value);
    }
  }
  return counts;
}

/** Lines in a new file, or null when it looks binary or is too big to count. */
function countLines(path: string): number | null {
  try {
    const size = statSync(path).size;
    if (size > MAX_COUNTED_BYTES) return null;
    const buf = Buffer.alloc(size);
    const fd = openSync(path, 'r');
    try {
      readSync(fd, buf, 0, size, 0);
    } finally {
      closeSync(fd);
    }
    if (buf.subarray(0, 8000).includes(0)) return null;
    if (size === 0) return 0;
    let n = 0;
    for (const b of buf) if (b === 10) n += 1;
    return buf[size - 1] === 10 ? n : n + 1;
  } catch {
    return null;
  }
}

export async function listChanges(cwd: string, mode: ChangesMode): Promise<ChangesResult> {
  const r = await openRepo(cwd);
  if (!r) return { ok: false, reason: 'not-a-repo', message: `${cwd} is not inside a git repository.` };
  try {
    const s = await sides(r, mode);
    if ('error' in s) return { ok: false, reason: 'no-base', message: s.error };
    const flags = ['--no-color', '--no-ext-diff', '--no-textconv', '-M', '-z'];
    const [names, nums] = await Promise.all([
      git(r.root, ['diff', ...flags, '--name-status', ...s.args]),
      git(r.root, ['diff', ...flags, '--numstat', ...s.args]),
    ]);
    const counts = parseNumstat(nums);
    const files = parseNameStatus(names).map((f) => ({ ...f, ...(counts.get(f.path) ?? {}) }));
    if (mode === 'uncommitted') {
      const others = await git(r.root, ['ls-files', '--others', '--exclude-standard', '-z']);
      for (const path of others.split('\0')) {
        if (!path || files.length >= MAX_FILES + 1) continue;
        files.push({ path, oldPath: null, kind: 'untracked', added: countLines(resolve(r.root, path)), removed: 0 });
      }
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return {
      ok: true,
      root: r.root,
      repo: r.repo,
      branch: r.branch,
      base: s.base,
      files: files.slice(0, MAX_FILES),
      truncated: files.length > MAX_FILES,
    };
  } catch (e) {
    return { ok: false, reason: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}

/** A path inside the repo, as git reports it; anything that climbs out is refused. */
function inside(root: string, path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.includes('\0') || isAbsolute(path)) return false;
  const rel = relative(root, resolve(root, path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function signature(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}

export async function fileDiff(
  cwd: string,
  mode: ChangesMode,
  file: { path: unknown; oldPath: unknown; kind: unknown },
): Promise<DiffResult> {
  const r = await openRepo(cwd);
  if (!r) return { ok: false, message: `${cwd} is not inside a git repository.` };
  if (!inside(r.root, file.path) || (file.oldPath !== null && !inside(r.root, file.oldPath))) {
    return { ok: false, message: 'That path is outside the repository.' };
  }
  const path = file.path;
  const paths = typeof file.oldPath === 'string' ? [file.oldPath, path] : [path];
  const run = async (context: number): Promise<string> => {
    const flags = ['--no-color', '--no-ext-diff', '--no-textconv', `-U${context}`];
    // Untracked files have nothing to compare with in git; --no-index exits 1 when they differ, as they always do.
    if (file.kind === 'untracked') return git(r.root, ['diff', ...flags, '--no-index', '--', '/dev/null', path], [0, 1]);
    const s = await sides(r, mode);
    if ('error' in s) throw new GitError(s.error, null, '');
    return git(r.root, ['diff', ...flags, '-M', ...s.args, '--', ...paths]);
  };
  try {
    let partial = false;
    let text: string;
    try {
      text = await run(FULL_CONTEXT);
      if (text.length > MAX_DIFF_CHARS) throw new GitError('too large', null, '');
    } catch (e) {
      if (!(e instanceof GitError) || e.message !== 'too large') throw e;
      partial = true;
      text = await run(3);
    }
    if (text.length > MAX_DIFF_CHARS) return { ok: true, sig: signature(text.slice(0, 4096)), binary: false, hunks: [], partial, tooLarge: true, notes: [] };
    return { ok: true, sig: signature(text), partial, tooLarge: false, ...parseUnifiedDiff(text) };
  } catch (e) {
    if (e instanceof GitError && e.message === 'too large') return { ok: true, sig: 'large', binary: false, hunks: [], partial: true, tooLarge: true, notes: [] };
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
