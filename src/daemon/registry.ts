import { randomUUID } from 'node:crypto';
import type { ClosedTerminal, CreateOptions, DaemonMessage, SessionMeta } from '../shared/protocol';
import { Session, type Peer, type SessionDeps } from './session';
import type { Store } from './store';

// Claude Code animates its title; clients need far fewer updates than that.
const META_DEBOUNCE_MS = 100;
// A busy terminal's full scrollback is megabytes; output alone is saved at most this often (shutdown saves all).
const SAVE_GAP_MS = 15_000;
// Output that has stopped is saved on the next tick, so a crash still brings back the last thing on screen.
const QUIET_MS = 2_000;

export type BaseSessionDeps = Omit<SessionDeps, 'onMeta' | 'onExit'>;

export class Registry {
  private readonly sessions = new Map<string, Session>();
  private readonly metaTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly base: BaseSessionDeps,
    private readonly store: Store,
    private readonly broadcast: (msg: DaemonMessage) => void,
  ) {}

  get size(): number {
    return this.sessions.size;
  }

  list(): SessionMeta[] {
    return [...this.sessions.values()].map((s) => s.meta);
  }

  get(id: unknown): Session | undefined {
    return typeof id === 'string' ? this.sessions.get(id) : undefined;
  }

  create(opts: CreateOptions): Session {
    const s = new Session(this.deps(), { id: randomUUID(), opts });
    this.sessions.set(s.id, s);
    s.start();
    this.broadcast({ t: 'session', session: s.meta });
    return s;
  }

  restoreAll(): number {
    let n = 0;
    for (const record of this.store.loadAll()) {
      if (this.sessions.has(record.meta.id)) continue;
      try {
        const s = new Session(this.deps(), { record });
        this.sessions.set(s.id, s);
        s.start();
        n += 1;
      } catch (e) {
        this.base.log.error(`could not restore ${record.meta.id}`, e);
      }
    }
    return n;
  }

  detachPeer(peer: Peer): void {
    for (const s of this.sessions.values()) s.detach(peer);
  }

  checkStalls(): void {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      s.checkStalls(now);
      s.checkBusy(now);
    }
  }

  persist(force = false): void {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      const quiet = now - s.meta.lastOutputAt >= QUIET_MS;
      if (!force && !s.metaDirty && !(s.dirty && (quiet || now - s.lastSavedAt >= SAVE_GAP_MS))) continue;
      try {
        this.store.save(s.toRecord());
        s.dirty = false;
        s.metaDirty = false;
        s.lastSavedAt = now;
      } catch (e) {
        this.base.log.error(`could not persist ${s.id}`, e);
      }
    }
  }

  closed(): ClosedTerminal[] {
    return this.store.closed();
  }

  /** Brings a closed terminal back: its history on screen, a fresh shell in its last folder. */
  reopen(id: string): Session | null {
    const record = this.store.takeClosed(id);
    this.broadcast({ t: 'closed', closed: this.store.closed() });
    if (!record || this.sessions.has(record.meta.id)) return null;
    const s = new Session(this.deps(), { record, reopened: true });
    this.sessions.set(s.id, s);
    s.start();
    this.broadcast({ t: 'session', session: s.meta });
    return s;
  }

  forget(id: string | null): void {
    this.store.forget(id);
    this.broadcast({ t: 'closed', closed: this.store.closed() });
  }

  killAll(): void {
    for (const s of [...this.sessions.values()]) s.kill();
  }

  /** Drops every terminal but keeps its record, as a crash would. */
  disposeAll(): void {
    for (const t of this.metaTimers.values()) clearTimeout(t);
    this.metaTimers.clear();
    for (const s of this.sessions.values()) s.dispose();
    this.sessions.clear();
  }

  private deps(): SessionDeps {
    return { ...this.base, onMeta: (s, urgent) => this.metaChanged(s, urgent), onExit: (s) => this.exited(s) };
  }

  private metaChanged(s: Session, urgent: boolean): void {
    if (urgent) {
      const t = this.metaTimers.get(s.id);
      if (t) clearTimeout(t);
      this.metaTimers.delete(s.id);
      this.broadcast({ t: 'session', session: s.meta });
      return;
    }
    if (this.metaTimers.has(s.id)) return;
    this.metaTimers.set(
      s.id,
      setTimeout(() => {
        this.metaTimers.delete(s.id);
        if (this.sessions.get(s.id) === s) this.broadcast({ t: 'session', session: s.meta });
      }, META_DEBOUNCE_MS),
    );
  }

  private exited(s: Session): void {
    if (s.killRequested) {
      this.remove(s);
      return;
    }
    this.broadcast({ t: 'session', session: s.meta });
  }

  private remove(s: Session): void {
    if (this.sessions.get(s.id) !== s) return;
    this.sessions.delete(s.id);
    const t = this.metaTimers.get(s.id);
    if (t) clearTimeout(t);
    this.metaTimers.delete(s.id);
    try {
      this.store.close(s.toRecord());
    } catch (e) {
      this.base.log.error(`could not keep ${s.id} in recently closed`, e);
      this.store.delete(s.id);
    }
    s.dispose();
    this.broadcast({ t: 'removed', id: s.id });
    this.broadcast({ t: 'closed', closed: this.store.closed() });
  }
}
