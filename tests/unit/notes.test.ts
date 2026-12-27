import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTE_MAX, Notes } from '../../src/main/notes';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sbn-'));
  file = join(dir, 'notes.json');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('Notes', () => {
  it('starts empty without a file, and from an unreadable one', () => {
    expect(new Notes(file).all()).toEqual({});
    writeFileSync(file, '{not json');
    expect(new Notes(file).all()).toEqual({});
  });

  it('loads only well formed notes', () => {
    writeFileSync(file, JSON.stringify({ good: 'a', '../evil': 'b', num: 3, empty: '', long: 'x'.repeat(NOTE_MAX + 10) }));
    const all = new Notes(file).all();
    expect(Object.keys(all).sort()).toEqual(['good', 'long']);
    expect(all.long).toHaveLength(NOTE_MAX);
  });

  it('sets, ignores no-ops and bad input, and removes on empty text', () => {
    const n = new Notes(file);
    expect(n.set('t1', 'hello')).toBe(true);
    expect(n.set('t1', 'hello')).toBe(false);
    expect(n.set('bad id', 'x')).toBe(false);
    expect(n.set('t2', 42)).toBe(false);
    expect(n.all()).toEqual({ t1: 'hello' });
    expect(n.remove('t1')).toBe(true);
    expect(n.remove('t1')).toBe(false);
    expect(n.all()).toEqual({});
  });

  it('prunes terminals that no longer exist and says which', () => {
    const n = new Notes(file);
    n.set('a', '1');
    n.set('b', '2');
    n.set('c', '3');
    expect(n.prune(['b', 'zzz']).sort()).toEqual(['a', 'c']);
    expect(n.all()).toEqual({ b: '2' });
    expect(n.prune('nonsense')).toEqual([]);
  });

  it('writes after a short pause, privately and atomically, and only when something changed', () => {
    vi.useFakeTimers();
    const n = new Notes(file);
    n.flush();
    expect(existsSync(file)).toBe(false);
    n.set('t1', 'one');
    n.set('t1', 'two');
    expect(existsSync(file)).toBe(false);
    vi.advanceTimersByTime(400);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ t1: 'two' });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
    expect(new Notes(file).all()).toEqual({ t1: 'two' });
  });
});
