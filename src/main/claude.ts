import { dialog, type BrowserWindow } from 'electron';
import { closeSync, copyFileSync, existsSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { UUID_RE } from '../shared/protocol';
import { connect, disconnect, HOOK_EVENTS, isConnected, parseSettings } from './claude-hooks';

export interface ClaudeStatus {
  connected: boolean;
  path: string;
  error: string | null;
}

export interface ClaudeSessionSummary {
  id: string;
  title: string;
  cwd: string;
  branch: string | null;
  updatedAt: number;
}

const HEAD_BYTES = 64 * 1024;

const configDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export const settingsPath = () => process.env.SWITCHBOARD_CLAUDE_SETTINGS || join(configDir(), 'settings.json');
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function claudeStatus(): ClaudeStatus {
  const path = settingsPath();
  try {
    return { connected: isConnected(parseSettings(readOrNull(path))), path, error: null };
  } catch (e) {
    return { connected: false, path, error: errorText(e) };
  }
}

/** Adds or removes Switchboard's hooks in Claude Code's settings.json, after a confirm, with a backup. */
export async function setClaudeConnected(win: BrowserWindow | null, on: boolean): Promise<ClaudeStatus> {
  const path = settingsPath();
  let current: Record<string, unknown>;
  try {
    current = parseSettings(readOrNull(path));
  } catch (e) {
    return { connected: false, path, error: `left untouched: ${errorText(e)}` };
  }
  if (on && !process.env.SWITCHBOARD_E2E) {
    const opts = {
      type: 'question' as const,
      message: 'Connect Claude Code to Switchboard?',
      detail:
        `Adds one hook for ${HOOK_EVENTS.join(', ')} to ${path}. A backup is saved beside it.\n\n` +
        'The hook only reports inside Switchboard terminals; Claude in any other terminal is unaffected.',
      buttons: ['Connect', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    if (response !== 0) return claudeStatus();
  }
  const next = on ? connect(current) : disconnect(current);
  if (existsSync(path)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    copyFileSync(path, `${path}.switchboard-backup-${stamp}`);
  }
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600;
  const tmp = `${path}.switchboard-tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode });
  renameSync(tmp, path);
  return claudeStatus();
}

function head(file: string): string {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = readSync(fd, buf, 0, HEAD_BYTES, 0);
    return buf.toString('utf8', 0, n);
  } finally {
    closeSync(fd);
  }
}

function summarize(file: string, id: string, updatedAt: number): ClaudeSessionSummary | null {
  let cwd: string | null = null;
  let branch: string | null = null;
  let title: string | null = null;
  // Only the head: transcripts reach megabytes and the first prompt is near the top.
  for (const line of head(file).split('\n')) {
    if (!line.startsWith('{"') || !line.includes('"type":"user"')) continue;
    let o: { cwd?: unknown; gitBranch?: unknown; isMeta?: unknown; isSidechain?: unknown; message?: { content?: unknown } };
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof o.cwd === 'string') cwd ??= o.cwd;
    if (typeof o.gitBranch === 'string' && o.gitBranch && o.gitBranch !== 'HEAD') branch ??= o.gitBranch;
    if (title || o.isMeta || o.isSidechain) continue;
    const c = o.message?.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: { text?: unknown }) => (typeof p?.text === 'string' ? p.text : '')).join(' ') : '';
    const clean = text.trim();
    if (clean && !clean.startsWith('<')) title = clean.replace(/\s+/g, ' ').slice(0, 90);
  }
  return cwd ? { id, title: title ?? '(no prompt yet)', cwd, branch, updatedAt } : null;
}

/** Recent Claude Code sessions started in any of `roots`, newest first. */
export function claudeHistory(roots: string[], limit = 40): ClaudeSessionSummary[] {
  const base = join(configDir(), 'projects');
  const out: ClaudeSessionSummary[] = [];
  for (const root of new Set(roots)) {
    const dir = join(base, root.replace(/[^a-zA-Z0-9]/g, '-'));
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    const files = names
      .filter((n) => n.endsWith('.jsonl') && UUID_RE.test(n.slice(0, -6)))
      .map((n) => ({ n, mtime: statSync(join(dir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit);
    for (const f of files) {
      try {
        const s = summarize(join(dir, f.n), f.n.slice(0, -6), f.mtime);
        if (s) out.push(s);
      } catch {
        // An unreadable transcript just isn't listed.
      }
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}
