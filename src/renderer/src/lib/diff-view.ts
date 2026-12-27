import type { DiffLine, Hunk } from '../../../shared/diff';

export interface Seg {
  text: string;
  changed: boolean;
}

export interface Cell {
  line: DiffLine;
  /** Changed words, when the line pairs with a similar line on the other side. */
  segs: Seg[] | null;
}

export type Row =
  | { t: 'hunk'; key: string; text: string }
  | { t: 'fold'; key: string; id: string; count: number }
  | { t: 'line'; key: string; cell: Cell }
  | { t: 'pair'; key: string; left: Cell | null; right: Cell | null };

/** Unchanged lines kept around each change before the rest folds away. */
export const CONTEXT = 3;
const TOKEN_RE = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const MAX_CELLS = 250_000;

/** The words that differ between two versions of a line; null when the lines share too little to be worth it. */
export function wordDiff(a: string, b: string): { a: Seg[]; b: Seg[] } | null {
  if (a === b) return null;
  const ta = a.match(TOKEN_RE) ?? [];
  const tb = b.match(TOKEN_RE) ?? [];
  let pre = 0;
  while (pre < ta.length && pre < tb.length && ta[pre] === tb[pre]) pre += 1;
  let suf = 0;
  while (suf < ta.length - pre && suf < tb.length - pre && ta[ta.length - 1 - suf] === tb[tb.length - 1 - suf]) suf += 1;
  const ma = ta.slice(pre, ta.length - suf);
  const mb = tb.slice(pre, tb.length - suf);
  const n = ma.length;
  const m = mb.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) return null;

  // Longest common subsequence of the middle tokens.
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * w + j] = ma[i] === mb[j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
    }
  }
  const keepA = new Array<boolean>(n).fill(false);
  const keepB = new Array<boolean>(m).fill(false);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (ma[i] === mb[j]) {
      keepA[i++] = true;
      keepB[j++] = true;
    } else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) i += 1;
    else j += 1;
  }

  const common = [...ta.slice(0, pre), ...ma.filter((_, i) => keepA[i]), ...ta.slice(ta.length - suf)].join('').trim().length;
  if (common < 0.3 * Math.max(a.trim().length, b.trim().length)) return null;

  const segs = (tokens: string[], keep: boolean[]): Seg[] => {
    const out: Seg[] = [];
    const push = (text: string, changed: boolean) => {
      const last = out.at(-1);
      if (last && last.changed === changed) last.text += text;
      else if (text) out.push({ text, changed });
    };
    push(tokens.slice(0, pre).join(''), false);
    tokens.slice(pre, tokens.length - suf).forEach((t, i) => push(t, !keep[i]));
    push(tokens.slice(tokens.length - suf).join(''), false);
    return out;
  };
  return { a: segs(ta, keepA), b: segs(tb, keepB) };
}

type Item = { t: 'ctx'; lines: DiffLine[]; start: number } | { t: 'change'; dels: DiffLine[]; adds: DiffLine[]; start: number };

function itemsOf(h: Hunk): Item[] {
  const items: Item[] = [];
  h.lines.forEach((line, i) => {
    const last = items.at(-1);
    if (line.kind === 'ctx') {
      if (last?.t === 'ctx') last.lines.push(line);
      else items.push({ t: 'ctx', lines: [line], start: i });
    } else {
      const block = last?.t === 'change' && (line.kind === 'add' || last.adds.length === 0) ? last : null;
      const into = block ?? { t: 'change' as const, dels: [], adds: [], start: i };
      if (!block) items.push(into);
      (line.kind === 'del' ? into.dels : into.adds).push(line);
    }
  });
  return items;
}

/**
 * Rows to draw for a file: unchanged runs folded down to CONTEXT lines around each change (unless expanded),
 * changed words marked on paired lines, and in split view deleted and added lines side by side.
 */
export function buildRows(hunks: Hunk[], view: 'unified' | 'split', expanded: ReadonlySet<string>, showHunkHeaders: boolean): Row[] {
  const rows: Row[] = [];
  const ctxRow = (line: DiffLine, key: string): Row =>
    view === 'split' ? { t: 'pair', key, left: { line, segs: null }, right: { line, segs: null } } : { t: 'line', key, cell: { line, segs: null } };

  hunks.forEach((h, hi) => {
    if (showHunkHeaders) rows.push({ t: 'hunk', key: `h${hi}`, text: `@@ -${h.oldStart} +${h.newStart} @@ ${h.section}`.trimEnd() });
    const items = itemsOf(h);
    items.forEach((item, ii) => {
      if (item.t === 'ctx') {
        const id = `${hi}:${item.start}`;
        const head = ii === 0 ? 0 : CONTEXT;
        const tail = ii === items.length - 1 ? 0 : CONTEXT;
        const hidden = item.lines.length - head - tail;
        if (hidden <= 1 || expanded.has(id)) {
          item.lines.forEach((l, k) => rows.push(ctxRow(l, `${hi}:${item.start + k}`)));
          return;
        }
        item.lines.slice(0, head).forEach((l, k) => rows.push(ctxRow(l, `${hi}:${item.start + k}`)));
        rows.push({ t: 'fold', key: `f${id}`, id, count: hidden });
        item.lines.slice(item.lines.length - tail).forEach((l, k) => rows.push(ctxRow(l, `${hi}:${item.start + item.lines.length - tail + k}`)));
        return;
      }
      const pairs = Math.min(item.dels.length, item.adds.length);
      const words = Array.from({ length: pairs }, (_, k) => wordDiff(item.dels[k]!.text, item.adds[k]!.text));
      const del = (k: number): Cell => ({ line: item.dels[k]!, segs: words[k]?.a ?? null });
      const add = (k: number): Cell => ({ line: item.adds[k]!, segs: words[k]?.b ?? null });
      if (view === 'split') {
        for (let k = 0; k < Math.max(item.dels.length, item.adds.length); k += 1) {
          rows.push({ t: 'pair', key: `${hi}:${item.start}:${k}`, left: k < item.dels.length ? del(k) : null, right: k < item.adds.length ? add(k) : null });
        }
      } else {
        item.dels.forEach((_, k) => rows.push({ t: 'line', key: `${hi}:${item.start}:d${k}`, cell: del(k) }));
        item.adds.forEach((_, k) => rows.push({ t: 'line', key: `${hi}:${item.start}:a${k}`, cell: add(k) }));
      }
    });
  });
  return rows;
}
