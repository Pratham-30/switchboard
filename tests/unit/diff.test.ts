import { describe, expect, it } from 'vitest';
import { parseNameStatus, parseNumstat } from '../../src/main/changes';
import { parseUnifiedDiff } from '../../src/shared/diff';
import { buildRows, wordDiff, type Row } from '../../src/renderer/src/lib/diff-view';

const DIFF = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,4 +1,5 @@ function main() {',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  '+const c = 4;',
  ' const d = 5;',
  ' return a;',
  '\\ No newline at end of file',
  '',
].join('\n');

describe('parseUnifiedDiff', () => {
  it('numbers old and new lines and drops the no-newline marker', () => {
    const d = parseUnifiedDiff(DIFF);
    expect(d.binary).toBe(false);
    expect(d.hunks).toHaveLength(1);
    expect(d.hunks[0]!.section).toBe('function main() {');
    expect(d.hunks[0]!.lines.map((l) => [l.kind, l.oldNo, l.newNo, l.text])).toEqual([
      ['ctx', 1, 1, 'const a = 1;'],
      ['del', 2, null, 'const b = 2;'],
      ['add', null, 2, 'const b = 3;'],
      ['add', null, 3, 'const c = 4;'],
      ['ctx', 3, 4, 'const d = 5;'],
      ['ctx', 4, 5, 'return a;'],
    ]);
  });

  it('spots binary files and a change that is only a mode', () => {
    expect(parseUnifiedDiff('diff --git a/x.png b/x.png\nindex 1..2 100644\nBinary files a/x.png and b/x.png differ\n').binary).toBe(true);
    const mode = parseUnifiedDiff('diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n');
    expect(mode.hunks).toEqual([]);
    expect(mode.notes).toEqual(['old mode 100644', 'new mode 100755']);
  });

  it('reads several hunks and a new file', () => {
    const d = parseUnifiedDiff('--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n@@ -10,2 +12,2 @@ tail\n x\n-y\n+z\n');
    expect(d.hunks.map((h) => [h.oldStart, h.newStart, h.lines.length])).toEqual([
      [0, 1, 2],
      [10, 12, 3],
    ]);
    expect(d.hunks[1]!.lines[2]).toEqual({ kind: 'add', oldNo: null, newNo: 13, text: 'z' });
  });
});

describe('git list parsing', () => {
  it('reads name-status with renames and numstat with binary files', () => {
    const files = parseNameStatus('M\0src/a.ts\0R087\0old/b.ts\0new/b.ts\0D\0gone.md\0A\0logo.png\0');
    expect(files.map((f) => [f.kind, f.oldPath, f.path])).toEqual([
      ['modified', null, 'src/a.ts'],
      ['renamed', 'old/b.ts', 'new/b.ts'],
      ['deleted', null, 'gone.md'],
      ['added', null, 'logo.png'],
    ]);
    const counts = parseNumstat(['3\t1\tsrc/a.ts', '2\t2\t', 'old/b.ts', 'new/b.ts', '-\t-\tlogo.png', ''].join('\0'));
    expect(counts.get('src/a.ts')).toEqual({ added: 3, removed: 1 });
    expect(counts.get('new/b.ts')).toEqual({ added: 2, removed: 2 });
    expect(counts.get('logo.png')).toEqual({ added: null, removed: null });
  });
});

describe('wordDiff', () => {
  it('marks only the words that changed', () => {
    const w = wordDiff('const total = price * qty;', 'const total = price * quantity + tax;')!;
    expect(w.a.filter((s) => s.changed).map((s) => s.text)).toEqual(['qty']);
    expect(w.b.filter((s) => s.changed).map((s) => s.text)).toEqual(['quantity + tax']);
    expect(w.a.map((s) => s.text).join('')).toBe('const total = price * qty;');
    expect(w.b.map((s) => s.text).join('')).toBe('const total = price * quantity + tax;');
  });

  it('gives up on lines that share almost nothing, and on identical ones', () => {
    expect(wordDiff('import React from "react";', '}')).toBeNull();
    expect(wordDiff('same', 'same')).toBeNull();
  });
});

describe('buildRows', () => {
  const ctx = (n: number) => ({ kind: 'ctx' as const, oldNo: n, newNo: n, text: `line ${n}` });
  const hunk = {
    oldStart: 1,
    newStart: 1,
    section: '',
    lines: [
      ...Array.from({ length: 20 }, (_, i) => ctx(i + 1)),
      { kind: 'del' as const, oldNo: 21, newNo: null, text: 'let x = 1;' },
      { kind: 'add' as const, oldNo: null, newNo: 21, text: 'let x = 2;' },
      ...Array.from({ length: 20 }, (_, i) => ({ kind: 'ctx' as const, oldNo: 22 + i, newNo: 22 + i, text: `line ${22 + i}` })),
    ],
  };
  const kinds = (rows: Row[]) => rows.map((r) => (r.t === 'fold' ? `fold${r.count}` : r.t === 'line' ? r.cell.line.kind : r.t));

  it('folds unchanged runs to three lines around each change, and unfolds on request', () => {
    const rows = buildRows([hunk], 'unified', new Set(), false);
    expect(kinds(rows)).toEqual(['fold17', 'ctx', 'ctx', 'ctx', 'del', 'add', 'ctx', 'ctx', 'ctx', 'fold17']);
    const first = rows[0]!;
    expect(first.t).toBe('fold');
    const open = buildRows([hunk], 'unified', new Set([first.t === 'fold' ? first.id : '']), false);
    expect(open.filter((r) => r.t === 'line')).toHaveLength(20 + 2 + 3);
  });

  it('puts deleted and added lines side by side with their changed words', () => {
    const rows = buildRows([hunk], 'split', new Set(), false);
    const pair = rows.find((r) => r.t === 'pair' && r.left?.line.kind === 'del');
    expect(pair && pair.t === 'pair' && pair.right?.line.text).toBe('let x = 2;');
    expect(pair && pair.t === 'pair' && pair.left?.segs?.find((s) => s.changed)?.text).toBe('1');
    expect(pair && pair.t === 'pair' && pair.right?.segs?.find((s) => s.changed)?.text).toBe('2');
  });

  it('leaves a gap on the side that has no line', () => {
    const lone = { oldStart: 1, newStart: 1, section: '', lines: [ctx(1), { kind: 'add' as const, oldNo: null, newNo: 2, text: 'new' }, ctx(3)] };
    const rows = buildRows([lone], 'split', new Set(), false);
    const added = rows.find((r) => r.t === 'pair' && r.right?.line.kind === 'add');
    expect(added && added.t === 'pair' && added.left).toBeNull();
  });
});
