import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger } from '../../src/daemon/log';
import type { SessionRecord } from '../../src/daemon/session';
import { MAX_CLOSED, Store } from '../../src/daemon/store';
import type { SessionMeta } from '../../src/shared/protocol';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function record(n: number): SessionRecord {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return { v: 1, meta: { id, name: `t${n}`, title: '', color: null, cwd: '/tmp', createdAt: n } as unknown as SessionMeta, buffer: `screen ${n}`, savedAt: n };
}

describe('recently closed store', () => {
  it('keeps the newest twenty, newest first, and deletes the records it drops', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sbs-'));
    dirs.push(dir);
    const store = new Store(dir, silentLogger);
    for (let n = 1; n <= MAX_CLOSED + 2; n += 1) store.close(record(n), n);
    const list = store.closed();
    expect(list).toHaveLength(MAX_CLOSED);
    expect(list[0]!.name).toBe(`t${MAX_CLOSED + 2}`);
    expect(list.at(-1)!.name).toBe('t3');
    expect(readdirSync(join(dir, 'closed')).filter((f) => f !== 'index.json')).toHaveLength(MAX_CLOSED);
  });

  it('hands a record back once, and forgets one or all', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sbs-'));
    dirs.push(dir);
    const store = new Store(dir, silentLogger);
    for (const n of [1, 2, 3]) store.close(record(n), n);
    expect(store.takeClosed(record(2).meta.id)?.buffer).toBe('screen 2');
    expect(store.takeClosed(record(2).meta.id)).toBeNull();
    store.forget(record(1).meta.id);
    expect(store.closed().map((c) => c.name)).toEqual(['t3']);
    store.forget(null);
    expect(store.closed()).toEqual([]);
  });
});
