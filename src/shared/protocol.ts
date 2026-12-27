// Bump on any incompatible message change: the daemon outlives the app, so mixed builds meet often.
export const PROTOCOL_VERSION = 1;

export const SESSION_COLORS = ['phosphor', 'cyan', 'amber', 'crimson', 'violet', 'ice', 'toxic', 'bone'] as const;
export type SessionColor = (typeof SESSION_COLORS)[number];

export type ClaudeState = 'idle' | 'working' | 'needs_you' | 'done';

export interface ClaudeInfo {
  sessionId: string;
  state: ClaudeState;
  message: string | null;
  since: number;
  turnStartedAt: number | null;
}

export interface CommandMark {
  /** Lines count from the first line of the snapshot the mark travels with. */
  line: number;
  outputLine: number | null;
  endLine: number | null;
  command: string | null;
  exitCode: number | null;
  startedAt: number | null;
  endedAt: number | null;
}

export interface ShellState {
  integrated: boolean;
  running: boolean;
  command: string | null;
  commandStartedAt: number | null;
  lastExitCode: number | null;
}

export interface GitInfo {
  root: string;
  repo: string;
  branch: string | null;
  ticket: string | null;
  worktree: boolean;
  mainRoot: string;
}

export type SessionStatus = 'running' | 'exited';

export interface SessionMeta {
  id: string;
  /** Set by the user; null shows `title`, the latest OSC 0/2 title. */
  name: string | null;
  title: string;
  color: SessionColor | null;
  workspaceId: string | null;
  cwd: string;
  pid: number;
  cols: number;
  rows: number;
  createdAt: number;
  lastOutputAt: number;
  /** Printing on its own: echoes and redraws after input or a resize don't count. Missing from older hosts. */
  busy?: boolean;
  status: SessionStatus;
  exitCode: number | null;
  restoredFrom: { endedAt: number } | null;
  shell: ShellState;
  git: GitInfo | null;
  claude: ClaudeInfo | null;
  lastClaudeSessionId: string | null;
}

/** A terminal the user closed, kept (with its history) for "Recently closed". */
export interface ClosedTerminal {
  id: string;
  name: string | null;
  title: string;
  color: SessionColor | null;
  cwd: string;
  git: GitInfo | null;
  closedAt: number;
  lastClaudeSessionId: string | null;
}

export type StartupAction = { kind: 'command'; command: string } | { kind: 'claude-resume'; sessionId: string };

export interface CreateOptions {
  cwd?: string;
  cols: number;
  rows: number;
  name?: string | null;
  color?: SessionColor | null;
  workspaceId?: string | null;
  startup?: StartupAction;
}

export type ClientRole = 'window' | 'control';

export type ClientMessage =
  | { t: 'hello'; protocol: number; role: ClientRole }
  | { t: 'create'; req: number; opts: CreateOptions }
  | { t: 'attach'; id: string; cols: number; rows: number }
  | { t: 'detach'; id: string }
  | { t: 'input'; id: string; data: string }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'ack'; id: string; chars: number }
  | { t: 'update'; id: string; name?: string | null; color?: SessionColor | null; workspaceId?: string | null }
  | { t: 'restart'; id: string }
  /** Runs a command at the next prompt; `interrupt` first stops whatever is running (Ctrl-C). */
  | { t: 'run'; id: string; command: string; interrupt: boolean }
  | { t: 'kill'; id: string }
  | { t: 'seen'; id: string }
  | { t: 'reopen'; req: number; id: string }
  /** Drops one closed terminal from "Recently closed", or all of them when id is null. */
  | { t: 'forget'; id: string | null }
  | { t: 'shutdown' };

export type DaemonMessage =
  | { t: 'welcome'; protocol: number; daemonVersion: string; pid: number; sessions: SessionMeta[]; closed?: ClosedTerminal[] }
  | { t: 'closed'; closed: ClosedTerminal[] }
  | { t: 'refused'; reason: string; protocol: number }
  | { t: 'created'; req: number; session: SessionMeta }
  | { t: 'snapshot'; id: string; data: string; cols: number; rows: number; marks: CommandMark[] }
  | { t: 'data'; id: string; data: string }
  | { t: 'session'; session: SessionMeta }
  | { t: 'removed'; id: string }
  | { t: 'error'; req?: number; id?: string; message: string };

// VS Code's FlowControlConstants (src/vs/platform/terminal/common/terminal.ts).
export const FLOW = { highChars: 100_000, lowChars: 5_000, ackChars: 5_000 } as const;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
