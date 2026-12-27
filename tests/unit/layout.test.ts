import { describe, expect, it } from 'vitest';
import { buildPreset, dropOn, makeTab, neighbor, panes, placeSession, presetOf, PRESET_SLOTS, PRESETS, prune, rects, remove, reorder, setRatio, split } from '../../src/renderer/src/state/layout';

describe('layout', () => {
  it('splits right then down and lays out four panes on a grid', () => {
    const tab = makeTab('s1');
    const r1 = split(tab.root, tab.focusedPaneId, 'row', 's2');
    const r2 = split(r1.root, tab.focusedPaneId, 'col', 's3');
    const r3 = split(r2.root, r1.pane.id, 'col', 's4');
    const all = panes(r3.root);
    expect(all.map((p) => p.sessionId)).toEqual(['s1', 's3', 's2', 's4']);
    const box = rects(r3.root);
    expect(box.get(tab.focusedPaneId)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(box.get(r3.pane.id)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('finds neighbours by geometry', () => {
    const tab = makeTab('left');
    const right = split(tab.root, tab.focusedPaneId, 'row', 'right');
    const below = split(right.root, tab.focusedPaneId, 'col', 'below');
    expect(neighbor(below.root, tab.focusedPaneId, 'right')).toBe(right.pane.id);
    expect(neighbor(below.root, tab.focusedPaneId, 'down')).toBe(below.pane.id);
    expect(neighbor(below.root, below.pane.id, 'up')).toBe(tab.focusedPaneId);
    expect(neighbor(below.root, right.pane.id, 'left')).toBe(tab.focusedPaneId);
    expect(neighbor(below.root, tab.focusedPaneId, 'left')).toBeNull();
  });

  it('removing a pane promotes its sibling and the last pane empties the tree', () => {
    const tab = makeTab('a');
    const s = split(tab.root, tab.focusedPaneId, 'row', 'b');
    const after = remove(s.root, tab.focusedPaneId)!;
    expect(after.kind).toBe('pane');
    expect(panes(after)[0]!.sessionId).toBe('b');
    expect(remove(after, s.pane.id)).toBeNull();
  });

  it('clamps split ratios', () => {
    const tab = makeTab('a');
    const s = split(tab.root, tab.focusedPaneId, 'row', 'b');
    const id = s.root.kind === 'split' ? s.root.id : '';
    const r = setRatio(s.root, id, 0.99);
    expect(r.kind === 'split' && r.ratio).toBe(0.9);
  });

  it('prune drops dead terminals, refocuses, and removes empty tabs', () => {
    const t1 = makeTab('dead');
    const t2 = makeTab('live');
    const s = split(t2.root, t2.focusedPaneId, 'row', 'dead2');
    const tabs = prune([t1, { ...t2, root: s.root, focusedPaneId: s.pane.id }], (id) => id === 'live');
    expect(tabs).toHaveLength(1);
    expect(panes(tabs[0]!.root).map((p) => p.sessionId)).toEqual(['live']);
    expect(tabs[0]!.focusedPaneId).toBe(t2.focusedPaneId);
  });
});

describe('layout presets', () => {
  it('builds every preset with its slots in reading order and recognises it again', () => {
    for (const kind of PRESETS) {
      const ids = ['a', 'b', 'c', 'd'].slice(0, PRESET_SLOTS[kind]);
      const root = buildPreset(kind, ids);
      expect(panes(root).map((p) => p.sessionId)).toEqual(ids);
      expect(presetOf(root)).toBe(kind);
    }
  });

  it('lays the grid of four out as quadrants', () => {
    const root = buildPreset('grid', ['tl', 'tr', 'bl', 'br']);
    const at = (id: string) => rects(root).get(panes(root).find((p) => p.sessionId === id)!.id);
    expect(at('tl')).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(at('br')).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('calls a hand-made arrangement custom', () => {
    const tab = makeTab('a');
    const s1 = split(tab.root, tab.focusedPaneId, 'row', 'b');
    const s2 = split(s1.root, s1.pane.id, 'row', 'c');
    expect(presetOf(s2.root)).toBeNull();
  });
});

describe('drag and drop', () => {
  const ids = (root: Parameters<typeof panes>[0]) => panes(root).map((p) => p.sessionId);

  it('dropping a background terminal on a pane centre puts it there', () => {
    const root = buildPreset('columns', ['a', 'b']);
    const right = panes(root)[1]!;
    expect(ids(placeSession(root, right.id, 'z'))).toEqual(['a', 'z']);
  });

  it('dropping an on-screen terminal on another pane swaps the two', () => {
    const root = buildPreset('grid', ['a', 'b', 'c', 'd']);
    const tl = panes(root)[0]!;
    expect(ids(placeSession(root, tl.id, 'd'))).toEqual(['d', 'b', 'c', 'a']);
  });

  it('dropping on an edge splits that pane on that side, moving an on-screen terminal rather than copying it', () => {
    const root = buildPreset('columns', ['a', 'b']);
    const left = panes(root)[0]!;
    const toLeft = dropOn(root, left.id, 'z', 'left')!;
    expect(ids(toLeft.root)).toEqual(['z', 'a', 'b']);
    const moved = dropOn(root, left.id, 'b', 'bottom')!;
    expect(ids(moved.root)).toEqual(['a', 'b']);
    expect(rects(moved.root).get(moved.paneId)).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
  });

  it('dropping a pane onto its own edge does nothing', () => {
    const root = buildPreset('single', ['a']);
    expect(dropOn(root, panes(root)[0]!.id, 'a', 'right')).toBeNull();
  });

  it('reorders a list before or after a target', () => {
    expect(reorder(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c']);
    expect(reorder(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd']);
    expect(reorder(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b']);
  });
});
