import type { ReactNode } from 'react';
import { dockPanels, dockShowing, toggleChanges, toggleNotes } from '../state/actions';
import { DOCK_MIN_WIDTH, dockMaxWidth } from '../lib/dock';
import { useStore, type DockTab } from '../state/store';
import { BrowserPanel } from './BrowserPanel';
import { ChangesPanel } from './ChangesPanel';
import { Icon, type IconName } from './Icon';
import { NotesPanel } from './NotesPanel';

const TABS: Record<DockTab, { icon: IconName; label: string; close: () => void }> = {
  changes: { icon: 'diff', label: 'Changes', close: () => toggleChanges(null) },
  browser: { icon: 'globe', label: 'Browser', close: () => useStore.getState().setBrowser({ open: false }) },
  notes: { icon: 'note', label: 'Notes', close: () => toggleNotes(null) },
};

/** The right side of the window: Changes, the browser and Notes, as tabs when more than one is open. All stay
 *  mounted, so switching tabs keeps pages loaded, the diff where it was and the cursor in the notes. */
export function Dock({ browserReady }: { browserReady: boolean }) {
  const changesId = useStore((s) => s.changesSessionId);
  const notesId = useStore((s) => s.notesSessionId);
  const open = useStore((s) => dockPanels(s).filter((t) => t !== 'browser' || browserReady).join(' ')).split(' ') as DockTab[];
  const showing = useStore(dockShowing);
  const setTab = (dockTab: DockTab) => useStore.getState().setUi({ dockTab });

  const pane = (tab: DockTab, body: ReactNode) => (
    <div key={tab} className={`dock-pane${showing === tab ? '' : ' dock-off'}`}>
      {body}
    </div>
  );

  return (
    <aside className="dock" aria-label="Side panel">
      <Resizer />
      {open.length > 1 ? (
        <div className="dock-tabs" role="tablist">
          {open.map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={showing === tab} className={showing === tab ? 'on' : ''} onClick={() => setTab(tab)}>
              <Icon name={TABS[tab].icon} /> {TABS[tab].label}
              <i role="button" aria-label={`Close ${TABS[tab].label}`} className="dock-x" onClick={(e) => (e.stopPropagation(), TABS[tab].close())}>
                <Icon name="close" size="0.95em" />
              </i>
            </button>
          ))}
        </div>
      ) : null}
      {changesId ? pane('changes', <ChangesPanel key={changesId} sessionId={changesId} />) : null}
      {open.includes('browser') ? pane('browser', <BrowserPanel />) : null}
      {notesId ? pane('notes', <NotesPanel key={notesId} sessionId={notesId} shown={showing === 'notes'} />) : null}
    </aside>
  );
}

function Resizer() {
  return (
    <div
      className="dock-resizer"
      data-tip="Drag to resize"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        // A page under the pointer would swallow the moves; the shield keeps them in this window while dragging.
        document.documentElement.dataset.resizing = 'on';
        const move = (ev: PointerEvent) =>
          useStore.getState().setPrefs({ dockWidth: Math.round(Math.min(dockMaxWidth(), Math.max(DOCK_MIN_WIDTH, window.innerWidth - ev.clientX))) });
        const up = () => {
          delete document.documentElement.dataset.resizing;
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    />
  );
}
