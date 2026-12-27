import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { SessionMeta } from '../../../shared/protocol';
import { colorOf, displayName, lamp, shortCwd, statusOf, statusText } from '../lib/display';
import { pool } from '../lib/terminals';
import { reveal } from '../state/actions';
import { PixelStatus } from './PixelStatus';
import { shownSessionIds, useStore } from '../state/store';

type Filter = 'all' | 'agents' | 'needs' | 'running';
const FILTERS: Filter[] = ['all', 'agents', 'needs', 'running'];
const MAX_TILES = 16;

function matches(s: SessionMeta, f: Filter): boolean {
  if (f === 'agents') return s.claude !== null || s.lastClaudeSessionId !== null;
  if (f === 'needs') return lamp(s) === 'needs';
  if (f === 'running') return s.status === 'running' && (s.shell.running || s.claude?.state === 'working');
  return true;
}

export function Wall() {
  const sessions = useStore((s) => s.sessions);
  const [filter, setFilter] = useState<Filter>('all');
  const list = useMemo(
    () =>
      Object.values(sessions)
        .filter((s) => matches(s, filter))
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(0, MAX_TILES),
    [sessions, filter],
  );
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length)));

  useEffect(
    () => () => {
      // Background terminals got a view only for the Wall; free it so the daemon stops streaming to it.
      const shown = shownSessionIds(useStore.getState());
      for (const s of Object.values(useStore.getState().sessions)) if (!shown.has(s.id)) pool.release(s.id);
    },
    [],
  );

  return (
    <div className="wall">
      <div className="wall-bar">
        <span className="wall-title">THE WALL</span>
        {FILTERS.map((f) => (
          <button key={f} type="button" className={`wall-filter${f === filter ? ' on' : ''}`} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
        <span className="spacer" />
        <span className="wall-hint">click a tile to jump in · ⇧⌘G to leave</span>
      </div>
      {list.length === 0 ? (
        <div className="wall-empty">nothing matches “{filter}”</div>
      ) : (
        <div className="wall-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {list.map((s) => (
            <Tile key={s.id} s={s} />
          ))}
        </div>
      )}
    </div>
  );
}

function Tile({ s }: { s: SessionMeta }) {
  const body = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const kind = lamp(s);
  const finished = useStore((st) => st.finished[s.id]);
  const groups = useStore((st) => st.groups);
  const color = colorOf(s, groups);
  const status = statusOf(s, finished);

  useLayoutEffect(() => {
    const el = inner.current!;
    const outer = body.current!;
    const e = pool.mount(s.id, el, { frozen: true, size: { cols: s.cols, rows: s.rows } });
    const scale = () => {
      const screen = e.host.querySelector<HTMLElement>('.xterm-screen');
      if (!screen) return;
      const k = Math.min(outer.clientWidth / Math.max(1, screen.offsetWidth), outer.clientHeight / Math.max(1, screen.offsetHeight), 1);
      el.style.transform = `scale(${k})`;
    };
    scale();
    const ro = new ResizeObserver(scale);
    ro.observe(outer);
    return () => {
      ro.disconnect();
      pool.unmount(s.id, el);
    };
    // Size changes reflow inside xterm; the tile only rescales.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);

  return (
    <button
      type="button"
      className={`tile ${kind}`}
      style={(color ? { '--pane-color': color } : {}) as CSSProperties}
      onClick={() => reveal(s.id)}
    >
      <div className="tile-head">
        <i className="tile-swatch" />
        <span className="tile-name">{displayName(s)}</span>
        <span className="tile-cwd">{shortCwd(s.cwd)}</span>
        <PixelStatus kind={status} tip={statusText(status, s, finished)} />
      </div>
      <div className="tile-body" ref={body}>
        <div className="tile-inner" ref={inner} />
      </div>
    </button>
  );
}
