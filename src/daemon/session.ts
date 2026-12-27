import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import * as headlessNs from '@xterm/headless';
import * as serializeNs from '@xterm/addon-serialize';
import * as ptyNs from 'node-pty';
import {
  FLOW,
  SESSION_COLORS,
  UUID_RE,
  type CommandMark,
  type CreateOptions,
  type DaemonMessage,
  type SessionColor,
  type SessionMeta,
  type ShellState,
  type StartupAction,
} from '../shared/protocol';
import { cjsExport } from './cjs';
import { isTerminalChatter, reduceClaude, type HookEvent } from './claude';
import { buildPtyEnv } from './env';
import { gitInfo } from './git';
import type { Logger } from './log';
import { decodeOscText } from './shell';

const Terminal = cjsExport<typeof headlessNs.Terminal>(headlessNs, 'Terminal');
const SerializeAddon = cjsExport<typeof serializeNs.SerializeAddon>(serializeNs, 'SerializeAddon');
const spawnPty = cjsExport<typeof ptyNs.spawn>(ptyNs, 'spawn');

const MIRROR_HIGH_CHARS = 2_000_000;
const MIRROR_LOW_CHARS = 250_000;
const BATCH_MS = 5;
const BATCH_MAX_CHARS = 64 * 1024;
const STALL_MS = 10_000;
const KILL_GRACE_MS = 3_000;
const STARTUP_AFTER_FIRST_OUTPUT_MS = 300;
const STARTUP_FALLBACK_MS = 3_000;
// Busy is a second of output nobody typed for; a quiet gap ends it.
const ECHO_MS = 250;
const BUSY_AFTER_MS = 1_000;
const BUSY_GAP_MS = 1_500;
const STARTUP_INTEGRATED_FALLBACK_MS = 10_000;
const MAX_NAME = 80;
const MAX_MARKS = 1_000;

type Marker = NonNullable<ReturnType<InstanceType<typeof Terminal>['registerMarker']>>;

interface Mark {
  prompt: Marker;
  output: Marker | null;
  end: Marker | null;
  command: string | null;
  exitCode: number | null;
  startedAt: number | null;
  endedAt: number | null;
}

const lineOf = (m: Marker | null): number | null => (m && !m.isDisposed && m.line >= 0 ? m.line : null);

export interface Peer {
  readonly id: number;
  send(msg: DaemonMessage): void;
}

interface Attachment {
  peer: Peer;
  phase: 'snapshotting' | 'live';
  /** Output newer than the snapshot point, held until the snapshot is sent. */
  pending: string[];
  out: string;
  unacked: number;
  lastAckAt: number;
}

export interface SessionRecord {
  v: 1;
  meta: SessionMeta;
  /** The whole scrollback, without the alternate screen or terminal modes. */
  buffer: string;
  /** Command marks, in lines of `buffer`. */
  marks?: CommandMark[];
  savedAt: number;
}

export interface SessionDeps {
  shell: string;
  version: string;
  hookSock: string;
  scrollback: number;
  zshIntegrationDir: string | null;
  /** Defaults to the daemon's own environment; tests point HOME at a temp dir. */
  baseEnv?: NodeJS.ProcessEnv;
  log: Logger;
  /** `urgent`: a state transition clients must not miss (command start/end, Claude state), sent at once. */
  onMeta(session: Session, urgent: boolean): void;
  onExit(session: Session): void;
}

export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_NAME);
  return s.length > 0 ? s : null;
}

export function cleanColor(v: unknown): SessionColor | null {
  return (SESSION_COLORS as readonly unknown[]).includes(v) ? (v as SessionColor) : null;
}

const clamp = (v: unknown, fallback: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Math.floor(typeof v === 'number' && Number.isFinite(v) ? v : fallback)));
export const clampCols = (v: unknown) => clamp(v, 80, 2, 1000);
export const clampRows = (v: unknown) => clamp(v, 24, 1, 500);

const freshShell = (): ShellState => ({
  integrated: false,
  running: false,
  command: null,
  commandStartedAt: null,
  lastExitCode: null,
});

export function startupCommand(action: StartupAction): string | null {
  if (action.kind === 'command') return action.command.trim() || null;
  // Interpolated into a shell command, so only an exact UUID passes.
  return UUID_RE.test(action.sessionId) ? `claude --resume ${action.sessionId}` : null;
}

/** A pty, a headless mirror of its screen, and the clients attached to it. */
export class Session {
  readonly id: string;
  meta: SessionMeta;
  dirty = true;
  /** A change worth saving at once (name, colour, cwd); output alone waits for the save throttle. */
  metaDirty = true;
  lastSavedAt = 0;
  killRequested = false;
  private lastInputAt = 0;
  private busySince = 0;
  private lastBusyOutputAt = 0;

  private proc: ptyNs.IPty | null = null;
  private readonly mirror: InstanceType<typeof Terminal>;
  private readonly serializer: InstanceType<typeof SerializeAddon>;
  private seq = 0;
  private parsedSeq = 0;
  private mirrorPending = 0;
  private readonly waiters: Array<{ seq: number; fn: () => void }> = [];
  private readonly attachments = new Map<Peer, Attachment>();
  private flushTimer: NodeJS.Timeout | null = null;
  private clientsPaused = false;
  private mirrorPaused = false;
  private ptyPaused = false;
  private killTimer: NodeJS.Timeout | null = null;
  private startup: StartupAction | null;
  private startupTimer: NodeJS.Timeout | null = null;
  private sawOutput = false;
  private spawnOnStart: boolean;
  private disposed = false;
  private integrated = false;
  private readonly marks: Mark[] = [];
  private pendingCommand: string | null = null;
  /** Command waiting for the next prompt (service restart). */
  private queued: string | null = null;

  constructor(
    private readonly deps: SessionDeps,
    init: { id: string; opts: CreateOptions } | { record: SessionRecord; reopened?: boolean },
  ) {
    const now = Date.now();
    if ('record' in init) {
      const m = init.record.meta;
      this.id = m.id;
      // After a daemon restart only terminals that were running come back to life; a reopened one always does.
      this.spawnOnStart = init.reopened === true || m.status === 'running';
      this.meta = {
        ...m,
        pid: 0,
        lastOutputAt: now,
        busy: false,
        restoredFrom: { endedAt: init.record.savedAt },
        shell: freshShell(),
        git: m.git ?? null,
        claude: null,
        lastClaudeSessionId: m.claude?.sessionId ?? m.lastClaudeSessionId ?? null,
      };
      this.startup = null;
    } else {
      const o = init.opts;
      this.id = init.id;
      this.spawnOnStart = true;
      this.meta = {
        id: init.id,
        name: cleanName(o.name),
        title: '',
        color: cleanColor(o.color),
        workspaceId: typeof o.workspaceId === 'string' ? o.workspaceId : null,
        cwd: o.cwd && existsSync(o.cwd) ? o.cwd : homedir(),
        pid: 0,
        cols: clampCols(o.cols),
        rows: clampRows(o.rows),
        createdAt: now,
        lastOutputAt: now,
        status: 'running',
        exitCode: null,
        restoredFrom: null,
        shell: freshShell(),
        git: null,
        claude: null,
        lastClaudeSessionId: null,
      };
      this.startup = o.startup ?? null;
    }

    this.mirror = new Terminal({
      cols: this.meta.cols,
      rows: this.meta.rows,
      scrollback: deps.scrollback,
      allowProposedApi: true,
    });
    this.serializer = new SerializeAddon();
    // Typed for the browser Terminal; works on headless, as in VS Code's ptyHost.
    this.mirror.loadAddon(this.serializer as never);
    this.mirror.onTitleChange((title) => {
      this.meta.title = title.slice(0, 200);
      this.changed();
    });
    // Query replies (DA, cursor position): an attached xterm answers itself, otherwise the mirror does.
    this.mirror.onData((reply) => {
      if (!this.hasLiveAttachment()) this.proc?.write(reply);
    });
    this.installMarks();

    if ('record' in init && init.record.buffer.length > 0) {
      const when = new Date(init.record.savedAt).toLocaleString();
      const note = init.reopened
        ? `reopened · closed around ${when}`
        : this.spawnOnStart
          ? `restored · the previous shell ended around ${when}`
          : `exited before ${when}`;
      const marks = init.record.marks ?? [];
      this.ingest(init.record.buffer, () => this.restoreMarks(marks));
      this.ingest(`\x1b[0m\r\n\x1b[2m── ${note} ──\x1b[0m\r\n`);
    }
  }

  start(): void {
    if (this.spawnOnStart) this.spawn();
  }

  attach(peer: Peer, cols: number, rows: number): void {
    const a: Attachment = { peer, phase: 'snapshotting', pending: [], out: '', unacked: 0, lastAckAt: Date.now() };
    this.attachments.set(peer, a);
    this.resize(cols, rows);
    this.whenParsed(this.seq, () => {
      if (this.attachments.get(peer) !== a) return; // detached or re-attached meanwhile
      peer.send({
        t: 'snapshot',
        id: this.id,
        data: this.serializer.serialize({ scrollback: this.deps.scrollback }),
        cols: this.mirror.cols,
        rows: this.mirror.rows,
        marks: this.exportMarks(),
      });
      a.phase = 'live';
      a.out = a.pending.join('');
      a.pending = [];
      if (a.out.length > 0) this.scheduleFlush();
    });
  }

  detach(peer: Peer): void {
    if (this.attachments.delete(peer)) this.updateFlow();
  }

  ack(peer: Peer, chars: number): void {
    const a = this.attachments.get(peer);
    if (!a) return;
    a.unacked = Math.max(0, a.unacked - chars);
    a.lastAckAt = Date.now();
    this.updateFlow();
  }

  checkStalls(now: number): void {
    for (const a of [...this.attachments.values()]) {
      if (a.phase === 'live' && a.unacked > FLOW.highChars && now - a.lastAckAt > STALL_MS) {
        this.attachments.delete(a.peer);
        a.peer.send({ t: 'error', id: this.id, message: 'stalled: detached until the window catches up' });
        this.deps.log.warn(`session ${this.id}: detached stalled client ${a.peer.id}`);
      }
    }
    this.updateFlow();
  }

  checkBusy(now: number): void {
    if (this.meta.busy && now - this.lastBusyOutputAt > BUSY_GAP_MS) {
      this.meta.busy = false;
      this.changed();
    }
  }

  private noteBusy(now: number): void {
    if (now - this.lastInputAt <= ECHO_MS) return;
    if (now - this.lastBusyOutputAt > BUSY_GAP_MS) this.busySince = now;
    this.lastBusyOutputAt = now;
    if (!this.meta.busy && now - this.busySince >= BUSY_AFTER_MS) {
      this.meta.busy = true;
      this.changed();
    }
  }

  get attachedCount(): number {
    return this.attachments.size;
  }

  write(data: string): void {
    this.lastInputAt = Date.now();
    if (this.proc) {
      this.proc.write(data);
      // Answering a permission prompt is typing into it; Claude sends no hook for that.
      if (this.meta.claude?.state === 'needs_you' && !isTerminalChatter(data)) {
        this.meta.claude = { ...this.meta.claude, state: 'working', message: null, since: Date.now() };
        this.changed(true);
      }
      return;
    }
    if (this.meta.status === 'exited' && !this.killRequested && /[\r\n]/.test(data)) this.restart();
  }

  resize(cols: number, rows: number): void {
    const c = clampCols(cols);
    const r = clampRows(rows);
    if (c === this.meta.cols && r === this.meta.rows) return;
    this.lastInputAt = Date.now();
    this.meta.cols = c;
    this.meta.rows = r;
    try {
      this.proc?.resize(c, r);
    } catch {
      // Resize can race a closing pty.
    }
    this.mirror.resize(c, r);
    this.changed();
  }

  update(fields: { name?: unknown; color?: unknown; workspaceId?: unknown }): void {
    if ('name' in fields) this.meta.name = cleanName(fields.name);
    if ('color' in fields) this.meta.color = cleanColor(fields.color);
    if ('workspaceId' in fields) {
      const w = fields.workspaceId;
      this.meta.workspaceId = typeof w === 'string' && w.length > 0 && w.length <= 200 ? w : null;
    }
    this.metaDirty = true;
    this.changed();
  }

  claudeEvent(ev: HookEvent): void {
    const next = reduceClaude(this.meta.claude, ev, Date.now());
    if (next === undefined) return;
    if (next) this.meta.lastClaudeSessionId = next.sessionId;
    this.meta.claude = next;
    this.changed(true);
  }

  /** The user has looked at a finished turn; "done" settles back to idle. */
  seen(): void {
    if (this.meta.claude?.state !== 'done') return;
    this.meta.claude = { ...this.meta.claude, state: 'idle', since: Date.now() };
    this.changed(true);
  }

  run(command: string, interrupt: boolean): void {
    const cmd = command.trim();
    if (!cmd || !this.proc) return;
    if (this.meta.shell.integrated && this.meta.shell.running) {
      this.queued = cmd;
      if (interrupt) this.proc.write('\x03');
      return;
    }
    this.proc.write(`${cmd}\r`);
  }

  restart(): void {
    if (this.proc || this.killRequested || this.disposed) return;
    this.ingest('\r\n\x1b[2m── restarted ──\x1b[0m\r\n');
    this.meta.shell = freshShell();
    this.spawn();
    this.changed();
  }

  kill(): void {
    this.killRequested = true;
    const proc = this.proc;
    if (!proc) {
      this.deps.onExit(this);
      return;
    }
    try {
      proc.kill();
    } catch {
      // Already gone; onExit follows.
    }
    this.killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Exited during the grace period.
      }
    }, KILL_GRACE_MS);
  }

  toRecord(): SessionRecord {
    return {
      v: 1,
      meta: this.meta,
      buffer: this.serializer.serialize({ scrollback: this.deps.scrollback, excludeAltBuffer: true, excludeModes: true }),
      marks: this.exportMarks(),
      savedAt: Date.now(),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const t of [this.flushTimer, this.killTimer, this.startupTimer]) if (t) clearTimeout(t);
    this.attachments.clear();
    this.waiters.length = 0;
    try {
      this.proc?.kill();
    } catch {
      // Already gone.
    }
    this.proc = null;
    this.mirror.dispose();
  }

  private spawn(): void {
    const cwd = existsSync(this.meta.cwd) ? this.meta.cwd : homedir();
    this.meta.cwd = cwd;
    const shell = this.deps.shell;
    const zdotdir = /(^|\/)zsh$/.test(shell) ? this.deps.zshIntegrationDir : null;
    this.integrated = zdotdir !== null;
    this.pendingCommand = null;
    const env = buildPtyEnv(this.deps.baseEnv ?? process.env, {
      sessionId: this.id,
      hookSock: this.deps.hookSock,
      cwd,
      version: this.deps.version,
      zshIntegrationDir: zdotdir,
    });
    const proc = spawnPty(shell, ['-l'], { name: 'xterm-256color', cols: this.meta.cols, rows: this.meta.rows, cwd, env });
    this.proc = proc;
    this.ptyPaused = false;
    this.sawOutput = false;
    this.meta.pid = proc.pid;
    this.meta.status = 'running';
    this.meta.exitCode = null;
    proc.onData((d) => this.ingest(d));
    proc.onExit(({ exitCode }) => {
      if (this.proc === proc) this.exited(exitCode);
    });
    this.refreshGit();
    if (this.startup) {
      const wait = this.integrated ? STARTUP_INTEGRATED_FALLBACK_MS : STARTUP_FALLBACK_MS;
      this.startupTimer = setTimeout(() => this.runStartup(), wait);
    }
    this.deps.log.info(`session ${this.id}: spawned ${shell} pid ${proc.pid} in ${cwd}`);
  }

  private ingest(data: string, afterParse?: () => void): void {
    if (this.disposed) return;
    const s = ++this.seq;
    const len = data.length;
    this.mirrorPending += len;
    this.mirror.write(data, () => {
      this.parsed(s, len);
      afterParse?.();
    });
    for (const a of this.attachments.values()) {
      if (a.phase === 'live') a.out += data;
      else a.pending.push(data);
    }
    this.meta.lastOutputAt = Date.now();
    this.dirty = true;
    this.noteBusy(this.meta.lastOutputAt);
    if (this.proc && !this.sawOutput) {
      this.sawOutput = true;
      // Without shell integration this is the best readiness signal: zsh drops input queued before its line editor.
      if (this.startup && !this.integrated) {
        if (this.startupTimer) clearTimeout(this.startupTimer);
        this.startupTimer = setTimeout(() => this.runStartup(), STARTUP_AFTER_FIRST_OUTPUT_MS);
      }
    }
    this.scheduleFlush();
    this.updateFlow();
  }

  private parsed(s: number, len: number): void {
    if (this.disposed) return;
    this.parsedSeq = s;
    this.mirrorPending -= len;
    while (this.waiters.length > 0 && this.waiters[0]!.seq <= s) this.waiters.shift()!.fn();
    if (this.mirrorPaused) this.updateFlow();
  }

  private whenParsed(target: number, fn: () => void): void {
    if (this.parsedSeq >= target) fn();
    else this.waiters.push({ seq: target, fn });
  }

  private scheduleFlush(): void {
    if (this.flushTimer === null) {
      this.flush();
      this.flushTimer = setTimeout(() => this.endFlushWindow(), BATCH_MS);
    } else if (this.maxOut() >= BATCH_MAX_CHARS) {
      this.flush();
    }
  }

  private endFlushWindow(): void {
    this.flushTimer = null;
    if (this.maxOut() > 0) {
      this.flush();
      this.flushTimer = setTimeout(() => this.endFlushWindow(), BATCH_MS);
    }
  }

  private maxOut(): number {
    let m = 0;
    for (const a of this.attachments.values()) if (a.out.length > m) m = a.out.length;
    return m;
  }

  private flush(): void {
    for (const a of this.attachments.values()) {
      if (a.phase !== 'live' || a.out.length === 0) continue;
      const data = a.out;
      a.out = '';
      a.unacked += data.length;
      a.peer.send({ t: 'data', id: this.id, data });
    }
    this.updateFlow();
  }

  private updateFlow(): void {
    let worst = 0;
    for (const a of this.attachments.values()) {
      if (a.phase === 'live') worst = Math.max(worst, a.unacked + a.out.length);
    }
    if (!this.clientsPaused && worst > FLOW.highChars) this.clientsPaused = true;
    else if (this.clientsPaused && worst < FLOW.lowChars) this.clientsPaused = false;
    if (!this.mirrorPaused && this.mirrorPending > MIRROR_HIGH_CHARS) this.mirrorPaused = true;
    else if (this.mirrorPaused && this.mirrorPending < MIRROR_LOW_CHARS) this.mirrorPaused = false;
    const want = this.clientsPaused || this.mirrorPaused;
    if (want !== this.ptyPaused && this.proc) {
      if (want) this.proc.pause();
      else this.proc.resume();
      this.ptyPaused = want;
    }
  }

  private runStartup(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
    const action = this.startup;
    this.startup = null;
    if (!action || !this.proc) return;
    const cmd = startupCommand(action);
    if (cmd) this.proc.write(`${cmd}\r`);
  }

  private exited(exitCode: number): void {
    this.flush();
    this.proc = null;
    for (const t of [this.killTimer, this.startupTimer]) if (t) clearTimeout(t);
    this.killTimer = null;
    this.startupTimer = null;
    this.startup = null;
    this.ptyPaused = false;
    this.meta.status = 'exited';
    this.meta.exitCode = exitCode;
    this.meta.shell.running = false;
    this.dirty = true;
    this.deps.log.info(`session ${this.id}: exited ${exitCode}${this.killRequested ? ' (killed)' : ''}`);
    this.deps.onExit(this);
  }

  private hasLiveAttachment(): boolean {
    for (const a of this.attachments.values()) if (a.phase === 'live') return true;
    return false;
  }

  private exportMarks(): CommandMark[] {
    const out: CommandMark[] = [];
    for (const m of this.marks) {
      const line = lineOf(m.prompt);
      if (line === null) continue;
      out.push({
        line,
        outputLine: lineOf(m.output),
        endLine: lineOf(m.end),
        command: m.command,
        exitCode: m.exitCode,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
      });
    }
    return out;
  }

  // Handlers stay synchronous: a fired write callback must mean the chunk is fully applied.
  private installMarks(): void {
    const parser = this.mirror.parser;
    parser.registerOscHandler(133, (data) => {
      this.onPromptMark(data);
      return true;
    });
    parser.registerOscHandler(6973, (data) => {
      const i = data.indexOf(';');
      const kind = i < 0 ? data : data.slice(0, i);
      const value = i < 0 ? '' : decodeOscText(data.slice(i + 1));
      if (kind === 'cmd') this.pendingCommand = value.slice(0, 2_000);
      else if (kind === 'cwd') this.setCwd(value);
      return true;
    });
    parser.registerOscHandler(7, (data) => {
      const m = /^file:\/\/[^/]*(\/.*)$/.exec(data);
      if (m) {
        try {
          this.setCwd(decodeURIComponent(m[1]!));
        } catch {
          // Malformed escape; ignore.
        }
      }
      return true;
    });
  }

  private onPromptMark(data: string): void {
    const [kind, arg] = data.split(';');
    const sh = this.meta.shell;
    const last = this.marks.at(-1);
    const now = Date.now();
    if (kind === 'A') {
      const b = this.mirror.buffer.active;
      // A prompt redraw (resize, reset-prompt) repeats A on the same line.
      if (last && lineOf(last.prompt) === b.baseY + b.cursorY) return;
      const prompt = this.mirror.registerMarker(0);
      if (prompt) {
        this.marks.push({ prompt, output: null, end: null, command: null, exitCode: null, startedAt: null, endedAt: null });
        if (this.marks.length > MAX_MARKS) {
          const old = this.marks.shift()!;
          for (const m of [old.prompt, old.output, old.end]) m?.dispose();
        }
      }
      if (!sh.integrated) {
        sh.integrated = true;
        this.changed();
      }
    } else if (kind === 'B') {
      if (this.startup) queueMicrotask(() => this.runStartup());
      if (this.queued && !sh.running) {
        const cmd = this.queued;
        this.queued = null;
        queueMicrotask(() => this.proc?.write(`${cmd}\r`));
      }
    } else if (kind === 'C') {
      if (last && last.startedAt === null) {
        last.output = this.mirror.registerMarker(0) ?? null;
        last.command = this.pendingCommand;
        last.startedAt = now;
      }
      sh.running = true;
      sh.command = this.pendingCommand;
      sh.commandStartedAt = now;
      this.pendingCommand = null;
      this.changed(true);
    } else if (kind === 'D') {
      const code = arg !== undefined && /^-?\d+$/.test(arg) ? Number(arg) : null;
      if (last && last.startedAt !== null && last.endedAt === null) {
        last.end = this.mirror.registerMarker(0) ?? null;
        last.exitCode = code;
        last.endedAt = now;
      }
      sh.running = false;
      sh.lastExitCode = code;
      this.changed(true);
      this.refreshGit();
    }
  }

  /** Branches change under a running shell (checkout, worktree add), so this re-reads after cd and every command. */
  refreshGit(): void {
    const cwd = this.meta.cwd;
    void gitInfo(cwd).then((info) => {
      if (this.disposed || this.meta.cwd !== cwd) return;
      if (JSON.stringify(info) === JSON.stringify(this.meta.git)) return;
      this.meta.git = info;
      this.changed();
    });
  }

  /** Re-creates saved marks on a restored screen: lines in the record are lines of the buffer just written. */
  private restoreMarks(marks: CommandMark[]): void {
    const b = this.mirror.buffer.active;
    const cursor = b.baseY + b.cursorY;
    const at = (line: number | null) => (line === null ? null : (this.mirror.registerMarker(line - cursor) ?? null));
    for (const m of marks) {
      const prompt = at(m.line);
      if (!prompt) continue;
      this.marks.push({
        prompt,
        output: at(m.outputLine),
        end: at(m.endLine),
        command: m.command,
        exitCode: m.exitCode,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
      });
    }
  }

  private setCwd(path: string): void {
    if (!path.startsWith('/') || path === this.meta.cwd) return;
    this.meta.cwd = path;
    this.metaDirty = true;
    this.changed();
    this.refreshGit();
  }

  private changed(urgent = false): void {
    this.dirty = true;
    this.deps.onMeta(this, urgent);
  }
}
