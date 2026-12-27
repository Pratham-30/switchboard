import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { UUID_RE } from '../../../shared/protocol';
import { daemon } from '../lib/daemon';
import { colorOf, displayName, shortCwd, statusOf, statusText } from '../lib/display';
import { pool } from '../lib/terminals';
import { createTerminal, detachFocused, dockShowing, recolor, rename, toggleChanges, toggleNotes } from '../state/actions';
import { paneOfSession, type DropZone, type PaneNode } from '../state/layout';
import { groupOf, useStore } from '../state/store';
import { SESSION_HEX } from '../theme/themes';
import { Composer } from './Composer';
import { ToolButton } from './Icon';
import { Popover } from './Overlay';
import { PixelStatus } from './PixelStatus';
import { Swatches } from './Swatches';

export function PaneView({ tabId, pane }: { tabId: string; pane: PaneNode }) {
  const session = useStore((s) => s.sessions[pane.sessionId]);
  const focused = useStore((s) => s.activeTabId === tabId && s.tabs.find((t) => t.id === tabId)?.focusedPaneId === pane.id);
  const multi = useStore((s) => (s.tabs.find((t) => t.id === tabId)?.root.kind ?? 'pane') === 'split');
  const renaming = useStore((s) => s.renamingSessionId === pane.sessionId);
  const changesOpen = useStore((s) => s.changesSessionId === pane.sessionId);
  const changesHidden = useStore((s) => dockShowing(s) !== 'changes');
  const notesOpen = useStore((s) => s.notesSessionId === pane.sessionId);
  const notesHidden = useStore((s) => dockShowing(s) !== 'notes');
  const hasNotes = useStore((s) => !!s.notes[pane.sessionId]?.trim());
  const paletteOpen = useStore((s) => s.paletteOpen);
  const composing = useStore((s) => s.composerSessionId === pane.sessionId);
  const slot = useRef<HTMLDivElement>(null);
  const [colorAt, setColorAt] = useState<HTMLElement | null>(null);
  const finished = useStore((s) => s.finished[pane.sessionId]);
  const groups = useStore((s) => s.groups);
  const group = groupOf(session, groups);
  const dragOther = useStore((s) => s.drag !== null && s.drag.sessionId !== pane.sessionId);
  const focusHere = () => useStore.getState().focusPane(tabId, pane.id);

  useLayoutEffect(() => {
    const el = slot.current!;
    const meta = useStore.getState().sessions[pane.sessionId];
    pool.mount(pane.sessionId, el, { size: meta ? { cols: meta.cols, rows: meta.rows } : undefined });
    const ro = new ResizeObserver(() => {
      const e = pool.get(pane.sessionId);
      if (e) pool.refit(e);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      pool.unmount(pane.sessionId, el);
    };
  }, [pane.sessionId]);

  useEffect(() => {
    if (focused && !renaming && !paletteOpen && !composing) pool.focus(pane.sessionId);
  }, [focused, renaming, paletteOpen, composing, pane.sessionId]);

  const claudeState = session?.claude?.state;
  useEffect(() => {
    if (focused && claudeState === 'done') daemon.send({ t: 'seen', id: pane.sessionId });
  }, [focused, claudeState, pane.sessionId]);
  useEffect(() => {
    if (focused && finished) useStore.getState().clearFinished(pane.sessionId);
  }, [focused, finished, pane.sessionId]);

  const color = colorOf(session, groups);
  const kind = statusOf(session, finished);
  const text = statusText(kind, session, finished);
  const style = (color ? { '--pane-color': color } : {}) as CSSProperties;

  return (
    <section
      className={`pane${focused ? ' focused' : ''}${multi ? ' multi' : ''}${color ? ' colored' : ''}`}
      style={style}
      onMouseDown={() => useStore.getState().focusPane(tabId, pane.id)}
    >
      <header
        className="pane-head"
        draggable={!renaming}
        onDoubleClick={() => useStore.getState().setUi({ renamingSessionId: pane.sessionId })}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', displayName(session));
          e.dataTransfer.effectAllowed = 'move';
          useStore.getState().setDrag({ sessionId: pane.sessionId, from: 'pane' });
        }}
        onDragEnd={() => useStore.getState().setDrag(null)}
      >
        <button
          type="button"
          className="pane-swatch"
          data-tip="Colour"
          aria-label="Colour"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const el = e.currentTarget;
            setColorAt((at) => (at ? null : el));
          }}
        />
        {group ? (
          <span className="pane-group" style={{ '--group-color': SESSION_HEX[group.color] } as CSSProperties} data-tip={`Group: ${group.name}`}>
            {group.name}
          </span>
        ) : null}
        {renaming ? (
          <RenameInput
            initial={session?.name ?? displayName(session)}
            onDone={(value) => {
              useStore.getState().setUi({ renamingSessionId: null });
              if (value !== undefined) rename(pane.sessionId, value);
            }}
          />
        ) : (
          <span className="pane-name" data-tip="Drag to move this terminal · double-click to rename">
            {displayName(session)}
          </span>
        )}
        <span className="pane-cwd">
          {session?.git ? <span className="pane-branch">{session.git.branch ?? session.git.repo}</span> : null}
          {session ? shortCwd(session.cwd) : ''}
        </span>
        {session?.restoredFrom && session.lastClaudeSessionId && !session.claude && UUID_RE.test(session.lastClaudeSessionId) ? (
          <button
            type="button"
            className="pane-resume"
            data-tip={`Run claude --resume ${session.lastClaudeSessionId} here`}
            onClick={() =>
              daemon.send({ t: 'run', id: pane.sessionId, command: `claude --resume ${session.lastClaudeSessionId}`, interrupt: false })
            }
          >
            resume claude
          </button>
        ) : null}
        <span className="pane-tools">
          <ToolButton
            icon="diff"
            tip={changesOpen ? (changesHidden ? 'Show Changes (under another tab)' : 'Close Changes') : 'Changes: the git diff of this folder, in a panel on the right'}
            keys="⌥⌘C"
            on={changesOpen && !changesHidden}
            onClick={() => toggleChanges(pane.sessionId)}
          />
          <ToolButton
            icon="note"
            tip={notesOpen ? (notesHidden ? 'Show Notes' : 'Close Notes') : hasNotes ? 'Notes: open this terminal’s notes' : 'Notes for this terminal, deleted when it closes'}
            keys="⌥⌘N"
            on={notesOpen && !notesHidden}
            badge={hasNotes && !(notesOpen && !notesHidden)}
            onClick={() => toggleNotes(pane.sessionId)}
          />
          <ToolButton icon="pencil" tip="Rename" keys="⇧⌘R" onClick={() => useStore.getState().setUi({ renamingSessionId: pane.sessionId })} />
          <ToolButton
            icon="zoom"
            tip="Zoom: fill the screen with this terminal (again to go back)"
            keys="⇧⌘↩"
            onClick={() => {
              focusHere();
              useStore.getState().toggleZoom();
            }}
          />
          <ToolButton
            icon="splitRight"
            tip="Split right"
            keys="⌘D"
            onClick={() => {
              focusHere();
              void createTerminal('row');
            }}
          />
          <ToolButton
            icon="splitDown"
            tip="Split down"
            keys="⇧⌘D"
            onClick={() => {
              focusHere();
              void createTerminal('col');
            }}
          />
          <ToolButton
            icon="detach"
            tip="Take off screen (keeps running in the list)"
            keys="⇧⌘W"
            onClick={() => {
              focusHere();
              detachFocused();
            }}
          />
          <ToolButton icon="close" tip="End this terminal" keys="⌘W" danger onClick={() => daemon.send({ t: 'kill', id: pane.sessionId })} />
        </span>
        <span className={`pane-state st-${kind}`}>
          <PixelStatus kind={kind} tip={text} />
          <span className="pane-state-text">{SHORT[kind]}</span>
        </span>
      </header>
      {colorAt ? (
        <Popover anchor={colorAt} onClose={() => setColorAt(null)}>
          <Swatches
            value={session?.color ?? null}
            onPick={(c) => {
              recolor(pane.sessionId, c);
              setColorAt(null);
            }}
          />
        </Popover>
      ) : null}
      <div className="pane-body" ref={slot} />
      {composing ? <Composer sessionId={pane.sessionId} /> : null}
      {session?.status === 'exited' ? (
        <div className="pane-exited">
          <span>
            exited {session.exitCode ?? ''} · press <kbd>Enter</kbd> to restart ·{' '}
            <button type="button" onClick={() => daemon.send({ t: 'kill', id: pane.sessionId })}>
              close
            </button>
          </span>
        </div>
      ) : null}
      {dragOther ? <DropZones paneId={pane.id} /> : null}
      <i className="hud tl" />
      <i className="hud tr" />
      <i className="hud bl" />
      <i className="hud br" />
    </section>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (value: string | null | undefined) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className="pane-rename"
      defaultValue={initial}
      maxLength={80}
      aria-label="Terminal name"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onDone(e.currentTarget.value.trim() || null);
        if (e.key === 'Escape') onDone(undefined);
      }}
      onBlur={(e) => onDone(e.currentTarget.value.trim() || null)}
    />
  );
}

const SHORT: Record<ReturnType<typeof statusOf>, string> = {
  needs: 'needs you',
  claude: 'claude',
  claudeDone: 'done',
  claudeIdle: 'claude',
  running: 'running',
  success: 'done',
  failure: 'failed',
  idle: 'idle',
  exited: 'exited',
};

const ZONE_LABEL: Record<DropZone, string> = {
  center: 'show here',
  left: 'split left',
  right: 'split right',
  top: 'split above',
  bottom: 'split below',
};

const EDGE = 0.24;

function zoneAt(el: HTMLElement, x: number, y: number): DropZone {
  const r = el.getBoundingClientRect();
  const fx = (x - r.left) / r.width;
  const fy = (y - r.top) / r.height;
  const edges: Array<[DropZone, number]> = [
    ['left', fx],
    ['right', 1 - fx],
    ['top', fy],
    ['bottom', 1 - fy],
  ];
  const [edge, d] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
  return d < EDGE ? edge : 'center';
}

/** Covers a pane while something is dragged: the centre places the terminal here, an edge splits this pane. */
function DropZones({ paneId }: { paneId: string }) {
  const [zone, setZone] = useState<DropZone | null>(null);
  const onScreen = useStore((s) => {
    const id = s.drag?.sessionId;
    return !!id && s.tabs.some((t) => paneOfSession(t.root, id) !== null);
  });
  return (
    <div
      className="drop-overlay"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setZone(zoneAt(e.currentTarget, e.clientX, e.clientY));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setZone(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const drag = useStore.getState().drag;
        const at = zone ?? zoneAt(e.currentTarget, e.clientX, e.clientY);
        setZone(null);
        if (!drag) return;
        useStore.getState().dropOnPane(paneId, drag.sessionId, at);
        useStore.getState().setDrag(null);
      }}
    >
      {zone ? <div className={`drop-zone ${zone}`}>{zone === 'center' && onScreen ? 'swap' : ZONE_LABEL[zone]}</div> : null}
    </div>
  );
}
