import { useMemo, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import type { SessionMeta } from '../../../shared/protocol';
import { daemon } from '../lib/daemon';
import { ago, baseName, closedName, colorOf, displayName, shortCwd, statusOf, statusText, type LampKind } from '../lib/display';
import {
  createTerminal,
  moveToGroup,
  newGroupWith,
  newTerminalIn,
  newTerminalInGroup,
  recolor,
  rename,
  reopenClosed,
  restartService,
  reveal,
  showGroup,
  startService,
  stopService,
  ungroup,
} from '../state/actions';
import { focusedSessionId, groupOf, shownSessionIds, useStore, type Group, type Service } from '../state/store';
import { SESSION_HEX } from '../theme/themes';
import { Icon, ToolButton } from './Icon';
import { Popover } from './Overlay';
import { PixelStatus } from './PixelStatus';
import { Swatches } from './Swatches';

const ELSEWHERE = '\u0000elsewhere';
const MIN_WIDTH = 220;
const MAX_WIDTH = 520;

interface Workspace {
  key: string;
  root: string | null;
  label: string;
  branch: string | null;
  ticket: string | null;
  terminals: SessionMeta[];
  services: Service[];
}

/** Accepts a terminal dragged from the list or a pane, for joining or leaving a group. */
function dropTarget(onDrop: (sessionId: string) => void, setHover: (on: boolean) => void) {
  return {
    onDragOver: (e: DragEvent) => {
      if (!useStore.getState().drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setHover(true);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(false);
    },
    onDrop: (e: DragEvent) => {
      const drag = useStore.getState().drag;
      setHover(false);
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      onDrop(drag.sessionId);
      useStore.getState().setDrag(null);
    },
  };
}

export function Sidebar() {
  const sessions = useStore((s) => s.sessions);
  const tabs = useStore((s) => s.tabs);
  const services = useStore((s) => s.services);
  const order = useStore((s) => s.order);
  const groups = useStore((s) => s.groups);
  const paneDrag = useStore((s) => s.drag?.from === 'pane');
  const focused = useStore(focusedSessionId);
  const [query, setQuery] = useState('');
  const [detachHover, setDetachHover] = useState(false);

  const { needs, grouped, workspaces, shown } = useMemo(() => {
    const shownIds = shownSessionIds({ tabs } as never);
    const serviceIds = new Set(services.map((s) => s.sessionId).filter((x): x is string => !!x));
    const q = query.trim().toLowerCase();
    const pos = new Map(order.map((id, i) => [id, i]));
    const all = Object.values(sessions)
      .filter((s) => !q || `${displayName(s)} ${s.cwd} ${s.git?.branch ?? ''} ${groupOf(s, groups)?.name ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => (pos.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (pos.get(b.id) ?? Number.MAX_SAFE_INTEGER));
    const byGroup = new Map(groups.map((g) => [g.id, [] as SessionMeta[]]));
    const sections = new Map<string, Workspace>();
    const section = (key: string, make: () => Omit<Workspace, 'key' | 'terminals' | 'services'>) => {
      let w = sections.get(key);
      if (!w) {
        w = { key, terminals: [], services: [], ...make() };
        sections.set(key, w);
      }
      return w;
    };
    for (const s of all) {
      const g = groupOf(s, groups);
      if (g) {
        byGroup.get(g.id)!.push(s);
        continue;
      }
      const git = s.git;
      const w = git
        ? section(git.root, () => ({ root: git.root, label: git.worktree ? `${git.repo} · ${baseName(git.root)}` : git.repo, branch: git.branch, ticket: git.ticket }))
        : section(ELSEWHERE, () => ({ root: null, label: 'other folders', branch: null, ticket: null }));
      if (!serviceIds.has(s.id)) w.terminals.push(s);
    }
    for (const svc of services) {
      section(svc.root, () => ({ root: svc.root, label: baseName(svc.root) || svc.root, branch: null, ticket: null })).services.push(svc);
    }
    const list = [...sections.values()].sort((a, b) => (a.key === ELSEWHERE ? 1 : b.key === ELSEWHERE ? -1 : a.label.localeCompare(b.label)));
    return {
      needs: all.filter((s) => s.claude?.state === 'needs_you'),
      grouped: groups.map((g) => ({ group: g, terminals: byGroup.get(g.id) ?? [] })),
      workspaces: list,
      shown: shownIds,
    };
  }, [sessions, tabs, services, query, order, groups]);

  return (
    <aside className="sidebar">
      <div className="side-head">
        <span>TERMINALS</span>
        <span className="count">{Object.keys(sessions).length}</span>
        <span className="spacer" />
        <ToolButton icon="group" tip="New group (drag terminals into it)" onClick={() => newGroupWith([])} />
        <ToolButton icon="plus" tip="New terminal" keys="⌘T" onClick={() => void createTerminal('here')} />
      </div>
      <label className="side-filter">
        <Icon name="search" />
        <input placeholder="filter terminals…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div
        className={`side-scroll${paneDrag ? ' detach-target' : ''}${detachHover ? ' detach-hover' : ''}`}
        onDragOver={(e) => {
          if (useStore.getState().drag?.from !== 'pane') return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDetachHover(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDetachHover(false);
        }}
        onDrop={(e) => {
          const drag = useStore.getState().drag;
          setDetachHover(false);
          if (drag?.from !== 'pane') return;
          e.preventDefault();
          useStore.getState().takeOffScreen(drag.sessionId);
          useStore.getState().setDrag(null);
        }}
      >
        {needs.length > 0 ? (
          <section className="side-group alert">
            <h3>
              Needs you <span className="count">{needs.length}</span>
            </h3>
            {needs.map((s) => (
              <Row key={s.id} s={s} focused={s.id === focused} background={!shown.has(s.id)} />
            ))}
          </section>
        ) : null}
        {grouped.map(({ group, terminals }) => (
          <GroupSection key={group.id} group={group} count={terminals.length}>
            {terminals.map((s) => (
              <Row key={s.id} s={s} focused={s.id === focused} background={!shown.has(s.id)} />
            ))}
          </GroupSection>
        ))}
        {workspaces.map((w) => (
          <WorkspaceSection key={w.key} w={w}>
            {w.services.map((svc) => (
              <ServiceRow key={svc.id} svc={svc} />
            ))}
            {w.terminals.map((s) => (
              <Row key={s.id} s={s} focused={s.id === focused} background={!shown.has(s.id)} />
            ))}
          </WorkspaceSection>
        ))}
        <RecentlyClosed />
      </div>
      <Resizer />
    </aside>
  );
}

function GroupSection({ group, count, children }: { group: Group; count: number; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [colorAt, setColorAt] = useState<HTMLElement | null>(null);
  const color = SESSION_HEX[group.color];
  const update = useStore.getState().updateGroup;
  return (
    <section
      className={`side-group group-section${hover ? ' drop-hover' : ''}`}
      style={{ '--group-color': color } as CSSProperties}
      {...dropTarget((id) => moveToGroup(id, group.id), setHover)}
    >
      <div className="group-head">
        <button type="button" className="group-fold" data-tip={group.collapsed ? 'Unfold' : 'Fold'} onClick={() => update(group.id, { collapsed: !group.collapsed })}>
          {group.collapsed ? '▸' : '▾'}
        </button>
        {renaming ? (
          <input
            autoFocus
            className="group-rename"
            defaultValue={group.name}
            maxLength={40}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                update(group.id, { name: e.currentTarget.value.trim() || group.name });
                setRenaming(false);
              }
              if (e.key === 'Escape') setRenaming(false);
            }}
            onBlur={(e) => {
              update(group.id, { name: e.currentTarget.value.trim() || group.name });
              setRenaming(false);
            }}
          />
        ) : (
          <span className="group-pill" data-tip="Double-click to rename" onDoubleClick={() => setRenaming(true)}>
            {group.name}
          </span>
        )}
        <span className="count">{count}</span>
        <span className="spacer" />
        <span className="row-tools group-tools">
          <ToolButton icon="grid" tip="Show this group on screen (up to four)" onClick={() => showGroup(group.id)} />
          <ToolButton icon="plus" tip="New terminal in this group" onClick={() => void newTerminalInGroup(group.id)} />
          <ToolButton icon="pencil" tip="Rename the group" onClick={() => setRenaming(true)} />
          <ToolButton icon="palette" tip="Group colour (every terminal in it shares it)" on={colorAt !== null} onClick={(el) => setColorAt((at) => (at ? null : el))} />
          <ToolButton icon="ungroup" tip="Ungroup (terminals keep running)" danger onClick={() => ungroup(group.id)} />
        </span>
      </div>
      {colorAt ? (
        <Popover anchor={colorAt} onClose={() => setColorAt(null)}>
          <Swatches
            value={group.color}
            onPick={(c) => {
              if (c) update(group.id, { color: c });
              setColorAt(null);
            }}
          />
        </Popover>
      ) : null}
      {group.collapsed ? null : count === 0 ? <div className="group-empty">drag terminals here</div> : children}
    </section>
  );
}

function WorkspaceSection({ w, children }: { w: Workspace; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const draggedHasGroup = useStore((s) => (s.drag ? groupOf(s.sessions[s.drag.sessionId], s.groups) !== null : false));
  return (
    <section className={`side-group ws${hover && draggedHasGroup ? ' drop-hover' : ''}`} {...(draggedHasGroup ? dropTarget((id) => moveToGroup(id, null), setHover) : {})}>
      <div className="ws-head">
        <span className="ws-label" data-tip={w.root ?? 'Terminals outside any git repository'}>
          {w.label}
        </span>
        {w.ticket ? (
          <span className="chip-ticket" data-tip="Ticket from the branch name">
            {w.ticket}
          </span>
        ) : null}
        <span className="spacer" />
        {w.root ? <ToolButton icon="plus" tip={`New terminal in ${w.label}`} onClick={() => void newTerminalIn(w.root!)} /> : null}
      </div>
      {w.branch ? (
        <div className="ws-branch" data-tip="Current branch">
          {w.branch}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function Resizer() {
  return (
    <div
      className="side-resizer"
      data-tip="Drag to resize the list"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => useStore.getState().setPrefs({ sidebarWidth: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, ev.clientX))) });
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

function ServiceRow({ svc }: { svc: Service }) {
  const session = useStore((s) => (svc.sessionId ? s.sessions[svc.sessionId] : undefined));
  const live = session && session.status === 'running' ? session : undefined;
  const state: LampKind = !live ? 'exited' : live.shell.running ? 'running' : 'idle';
  const label = !live ? 'stopped' : live.shell.running ? 'running' : 'at its prompt';
  return (
    <div className="svc-row">
      <i className={`lamp ${state}`} data-tip={`Service ${label}`} />
      <button type="button" className="svc-name" data-tip={`Service: ${svc.command}`} onClick={() => live && reveal(live.id)}>
        {svc.name}
      </button>
      <span className="row-tools">
        {live?.shell.running ? (
          <ToolButton icon="stop" tip="Stop the service (Ctrl-C)" onClick={() => stopService(svc)} />
        ) : (
          <ToolButton icon="play" tip={`Start: ${svc.command}`} onClick={() => void startService(svc)} />
        )}
        <ToolButton icon="restart" tip="Restart the service" onClick={() => restartService(svc)} />
        <ToolButton icon="trash" tip="Forget this service (its terminal keeps running)" danger onClick={() => useStore.getState().removeService(svc.id)} />
      </span>
    </div>
  );
}

function GroupPicker({ s, onDone }: { s: SessionMeta; onDone: () => void }) {
  const groups = useStore((st) => st.groups);
  return (
    <div className="group-picker">
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          className={`group-pill${s.workspaceId === g.id ? ' on' : ''}`}
          style={{ '--group-color': SESSION_HEX[g.color] } as CSSProperties}
          onClick={() => {
            moveToGroup(s.id, g.id);
            onDone();
          }}
        >
          {g.name}
        </button>
      ))}
      <button
        type="button"
        className="picker-action"
        onClick={() => {
          newGroupWith([s.id]);
          onDone();
        }}
      >
        + new group
      </button>
      {s.workspaceId ? (
        <button
          type="button"
          className="picker-action"
          onClick={() => {
            moveToGroup(s.id, null);
            onDone();
          }}
        >
          remove from group
        </button>
      ) : null}
    </div>
  );
}

function Row({ s, focused, background }: { s: SessionMeta; focused: boolean; background: boolean }) {
  const [editing, setEditing] = useState(false);
  const [colorAt, setColorAt] = useState<HTMLElement | null>(null);
  const [groupAt, setGroupAt] = useState<HTMLElement | null>(null);
  const [dropAt, setDropAt] = useState<'before' | 'after' | null>(null);
  const finished = useStore((st) => st.finished[s.id]);
  const dragging = useStore((st) => st.drag?.sessionId === s.id);
  const groups = useStore((st) => st.groups);
  const group = groupOf(s, groups);
  const kind = statusOf(s, finished);
  const text = statusText(kind, s, finished);
  const color = colorOf(s, groups);
  const hasNotes = useStore((st) => !!st.notes[s.id]?.trim());
  const busy = kind === 'running' || kind === 'success' || kind === 'failure' || kind === 'needs';
  return (
    <div
      className={`side-row${focused ? ' focused' : ''}${background ? ' background' : ''}${dragging ? ' dragging' : ''}${dropAt ? ` drop-${dropAt}` : ''} st-${kind}`}
      style={(color ? { '--row-color': color } : {}) as CSSProperties}
      draggable={!editing}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', displayName(s));
        e.dataTransfer.effectAllowed = 'move';
        useStore.getState().setDrag({ sessionId: s.id, from: 'list' });
      }}
      onDragEnd={() => useStore.getState().setDrag(null)}
      onDragOver={(e) => {
        const drag = useStore.getState().drag;
        if (drag?.from !== 'list' || drag.sessionId === s.id) return;
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setDropAt(e.clientY > r.top + r.height / 2 ? 'after' : 'before');
      }}
      onDragLeave={() => setDropAt(null)}
      onDrop={(e) => {
        const drag = useStore.getState().drag;
        const at = dropAt;
        setDropAt(null);
        if (drag?.from !== 'list' || drag.sessionId === s.id || !at) return;
        e.preventDefault();
        e.stopPropagation();
        useStore.getState().reorderSessions(drag.sessionId, s.id, at === 'after');
        // Dropping beside a terminal in another group (or none) moves it there too.
        const st = useStore.getState();
        if ((groupOf(st.sessions[drag.sessionId], st.groups)?.id ?? null) !== (group?.id ?? null)) moveToGroup(drag.sessionId, group?.id ?? null);
        st.setDrag(null);
      }}
    >
      <button
        type="button"
        className="side-main"
        onClick={() => reveal(s.id)}
        onDoubleClick={() => setEditing(true)}
        data-tip={`Click to show · drag to reorder, regroup or onto a pane · ${s.cwd}`}
      >
        <i className="row-swatch" />
        <span className="row-text">
          {editing ? (
            <input
              autoFocus
              className="row-rename"
              defaultValue={s.name ?? displayName(s)}
              maxLength={80}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  rename(s.id, e.currentTarget.value.trim() || null);
                  setEditing(false);
                }
                if (e.key === 'Escape') setEditing(false);
              }}
              onBlur={() => setEditing(false)}
            />
          ) : (
            <span className="row-name">
              {displayName(s)}
              {hasNotes ? (
                <span className="row-note" role="img" aria-label="Has notes" data-tip="This terminal has notes (⌥⌘N)">
                  <Icon name="note" size="0.9em" />
                </span>
              ) : null}
            </span>
          )}
          <span className={`row-cwd${busy ? ' row-status' : ''}`}>
            {background ? <span className="tag">bg</span> : null}
            {busy ? text : shortCwd(s.cwd)}
          </span>
        </span>
        <PixelStatus kind={kind} tip={text} />
      </button>
      <span className="row-tools">
        <ToolButton icon="splitRight" tip="Open beside the focused terminal" onClick={() => useStore.getState().openBeside(s.id)} />
        <ToolButton icon="group" tip={group ? `Group: ${group.name}` : 'Add to a group'} on={groupAt !== null} onClick={(el) => setGroupAt((at) => (at ? null : el))} />
        <ToolButton icon="pencil" tip="Rename" onClick={() => setEditing(true)} />
        <ToolButton
          icon="palette"
          tip={group ? `Colour comes from the group "${group.name}"` : 'Colour'}
          on={colorAt !== null}
          onClick={(el) => setColorAt((at) => (at ? null : el))}
        />
        <ToolButton icon="close" tip="End this terminal" danger onClick={() => daemon.send({ t: 'kill', id: s.id })} />
      </span>
      {colorAt ? (
        <Popover anchor={colorAt} onClose={() => setColorAt(null)}>
          <Swatches
            value={s.color}
            onPick={(c) => {
              recolor(s.id, c);
              setColorAt(null);
            }}
          />
        </Popover>
      ) : null}
      {groupAt ? (
        <Popover anchor={groupAt} onClose={() => setGroupAt(null)}>
          <GroupPicker s={s} onDone={() => setGroupAt(null)} />
        </Popover>
      ) : null}
    </div>
  );
}

function RecentlyClosed() {
  const closed = useStore((s) => s.closed);
  const [open, setOpen] = useState(true);
  if (closed.length === 0) return null;
  return (
    <section className="side-group ws closed-group">
      <div className="ws-head">
        <button type="button" className="ws-label closed-toggle" data-tip={open ? 'Fold the list' : 'Unfold the list'} onClick={() => setOpen((o) => !o)}>
          {open ? '▾' : '▸'} recently closed <span className="count">{closed.length}</span>
        </button>
        <span className="spacer" />
        <ToolButton icon="trash" tip="Forget every closed terminal" danger onClick={() => daemon.send({ t: 'forget', id: null })} />
      </div>
      {open
        ? closed.map((c, i) => (
            <div key={c.id} className="side-row closed-row" style={(c.color ? { '--row-color': SESSION_HEX[c.color] } : {}) as CSSProperties}>
              <button type="button" className="side-main" data-tip={`Reopen with its history · ${c.cwd}`} onClick={() => void reopenClosed(c.id)}>
                <i className="row-swatch" />
                <span className="row-text">
                  <span className="row-name">{closedName(c)}</span>
                  <span className="row-cwd">
                    closed {ago(c.closedAt)} · {shortCwd(c.cwd)}
                  </span>
                </span>
              </button>
              <span className="row-tools">
                <ToolButton icon="restart" tip="Reopen with its history" keys={i === 0 ? '⇧⌘T' : undefined} onClick={() => void reopenClosed(c.id)} />
                <ToolButton icon="trash" tip="Forget this one" danger onClick={() => daemon.send({ t: 'forget', id: c.id })} />
              </span>
            </div>
          ))
        : null}
    </section>
  );
}
