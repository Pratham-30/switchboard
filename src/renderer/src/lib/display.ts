import type { ClosedTerminal, SessionMeta } from '../../../shared/protocol';
import type { Group } from '../state/store';
import { SESSION_HEX } from '../theme/themes';

export type LampKind = 'needs' | 'working' | 'running' | 'done' | 'idle' | 'failed' | 'exited';

export function displayName(s: SessionMeta | undefined): string {
  if (!s) return '…';
  if (s.name) return s.name;
  // Claude Code prefixes its title with a status glyph; the words after it are the useful part.
  const title = s.title.replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (title) return title;
  return baseName(s.cwd) || 'zsh';
}

export function baseName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? '';
}

export function shortCwd(path: string, home = homeGuess(path)): string {
  if (home && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`;
  return path;
}

function homeGuess(path: string): string | null {
  const m = /^\/Users\/[^/]+/.exec(path);
  return m ? m[0] : null;
}

export function lamp(s: SessionMeta | undefined): LampKind {
  if (!s) return 'idle';
  if (s.status === 'exited') return s.exitCode === 0 ? 'exited' : 'failed';
  if (s.claude?.state === 'needs_you') return 'needs';
  if (s.claude?.state === 'working') return 'working';
  if (s.claude?.state === 'done') return 'done';
  if (s.shell.running) return 'running';
  return 'idle';
}

export const LAMP_LABEL: Record<LampKind, string> = {
  needs: 'needs you',
  working: 'working',
  running: 'running',
  done: 'done',
  idle: 'idle',
  failed: 'exited with error',
  exited: 'exited',
};

/** A grouped terminal wears its group's colour; otherwise its own. */
export function colorOf(s: SessionMeta | undefined, groups: Group[] = []): string | null {
  const g = s?.workspaceId ? groups.find((x) => x.id === s.workspaceId) : undefined;
  if (g) return SESSION_HEX[g.color];
  return s?.color ? SESSION_HEX[s.color] : null;
}

export type StatusKind = 'needs' | 'claude' | 'claudeDone' | 'claudeIdle' | 'running' | 'success' | 'failure' | 'idle' | 'exited';

export interface FinishedInfo {
  exitCode: number | null;
  command: string | null;
  took: number;
}

/** What a terminal is doing, for the pixel status: Claude first, then the shell, then an unseen finish. */
const PREFIXES = new Set(['command', 'exec', 'nohup', 'time', 'env', 'noglob', 'caffeinate']);
const RUNNERS = new Set(['npx', 'bunx', 'pnpx']);

/** Whether a command line starts Claude Code, so its terminal reads as Claude even without the hooks. */
export function isClaudeCommand(command: string | null): boolean {
  const words = (command ?? '').trim().split(/\s+/).filter((w) => w && !/^[A-Za-z_]\w*=/.test(w));
  let i = 0;
  while (i < words.length && (PREFIXES.has(words[i]!) || words[i]!.startsWith('-'))) i += 1;
  if (RUNNERS.has(words[i] ?? '')) {
    i += 1;
    while (words[i]?.startsWith('-')) i += 1;
  }
  const prog = words[i] ?? '';
  return /(^|\/)claude$/.test(prog) || /^@anthropic-ai\/claude-code(@|$)/.test(prog);
}

export function statusOf(s: SessionMeta | undefined, finished?: FinishedInfo): StatusKind {
  if (!s) return 'idle';
  if (s.status === 'exited') return 'exited';
  if (s.claude) {
    if (s.claude.state === 'needs_you') return 'needs';
    if (s.claude.state === 'working') return 'claude';
    if (s.claude.state === 'done') return 'claudeDone';
    return 'claudeIdle';
  }
  // Without the hooks, Claude printing on its own is working (its spinner never stops); quiet, it waits for you.
  if (s.shell.running && isClaudeCommand(s.shell.command)) return s.busy ? 'claude' : 'claudeIdle';
  if (s.shell.running) return 'running';
  if (finished) return finished.exitCode === 0 ? 'success' : 'failure';
  return 'idle';
}

function seconds(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1_000))}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1_000)}s`;
}

export function statusText(kind: StatusKind, s: SessionMeta | undefined, finished?: FinishedInfo): string {
  switch (kind) {
    case 'needs':
      return s?.claude?.message ?? 'Claude needs you';
    case 'claude':
      return 'Claude is working';
    case 'claudeDone':
      return 'Claude finished';
    case 'claudeIdle':
      return s?.claude ? 'Claude is waiting for a prompt' : 'Claude is waiting for you';
    case 'running':
      return s?.shell.command ? `running: ${s.shell.command}` : 'running';
    case 'success':
      return `done in ${seconds(finished?.took ?? 0)}${finished?.command ? `: ${finished.command}` : ''}`;
    case 'failure':
      return `failed (exit ${finished?.exitCode ?? '?'}) after ${seconds(finished?.took ?? 0)}${finished?.command ? `: ${finished.command}` : ''}`;
    case 'exited':
      return `exited ${s?.exitCode ?? ''}`.trim();
    default:
      return 'idle';
  }
}

export function closedName(c: ClosedTerminal): string {
  return c.name ?? (c.title.replace(/^[^\p{L}\p{N}]+/u, '').trim() || baseName(c.cwd) || 'zsh');
}

export function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
