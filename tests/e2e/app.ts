import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A short temp home: macOS caps Unix socket paths at 103 bytes, which the scratch dirs exceed.
export function tempHome(): string {
  return mkdtempSync(join(tmpdir(), 'sbe-'));
}

const apps = new Map<string, ElectronApplication[]>();

export async function launch(home: string, extraEnv: Record<string, string> = {}): Promise<{ app: ElectronApplication; win: Page }> {
  // Test shells run none of the user's startup files: killed mid-start they would leave the user's own tools
  // broken (pyenv's rehash lock in ~/.pyenv stalls every later shell for 60 s), and tests must not depend on them.
  const zdotdir = join(home, 'zdotdir');
  mkdirSync(zdotdir, { recursive: true });
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    ZDOTDIR: zdotdir,
    SWITCHBOARD_HOME: home,
    SWITCHBOARD_E2E: '1',
    SWITCHBOARD_HISTFILE: join(home, 'zsh_history'),
    ...extraEnv,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['out/main/index.js'], env });
  apps.set(home, [...(apps.get(home) ?? []), app]);
  const win = await app.firstWindow();
  await win.waitForFunction(() => {
    const sb = (window as unknown as { __sb?: { store: { getState(): { connection: { state: string }; tabs: unknown[] } } } }).__sb;
    const s = sb?.store.getState();
    return s?.connection.state === 'live' && s.tabs.length > 0;
  });
  await win.waitForSelector('.pane.focused .xterm-screen');
  return { app, win };
}

export function daemonPid(home: string): number | null {
  const lock = join(home, 'daemon.lock');
  return existsSync(lock) ? Number(readFileSync(lock, 'utf8')) : null;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Every process started for this home: the app, its daemons, their shells and whatever those run. */
function processesOf(home: string): number[] {
  let out = '';
  try {
    out = execFileSync('ps', ['-E', '-A', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return [];
  }
  return out
    .split('\n')
    .filter((line) => line.includes(`=${home}/`) || line.includes(`=${home} `) || line.endsWith(`=${home}`))
    .map((line) => Number.parseInt(line, 10))
    .filter((pid) => pid > 0 && pid !== process.pid);
}

async function until(done: () => boolean, ms: number): Promise<void> {
  for (const end = Date.now() + ms; !done() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
}

export async function cleanup(home: string): Promise<void> {
  // Close the app first: a live window would see its daemon die and start a new one (as it should for users).
  for (const app of apps.get(home) ?? []) await app.close().catch(() => undefined);
  apps.delete(home);
  // Shells too, and wait for them all: zsh writes its history file on hangup, into the folder being removed.
  // SIGTERM first: a shell still starting may be inside `pyenv rehash`, whose lock only a trap removes. Killed
  // outright it leaves ~/.pyenv/shims/.pyenv-shim behind, and the next shell on the machine waits 60 s for it.
  const pids = processesOf(home);
  for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGTERM');
  await until(() => pids.every((pid) => !alive(pid)), 1_500);
  for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
  await until(() => pids.every((pid) => !alive(pid)), 5_000);
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/** Text of a terminal's whole buffer, as the renderer holds it. */
export function screenText(win: Page, sessionId: string): Promise<string> {
  return win.evaluate((id) => {
    const sb = (window as unknown as { __sb: { pool: { get(id: string): { term: { buffer: { active: { length: number; getLine(i: number): { translateToString(trim: boolean): string } | undefined } } } } | undefined } } }).__sb;
    const b = sb.pool.get(id)?.term.buffer.active;
    if (!b) return '';
    const out: string[] = [];
    for (let i = 0; i < b.length; i += 1) out.push(b.getLine(i)?.translateToString(true) ?? '');
    return out.join('\n');
  }, sessionId);
}

export interface StoreView {
  sessions: Record<string, { id: string; pid: number; name: string | null; color: string | null; status: string; restoredFrom: unknown }>;
  tabs: Array<{ id: string; focusedPaneId: string; root: unknown }>;
  focused: string | null;
}

export function storeView(win: Page): Promise<StoreView> {
  return win.evaluate(() => {
    type Node = { kind: 'pane'; id: string; sessionId: string } | { kind: 'split'; a: Node; b: Node };
    const s = (window as unknown as { __sb: { store: { getState(): { sessions: StoreView['sessions']; tabs: Array<{ id: string; focusedPaneId: string; root: Node }>; activeTabId: string } } } }).__sb.store.getState();
    const find = (n: Node, id: string): string | null => (n.kind === 'pane' ? (n.id === id ? n.sessionId : null) : (find(n.a, id) ?? find(n.b, id)));
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return { sessions: s.sessions, tabs: s.tabs, focused: tab ? find(tab.root, tab.focusedPaneId) : null };
  });
}

/** Types into the focused pane once its shell has drawn a prompt: zsh can drop input typed before its line editor starts. */
export async function typeInto(win: Page, text: string): Promise<void> {
  await win.waitForFunction(() => {
    type Node = { kind: 'pane'; id: string; sessionId: string } | { kind: 'split'; a: Node; b: Node };
    const s = (window as unknown as { __sb: { store: { getState(): { sessions: Record<string, { shell: { integrated: boolean } }>; tabs: Array<{ focusedPaneId: string; root: Node }> } } } }).__sb.store.getState();
    const tab = s.tabs[0];
    const find = (n: Node): string | null => (n.kind === 'pane' ? (n.id === tab!.focusedPaneId ? n.sessionId : null) : (find(n.a) ?? find(n.b)));
    const id = tab ? find(tab.root) : null;
    return !!id && s.sessions[id]?.shell.integrated === true;
  }).catch(async (err: Error) => {
    const { focused, sessions } = await storeView(win);
    const screen = focused ? await screenText(win, focused) : '(no focused terminal)';
    throw new Error(`the focused shell never drew a prompt (status ${focused ? sessions[focused]?.status : '-'}); its screen:\n${screen.trimEnd()}`, { cause: err });
  });
  await win.locator('.pane.focused .xterm-helper-textarea').focus();
  await win.keyboard.type(text);
}

export function command(win: Page, id: string): Promise<void> {
  return win.evaluate((c) => (window as unknown as { __sb: { runCommand(id: string): void } }).__sb.runCommand(c), id);
}
