import { readFileSync, renameSync, writeFileSync } from 'node:fs';

// Settings any window may change; the layout belongs to the primary window only.
const SHARED_KEYS = ['prefs', 'services', 'order', 'groups', 'composerHistory'];
const WRITE_DELAY_MS = 250;

type Persisted = { state: Record<string, unknown>; version?: number };

function parse(json: string | null): Persisted | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Persisted;
    return v && typeof v === 'object' && v.state && typeof v.state === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** The UI's saved state (layout, settings, drafts) in one plain JSON file, written atomically. */
export class UiState {
  private pending: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {}

  load(): string | null {
    if (this.pending !== null) return this.pending;
    try {
      return readFileSync(this.file, 'utf8');
    } catch {
      return null;
    }
  }

  save(json: string, primary: boolean): void {
    let next = json;
    if (!primary) {
      const current = parse(this.load());
      const incoming = parse(json);
      if (!incoming) return;
      if (current) {
        for (const k of SHARED_KEYS) if (k in incoming.state) current.state[k] = incoming.state[k];
        next = JSON.stringify(current);
      } else {
        next = JSON.stringify({ ...incoming, state: { ...incoming.state, tabs: [] } });
      }
    }
    this.pending = next;
    this.timer ??= setTimeout(() => this.flush(), WRITE_DELAY_MS);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending === null) return;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, this.pending, { mode: 0o600 });
    renameSync(tmp, this.file);
    this.pending = null;
  }
}
