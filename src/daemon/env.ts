import { homedir } from 'node:os';

// Inherited markers a fresh terminal must not see.
const STRIP_EXACT = new Set([
  'CLAUDECODE',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID',
  'ITERM_SESSION_ID',
  'ITERM_PROFILE',
  'LC_TERMINAL',
  'LC_TERMINAL_VERSION',
  'COLORFGBG',
  'WINDOWID',
  'TMUX',
  'TMUX_PANE',
  'STY',
  'SHLVL',
  'OLDPWD',
  '__CFBundleIdentifier',
]);
const STRIP_PREFIXES = ['CLAUDE_CODE_', 'ELECTRON_', 'SWITCHBOARD_', 'WARP_', 'KITTY_', 'GHOSTTY_', 'WEZTERM_', 'ALACRITTY_', 'VSCODE_'];

export interface PtyEnvOptions {
  sessionId: string;
  hookSock: string;
  cwd: string;
  version: string;
  zshIntegrationDir: string | null;
}

export function buildPtyEnv(base: NodeJS.ProcessEnv, o: PtyEnvOptions): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (STRIP_EXACT.has(k) || STRIP_PREFIXES.some((p) => k.startsWith(p))) continue;
    env[k] = v;
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.TERM_PROGRAM = 'Switchboard';
  env.TERM_PROGRAM_VERSION = o.version;
  // A Dock-launched app has no LANG.
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = 'en_US.UTF-8';
  env.PWD = o.cwd;
  if (base.SWITCHBOARD_HISTFILE) env.SWITCHBOARD_HISTFILE = base.SWITCHBOARD_HISTFILE;
  env.SWITCHBOARD_SESSION_ID = o.sessionId;
  env.SWITCHBOARD_HOOK_SOCK = o.hookSock;
  if (o.zshIntegrationDir) {
    env.SWITCHBOARD_USER_ZDOTDIR = base.ZDOTDIR || base.HOME || homedir();
    env.ZDOTDIR = o.zshIntegrationDir;
  }
  return env;
}
