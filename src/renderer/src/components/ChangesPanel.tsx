import { Fragment, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { ChangedFile, ChangeKind, ChangesResult, DiffResult } from '../../../shared/diff';
import { buildRows, type Cell, type Row } from '../lib/diff-view';
import { colorOf, displayName, shortCwd } from '../lib/display';
import { toggleChanges } from '../state/actions';
import { useStore } from '../state/store';
import { dockMaxWidth, shownDockWidth, useWindowWidth } from '../lib/dock';
import { ToolButton } from './Icon';

const POLL_MS = 4_000;
/** Narrower than this, side by side has no room and the diff stays unified. */
export const SPLIT_MIN_WIDTH = 760;
const ROW_LIMIT = 4_000;

const BADGE: Record<ChangeKind, { letter: string; label: string }> = {
  modified: { letter: 'M', label: 'modified' },
  added: { letter: 'A', label: 'added' },
  deleted: { letter: 'D', label: 'deleted' },
  renamed: { letter: 'R', label: 'renamed' },
  copied: { letter: 'C', label: 'copied' },
  untracked: { letter: 'U', label: 'new, not yet added to git' },
  typechange: { letter: 'T', label: 'type changed' },
};

const keyOf = (f: ChangedFile) => `${f.oldPath ?? ''}\0${f.path}`;
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function ChangesPanel({ sessionId }: { sessionId: string }) {
  const session = useStore((s) => s.sessions[sessionId]);
  const groups = useStore((s) => s.groups);
  const live = useStore((s) => s.connection.state === 'live');
  const width = useStore((s) => s.prefs.dockWidth);
  const view = useStore((s) => s.prefs.changesView);
  const mode = useStore((s) => s.prefs.changesMode);
  const fontSize = useStore((s) => s.prefs.fontSize);
  const sidebarWidth = useStore((s) => (s.prefs.sidebar ? s.prefs.sidebarWidth : 0));
  const windowWidth = useWindowWidth();
  const shown = shownDockWidth(width, sidebarWidth, windowWidth);
  const cwd = session?.cwd ?? null;

  const [list, setList] = useState<ChangesResult | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  // A closed terminal takes the panel with it.
  useEffect(() => {
    if (live && !session) toggleChanges(null);
  }, [live, session]);

  useEffect(() => {
    if (!cwd) return;
    let alive = true;
    let busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await window.switchboard.changes(cwd, mode);
        if (!alive) return;
        setList((prev) => (JSON.stringify(prev) === JSON.stringify(r) ? prev : r));
        setTick((t) => t + 1);
      } finally {
        busy = false;
      }
    };
    setList(null);
    void load();
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), POLL_MS);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [cwd, mode]);

  const files = list?.ok ? list.files : [];
  const current = files.find((f) => keyOf(f) === selected) ?? files[0] ?? null;
  const currentKey = current ? keyOf(current) : null;

  useEffect(() => {
    setExpanded(new Set());
    setShowAll(false);
    setDiff(null);
  }, [currentKey, mode, cwd]);

  useEffect(() => {
    if (!cwd || !current) return;
    let alive = true;
    void window.switchboard.changesDiff(cwd, mode, { path: current.path, oldPath: current.oldPath, kind: current.kind }).then((d) => {
      if (!alive) return;
      setDiff((prev) => (prev?.ok && d.ok && prev.sig === d.sig ? prev : d));
    });
    return () => {
      alive = false;
    };
    // tick re-reads the open file on every refresh; its sig skips the redraw when nothing moved.
  }, [cwd, mode, currentKey, tick]);

  const folders = useMemo(() => {
    const by = new Map<string, ChangedFile[]>();
    for (const f of files) by.set(dirOf(f.path), [...(by.get(dirOf(f.path)) ?? []), f]);
    return [...by.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }, [files]);

  const totals = files.reduce((t, f) => ({ added: t.added + (f.added ?? 0), removed: t.removed + (f.removed ?? 0) }), { added: 0, removed: 0 });
  const split = view === 'split' && shown >= SPLIT_MIN_WIDTH;
  const rows = useMemo(
    () => (diff?.ok ? buildRows(diff.hunks, split ? 'split' : 'unified', expanded, diff.partial && diff.hunks.length > 1) : []),
    [diff, split, expanded],
  );
  const color = colorOf(session, groups);

  return (
    <aside
      className="changes"
      aria-label="Changes"
      onKeyDown={(e) => {
        if (e.key === 'Escape') toggleChanges(null);
      }}
    >
      <div className="changes-head">
        <span className="changes-title">CHANGES</span>
        <span className="changes-of" data-tip={cwd ?? ''} style={(color ? { '--dot': color } : {}) as CSSProperties}>
          <i className="changes-dot" />
          {displayName(session)}
        </span>
        <span className="spacer" />
        <ToolButton icon="restart" tip="Refresh now (it also refreshes on its own every few seconds)" onClick={() => setTick((t) => t + 1)} />
        <ToolButton icon="close" tip="Close Changes" keys="Esc" onClick={() => toggleChanges(null)} />
      </div>

      <div className="changes-bar">
        <div className="seg" role="group" aria-label="Compare">
          <button
            type="button"
            className={mode === 'uncommitted' ? 'on' : ''}
            data-tip="What you haven't committed yet, staged or not, compared with the last commit"
            onClick={() => useStore.getState().setPrefs({ changesMode: 'uncommitted' })}
          >
            Uncommitted
          </button>
          <button
            type="button"
            className={mode === 'branch' ? 'on' : ''}
            data-tip="Everything this branch has committed since it left master, like a GitHub pull request"
            onClick={() => useStore.getState().setPrefs({ changesMode: 'branch' })}
          >
            Branch
          </button>
        </div>
        {list?.ok ? (
          <span className="changes-sum" data-tip={`Compared with ${list.base}`}>
            {files.length} {files.length === 1 ? 'file' : 'files'} <b className="add">+{totals.added}</b> <b className="del">−{totals.removed}</b>
          </span>
        ) : null}
        <span className="spacer" />
        <ToolButton
          icon="columns"
          tip={
            split
              ? 'Unified: one column, like GitHub'
              : shown >= SPLIT_MIN_WIDTH
                ? 'Side by side, like VS Code'
                : dockMaxWidth() >= SPLIT_MIN_WIDTH
                  ? 'Side by side, like VS Code (widens the panel)'
                  : 'Side by side needs a wider window'
          }
          on={split}
          onClick={() => {
            const { setPrefs } = useStore.getState();
            if (split) return setPrefs({ changesView: 'unified' });
            if (dockMaxWidth() < SPLIT_MIN_WIDTH) return;
            setPrefs({ changesView: 'split', dockWidth: Math.max(width, SPLIT_MIN_WIDTH) });
          }}
        />
      </div>

      {list?.ok ? (
        <div className="changes-meta">
          <span className="changes-repo">{list.repo}</span>
          {list.branch ? <span className="changes-branch">{list.branch}</span> : null}
          <span className="changes-base">vs {list.base}</span>
        </div>
      ) : null}

      {!cwd ? null : list === null ? (
        <div className="changes-empty">Reading git…</div>
      ) : !list.ok ? (
        <div className="changes-empty">
          <b>{list.reason === 'not-a-repo' ? 'No git repository here' : list.reason === 'no-base' ? 'Nothing to compare with' : 'Git could not answer'}</b>
          <span>{list.reason === 'not-a-repo' ? `${shortCwd(cwd)} is not inside a git repository. cd into one in this terminal.` : list.message}</span>
        </div>
      ) : files.length === 0 ? (
        <div className="changes-empty">
          <b>No changes</b>
          <span>{mode === 'uncommitted' ? 'Everything matches the last commit.' : `This branch has no commits beyond ${list.base}.`}</span>
        </div>
      ) : (
        <>
          <div className="changes-files" role="listbox" aria-label="Changed files">
            {folders.map(([dir, fs]) => (
              <Fragment key={dir}>
                {dir ? (
                  <button
                    type="button"
                    className={`changes-dir${collapsed.has(dir) ? ' shut' : ''}`}
                    data-tip={collapsed.has(dir) ? 'Show these files' : 'Hide these files'}
                    onClick={() =>
                      setCollapsed((c) => {
                        const n = new Set(c);
                        if (!n.delete(dir)) n.add(dir);
                        return n;
                      })
                    }
                  >
                    <i className="caret" />
                    <span>{dir}/</span>
                    <em>{fs.length}</em>
                  </button>
                ) : null}
                {collapsed.has(dir)
                  ? null
                  : fs.map((f) => (
                      <button
                        type="button"
                        role="option"
                        aria-selected={keyOf(f) === currentKey}
                        key={keyOf(f)}
                        className={`changes-file${keyOf(f) === currentKey ? ' on' : ''}${dir ? ' nested' : ''}`}
                        data-tip={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                        onClick={() => setSelected(keyOf(f))}
                        onKeyDown={(e) => {
                          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                          e.preventDefault();
                          const i = files.findIndex((x) => keyOf(x) === currentKey);
                          const to = Math.min(files.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
                          const next = files[to];
                          if (next) {
                            setSelected(keyOf(next));
                            e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-i="${to}"]`)?.focus();
                          }
                        }}
                        data-i={files.indexOf(f)}
                      >
                        <span className={`kind k-${f.kind}`} aria-label={BADGE[f.kind].label}>
                          {BADGE[f.kind].letter}
                        </span>
                        <span className="fname">{nameOf(f.path)}</span>
                        <span className="fcount">
                          {f.added === null ? (
                            <span className="bin">bin</span>
                          ) : (
                            <>
                              {f.added ? <b className="add">+{f.added}</b> : null}
                              {f.removed ? <b className="del">−{f.removed}</b> : null}
                            </>
                          )}
                        </span>
                      </button>
                    ))}
              </Fragment>
            ))}
            {list.truncated ? <div className="changes-more">More files changed than are listed here.</div> : null}
          </div>

          {current ? (
            <div className="changes-file-head">
              <span className={`kind k-${current.kind}`}>{BADGE[current.kind].letter}</span>
              <span className="changes-path">
                {current.oldPath ? (
                  <>
                    <s>{current.oldPath}</s> → {current.path}
                  </>
                ) : (
                  current.path
                )}
              </span>
              <span className="changes-kind">{BADGE[current.kind].label}</span>
            </div>
          ) : null}

          <div className={`diff ${split ? 'diff-split' : 'diff-unified'}`} style={{ fontSize: `${Math.max(10, fontSize - 1)}px` }}>
            {diff === null ? (
              <div className="changes-empty">Loading…</div>
            ) : !diff.ok ? (
              <div className="changes-empty">
                <b>Could not read this diff</b>
                <span>{diff.message}</span>
              </div>
            ) : diff.binary ? (
              <div className="changes-empty">Binary file; nothing to show as text.</div>
            ) : diff.tooLarge ? (
              <div className="changes-empty">This diff is too large to show here.</div>
            ) : rows.length === 0 ? (
              <div className="changes-empty">{diff.notes.length ? diff.notes.join(' · ') : 'No line changes (an empty file, or only its mode changed).'}</div>
            ) : (
              <>
                {(showAll ? rows : rows.slice(0, ROW_LIMIT)).map((r) => (
                  <DiffRow
                    key={r.key}
                    row={r}
                    onExpand={(id) =>
                      setExpanded((x) => {
                        const n = new Set(x);
                        n.add(id);
                        return n;
                      })
                    }
                  />
                ))}
                {!showAll && rows.length > ROW_LIMIT ? (
                  <button type="button" className="diff-more" onClick={() => setShowAll(true)}>
                    Show the remaining {rows.length - ROW_LIMIT} lines
                  </button>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function Text({ cell }: { cell: Cell }) {
  if (!cell.segs) return <>{cell.line.text}</>;
  return (
    <>
      {cell.segs.map((s, i) =>
        s.changed ? (
          <mark key={i} className="w">
            {s.text}
          </mark>
        ) : (
          <Fragment key={i}>{s.text}</Fragment>
        ),
      )}
    </>
  );
}

const SIGN = { ctx: ' ', add: '+', del: '−' } as const;

function DiffRow({ row, onExpand }: { row: Row; onExpand: (id: string) => void }) {
  if (row.t === 'hunk') return <div className="d-hunk">{row.text}</div>;
  if (row.t === 'fold') {
    return (
      <button type="button" className="d-fold" data-tip="Show the unchanged lines" onClick={() => onExpand(row.id)}>
        ⋯ {row.count} unchanged {row.count === 1 ? 'line' : 'lines'}
      </button>
    );
  }
  if (row.t === 'line') {
    const { line } = row.cell;
    return (
      <div className={`d-row d-${line.kind}`}>
        <span className="d-no">{line.oldNo ?? ''}</span>
        <span className="d-no">{line.newNo ?? ''}</span>
        <span className="d-sign">{SIGN[line.kind]}</span>
        <span className="d-text">
          <Text cell={row.cell} />
        </span>
      </div>
    );
  }
  const side = (cell: Cell | null, which: 'old' | 'new') =>
    cell ? (
      <>
        <span className={`d-no d-${cell.line.kind}`}>{which === 'old' ? cell.line.oldNo : cell.line.newNo}</span>
        <span className={`d-text d-${cell.line.kind}`}>
          <Text cell={cell} />
        </span>
      </>
    ) : (
      <>
        <span className="d-no d-none" />
        <span className="d-text d-none" />
      </>
    );
  return (
    <div className="d-pair">
      {side(row.left, 'old')}
      {side(row.right, 'new')}
    </div>
  );
}
