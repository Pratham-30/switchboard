import { execFile } from 'node:child_process';
import { basename, dirname, isAbsolute, resolve as resolvePath } from 'node:path';
import type { GitInfo } from '../shared/protocol';

const TICKET_RE = /\b([A-Z][A-Z0-9]+-\d+)\b/;
const TTL_MS = 1_500;
const cache = new Map<string, { at: number; value: Promise<GitInfo | null> }>();

export function parseGit(cwd: string, stdout: string): GitInfo | null {
  const [root, branch, gitDir, commonDir] = stdout.trim().split('\n');
  if (!root || !gitDir || !commonDir) return null;
  const abs = (p: string) => (isAbsolute(p) ? p : resolvePath(cwd, p));
  const worktree = abs(gitDir) !== abs(commonDir);
  const mainRoot = worktree ? dirname(abs(commonDir)) : root;
  const b = branch && branch !== 'HEAD' ? branch : null;
  return { root, repo: basename(mainRoot), branch: b, ticket: b?.match(TICKET_RE)?.[1] ?? null, worktree, mainRoot };
}

/** Repo, branch, ticket and worktree for a directory; null outside git. Cached briefly per directory. */
export function gitInfo(cwd: string): Promise<GitInfo | null> {
  const now = Date.now();
  const hit = cache.get(cwd);
  if (hit && now - hit.at < TTL_MS) return hit.value;
  const value = new Promise<GitInfo | null>((resolve) => {
    execFile(
      'git',
      ['-C', cwd, 'rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD', '--git-dir', '--git-common-dir'],
      { timeout: 2_000, env: { PATH: `/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin:${process.env.PATH ?? ''}`, HOME: process.env.HOME ?? '' } },
      (err, stdout) => resolve(err ? null : parseGit(cwd, stdout)),
    );
  });
  cache.set(cwd, { at: now, value });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return value;
}
