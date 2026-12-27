import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UUID_RE, type ClosedTerminal } from '../shared/protocol';
import type { Logger } from './log';
import type { SessionRecord } from './session';

export const MAX_CLOSED = 20;

function writeAtomic(file: string, body: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, body, { mode: 0o600 });
  renameSync(tmp, file);
}

const summarize = (r: SessionRecord, closedAt: number): ClosedTerminal => ({
  id: r.meta.id,
  name: r.meta.name,
  title: r.meta.title,
  color: r.meta.color,
  cwd: r.meta.cwd,
  git: r.meta.git ?? null,
  closedAt,
  lastClaudeSessionId: r.meta.claude?.sessionId ?? r.meta.lastClaudeSessionId ?? null,
});

// One record per terminal, written atomically (tmp + rename) so a crash never leaves a torn file. Closed terminals
// move to closed/, newest first in closed/index.json, so the list never has to open the (large) records.
export class Store {
  private readonly closedDir: string;

  constructor(
    private readonly dir: string,
    private readonly log: Logger,
  ) {
    this.closedDir = join(dir, 'closed');
    mkdirSync(this.closedDir, { recursive: true, mode: 0o700 });
  }

  save(record: SessionRecord): void {
    writeAtomic(join(this.dir, `${record.meta.id}.json`), JSON.stringify(record));
  }

  delete(id: string): void {
    if (!UUID_RE.test(id)) return;
    rmSync(join(this.dir, `${id}.json`), { force: true });
  }

  loadAll(): SessionRecord[] {
    const out: SessionRecord[] = [];
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return out;
    }
    for (const name of names) {
      if (!name.endsWith('.json') || !UUID_RE.test(name.slice(0, -5))) continue;
      const rec = this.read(join(this.dir, name), name.slice(0, -5));
      if (rec) out.push(rec);
    }
    return out.sort((a, b) => a.meta.createdAt - b.meta.createdAt);
  }

  /** Keeps a closed terminal's record for "Recently closed"; the oldest beyond MAX_CLOSED are dropped. */
  close(record: SessionRecord, closedAt = Date.now()): void {
    const id = record.meta.id;
    writeAtomic(join(this.closedDir, `${id}.json`), JSON.stringify(record));
    this.delete(id);
    const index = [summarize(record, closedAt), ...this.closed().filter((c) => c.id !== id)];
    for (const old of index.slice(MAX_CLOSED)) rmSync(join(this.closedDir, `${old.id}.json`), { force: true });
    this.writeIndex(index.slice(0, MAX_CLOSED));
  }

  closed(): ClosedTerminal[] {
    try {
      const v = JSON.parse(readFileSync(join(this.closedDir, 'index.json'), 'utf8')) as unknown;
      return Array.isArray(v) ? (v as ClosedTerminal[]).filter((c) => UUID_RE.test(c?.id ?? '')) : [];
    } catch {
      return [];
    }
  }

  /** Removes a closed record from the list and returns it, to be reopened. */
  takeClosed(id: string): SessionRecord | null {
    if (!UUID_RE.test(id)) return null;
    const file = join(this.closedDir, `${id}.json`);
    const rec = existsSync(file) ? this.read(file, id) : null;
    this.forget(id);
    return rec;
  }

  forget(id: string | null): void {
    const index = this.closed();
    const drop = id === null ? index : index.filter((c) => c.id === id);
    for (const c of drop) rmSync(join(this.closedDir, `${c.id}.json`), { force: true });
    this.writeIndex(id === null ? [] : index.filter((c) => c.id !== id));
  }

  private writeIndex(index: ClosedTerminal[]): void {
    writeAtomic(join(this.closedDir, 'index.json'), JSON.stringify(index));
  }

  private read(file: string, id: string): SessionRecord | null {
    try {
      const rec = JSON.parse(readFileSync(file, 'utf8')) as SessionRecord;
      if (rec?.v === 1 && rec.meta?.id === id && typeof rec.buffer === 'string') return rec;
    } catch (e) {
      this.log.warn(`skipping unreadable session record ${file}: ${String(e)}`);
    }
    return null;
  }
}
