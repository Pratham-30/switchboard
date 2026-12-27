import { useRef } from 'react';
import { findPane, panes, type LayoutNode, type SplitNode, type Tab } from '../state/layout';
import { useStore } from '../state/store';
import { PaneView } from './PaneView';

export function TabView({ tab }: { tab: Tab }) {
  const zoomed = tab.zoomedPaneId ? findPane(tab.root, tab.zoomedPaneId) : null;
  const broadcasting = useStore((s) => s.broadcastTabIds.includes(tab.id));
  return (
    <div className={`tabview${broadcasting ? ' broadcasting' : ''}`}>
      {broadcasting ? (
        <div className="broadcast-banner">
          BROADCAST · every keystroke goes to all {panes(tab.root).length} panes in this tab · ⌥⌘I to stop
        </div>
      ) : null}
      {zoomed ? <PaneView key={zoomed.id} tabId={tab.id} pane={zoomed} /> : <NodeView tabId={tab.id} node={tab.root} />}
    </div>
  );
}

function NodeView({ tabId, node }: { tabId: string; node: LayoutNode }) {
  if (node.kind === 'pane') return <PaneView key={node.id} tabId={tabId} pane={node} />;
  return (
    <div className={`split ${node.dir}`}>
      <div className="split-cell" style={{ flex: `${node.ratio} 1 0` }}>
        <NodeView tabId={tabId} node={node.a} />
      </div>
      <Divider tabId={tabId} split={node} />
      <div className="split-cell" style={{ flex: `${1 - node.ratio} 1 0` }}>
        <NodeView tabId={tabId} node={node.b} />
      </div>
    </div>
  );
}

function Divider({ tabId, split }: { tabId: string; split: SplitNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className={`divider ${split.dir}`}
      onPointerDown={(e) => {
        const parent = ref.current?.parentElement;
        if (!parent) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const box = parent.getBoundingClientRect();
        const move = (ev: PointerEvent) => {
          const ratio = split.dir === 'row' ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
          useStore.getState().resizeSplit(tabId, split.id, ratio);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    />
  );
}
