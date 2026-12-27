export interface PaneNode {
  kind: 'pane';
  id: string;
  sessionId: string;
}

export interface SplitNode {
  kind: 'split';
  id: string;
  /** row: a | b side by side; col: a above b. */
  dir: 'row' | 'col';
  ratio: number;
  a: LayoutNode;
  b: LayoutNode;
}

export type LayoutNode = PaneNode | SplitNode;

export interface Tab {
  id: string;
  root: LayoutNode;
  focusedPaneId: string;
  zoomedPaneId: string | null;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Direction = 'left' | 'right' | 'up' | 'down';

let seq = 0;
export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export const makePane = (sessionId: string): PaneNode => ({ kind: 'pane', id: newId('pane'), sessionId });

export function makeTab(sessionId: string): Tab {
  const p = makePane(sessionId);
  return { id: newId('tab'), root: p, focusedPaneId: p.id, zoomedPaneId: null };
}

export function panes(node: LayoutNode): PaneNode[] {
  return node.kind === 'pane' ? [node] : [...panes(node.a), ...panes(node.b)];
}

export function findPane(node: LayoutNode, paneId: string): PaneNode | null {
  return panes(node).find((p) => p.id === paneId) ?? null;
}

export function paneOfSession(node: LayoutNode, sessionId: string): PaneNode | null {
  return panes(node).find((p) => p.sessionId === sessionId) ?? null;
}

/** Splits `paneId`, putting a new pane for `sessionId` after it (right or below), or before it (left or above). */
export function split(
  root: LayoutNode,
  paneId: string,
  dir: 'row' | 'col',
  sessionId: string,
  before = false,
): { root: LayoutNode; pane: PaneNode } {
  const fresh = makePane(sessionId);
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.kind === 'pane') {
      if (n.id !== paneId) return n;
      return { kind: 'split', id: newId('split'), dir, ratio: 0.5, a: before ? fresh : n, b: before ? n : fresh };
    }
    return { ...n, a: walk(n.a), b: walk(n.b) };
  };
  return { root: walk(root), pane: fresh };
}

/** Removes a pane; its sibling takes the parent's place. Null when the last pane goes. */
export function remove(root: LayoutNode, paneId: string): LayoutNode | null {
  if (root.kind === 'pane') return root.id === paneId ? null : root;
  const a = remove(root.a, paneId);
  const b = remove(root.b, paneId);
  if (!a) return b;
  if (!b) return a;
  return a === root.a && b === root.b ? root : { ...root, a, b };
}

export function setSession(root: LayoutNode, paneId: string, sessionId: string): LayoutNode {
  if (root.kind === 'pane') return root.id === paneId ? { ...root, sessionId } : root;
  return { ...root, a: setSession(root.a, paneId, sessionId), b: setSession(root.b, paneId, sessionId) };
}

export function setRatio(root: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (root.kind === 'pane') return root;
  const r = Math.min(0.9, Math.max(0.1, ratio));
  if (root.id === splitId) return { ...root, ratio: r };
  return { ...root, a: setRatio(root.a, splitId, r), b: setRatio(root.b, splitId, r) };
}

/** Pane rectangles in the unit square. */
export function rects(node: LayoutNode, box: Rect = { x: 0, y: 0, w: 1, h: 1 }, out = new Map<string, Rect>()): Map<string, Rect> {
  if (node.kind === 'pane') {
    out.set(node.id, box);
    return out;
  }
  if (node.dir === 'row') {
    const wa = box.w * node.ratio;
    rects(node.a, { x: box.x, y: box.y, w: wa, h: box.h }, out);
    rects(node.b, { x: box.x + wa, y: box.y, w: box.w - wa, h: box.h }, out);
  } else {
    const ha = box.h * node.ratio;
    rects(node.a, { x: box.x, y: box.y, w: box.w, h: ha }, out);
    rects(node.b, { x: box.x, y: box.y + ha, w: box.w, h: box.h - ha }, out);
  }
  return out;
}

/** The pane next to `paneId` in a direction: the adjacent one with the most overlap along the shared edge. */
export function neighbor(root: LayoutNode, paneId: string, dir: Direction): string | null {
  const all = rects(root);
  const from = all.get(paneId);
  if (!from) return null;
  const eps = 1e-6;
  let best: { id: string; overlap: number } | null = null;
  for (const [id, r] of all) {
    if (id === paneId) continue;
    let touching = false;
    let overlap = 0;
    if (dir === 'left' || dir === 'right') {
      touching = dir === 'left' ? Math.abs(r.x + r.w - from.x) < eps : Math.abs(from.x + from.w - r.x) < eps;
      overlap = Math.min(r.y + r.h, from.y + from.h) - Math.max(r.y, from.y);
    } else {
      touching = dir === 'up' ? Math.abs(r.y + r.h - from.y) < eps : Math.abs(from.y + from.h - r.y) < eps;
      overlap = Math.min(r.x + r.w, from.x + from.w) - Math.max(r.x, from.x);
    }
    if (touching && overlap > eps && (!best || overlap > best.overlap)) best = { id, overlap };
  }
  return best?.id ?? null;
}

/** Drops panes whose terminal no longer exists; tabs left empty disappear. */
export function prune(tabs: Tab[], alive: (sessionId: string) => boolean): Tab[] {
  const out: Tab[] = [];
  for (const t of tabs) {
    let root: LayoutNode | null = t.root;
    for (const p of panes(t.root)) if (!alive(p.sessionId) && root) root = remove(root, p.id);
    if (!root) continue;
    const ids = new Set(panes(root).map((p) => p.id));
    out.push({
      ...t,
      root,
      focusedPaneId: ids.has(t.focusedPaneId) ? t.focusedPaneId : panes(root)[0]!.id,
      zoomedPaneId: t.zoomedPaneId && ids.has(t.zoomedPaneId) ? t.zoomedPaneId : null,
    });
  }
  return out;
}

export type PresetKind = 'single' | 'columns' | 'rows' | 'mainSide' | 'grid';
export const PRESETS: PresetKind[] = ['single', 'columns', 'rows', 'mainSide', 'grid'];
export const PRESET_SLOTS: Record<PresetKind, number> = { single: 1, columns: 2, rows: 2, mainSide: 3, grid: 4 };
export const PRESET_LABEL: Record<PresetKind, string> = {
  single: 'One terminal',
  columns: 'Side by side',
  rows: 'One above the other',
  mainSide: 'One big, two stacked',
  grid: 'Grid of four',
};

const splitOf = (dir: 'row' | 'col', a: LayoutNode, b: LayoutNode, ratio = 0.5): SplitNode => ({
  kind: 'split',
  id: newId('split'),
  dir,
  ratio,
  a,
  b,
});

/** A preset arrangement of `ids` (as many as the preset has slots). */
export function buildPreset(kind: PresetKind, ids: string[]): LayoutNode {
  const p = ids.map(makePane);
  switch (kind) {
    case 'single':
      return p[0]!;
    case 'columns':
      return splitOf('row', p[0]!, p[1]!);
    case 'rows':
      return splitOf('col', p[0]!, p[1]!);
    case 'mainSide':
      return splitOf('row', p[0]!, splitOf('col', p[1]!, p[2]!), 0.6);
    case 'grid':
      return splitOf('col', splitOf('row', p[0]!, p[1]!), splitOf('row', p[2]!, p[3]!));
  }
}

/** Which preset a tree is, if any; hand-made splits are null. */
export function presetOf(node: LayoutNode): PresetKind | null {
  const isPane = (n: LayoutNode) => n.kind === 'pane';
  if (node.kind === 'pane') return 'single';
  if (isPane(node.a) && isPane(node.b)) return node.dir === 'row' ? 'columns' : 'rows';
  const twoPanes = (n: LayoutNode, dir: 'row' | 'col') => n.kind === 'split' && n.dir === dir && isPane(n.a) && isPane(n.b);
  if (node.dir === 'row' && isPane(node.a) && twoPanes(node.b, 'col')) return 'mainSide';
  if (node.dir === 'col' && twoPanes(node.a, 'row') && twoPanes(node.b, 'row')) return 'grid';
  return null;
}

export type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

/** Puts `sessionId` into `paneId`; if it is already on screen elsewhere, the two swap places. */
export function placeSession(root: LayoutNode, paneId: string, sessionId: string): LayoutNode {
  const target = findPane(root, paneId);
  if (!target || target.sessionId === sessionId) return root;
  const from = paneOfSession(root, sessionId);
  const walk = (n: LayoutNode): LayoutNode => {
    if (n.kind === 'pane') {
      if (n.id === paneId) return { ...n, sessionId };
      if (from && n.id === from.id) return { ...n, sessionId: target.sessionId };
      return n;
    }
    return { ...n, a: walk(n.a), b: walk(n.b) };
  };
  return walk(root);
}

/** Drops a terminal on a pane: the centre places it there, an edge splits that pane. Returns the pane it lands in. */
export function dropOn(root: LayoutNode, paneId: string, sessionId: string, zone: DropZone): { root: LayoutNode; paneId: string } | null {
  const target = findPane(root, paneId);
  if (!target) return null;
  if (zone === 'center') {
    const next = placeSession(root, paneId, sessionId);
    return { root: next, paneId };
  }
  if (target.sessionId === sessionId) return null;
  // A terminal is on screen once: leave its old place first (the target pane keeps its id when siblings collapse).
  const from = paneOfSession(root, sessionId);
  const base = from ? remove(root, from.id) : root;
  if (!base || !findPane(base, paneId)) return null;
  const dir = zone === 'left' || zone === 'right' ? 'row' : 'col';
  const r = split(base, paneId, dir, sessionId, zone === 'left' || zone === 'top');
  return { root: r.root, paneId: r.pane.id };
}

/** Moves `dragId` just before or after `targetId` in an ordering. */
export function reorder(order: string[], dragId: string, targetId: string, after: boolean): string[] {
  if (dragId === targetId) return order;
  const rest = order.filter((id) => id !== dragId);
  const at = rest.indexOf(targetId);
  if (at < 0) return order;
  rest.splice(after ? at + 1 : at, 0, dragId);
  return rest;
}
