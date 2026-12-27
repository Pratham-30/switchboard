import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const NOTE_MAX = 200_000;
const WRITE_DELAY_MS = 300;

/** Each terminal's notes, one file for every window: windows send edits here and hear each other's back, so no
 *  window's stale copy can overwrite another's. A terminal's notes go when it closes. */
export class Notes {
  private data: Record<string, string> = {};
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(private readonly file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [id, text] of Object.entries(raw)) if (ID_RE.test(id) && typeof text === 'string' && text) this.data[id] = text.slice(0, NOTE_MAX);
      }
    } catch {
      // No notes yet, or an unreadable file: start empty rather than refuse to open.
    }
  }

  all(): Record<string, string> {
    return { ...this.data };
  }

  /** Stores a terminal's notes; empty text removes them. False when the input is refused or changes nothing. */
  set(id: unknown, text: unknown): boolean {
    if (typeof id !== 'string' || !ID_RE.test(id) || typeof text !== 'string') return false;
    const next = text.slice(0, NOTE_MAX);
    if ((this.data[id] ?? '') === next) return false;
    if (next) this.data[id] = next;
    else delete this.data[id];
    this.schedule();
    return true;
  }

  remove(id: unknown): boolean {
    return this.set(id, '');
  }

  /** Drops the notes of every terminal not in the list; returns whose went. */
  prune(liveIds: unknown): string[] {
    if (!Array.isArray(liveIds)) return [];
    const live = new Set(liveIds.filter((x): x is string => typeof x === 'string'));
    const gone = Object.keys(this.data).filter((id) => !live.has(id));
    for (const id of gone) delete this.data[id];
    if (gone.length) this.schedule();
    return gone;
  }

  private schedule(): void {
    this.dirty = true;
    this.timer ??= setTimeout(() => this.flush(), WRITE_DELAY_MS);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty) return;
    this.dirty = false;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
