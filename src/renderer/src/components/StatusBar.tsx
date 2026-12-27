import { displayName, shortCwd } from '../lib/display';
import { focusedSessionId, useStore } from '../state/store';

export function StatusBar() {
  const id = useStore(focusedSessionId);
  const s = useStore((st) => (id ? st.sessions[id] : undefined));
  const connection = useStore((st) => st.connection);
  const count = useStore((st) => Object.keys(st.sessions).length);

  return (
    <footer className="statusbar">
      {s ? (
        <>
          <span>
            <span className="k">term</span>
            <span className="v">{displayName(s)}</span>
          </span>
          <span>
            <span className="k">cwd</span>
            <span className="v">{shortCwd(s.cwd)}</span>
          </span>
          <span>
            <span className="k">pid</span>
            <span className="v">{s.pid || '—'}</span>
          </span>
          <span>
            <span className="k">size</span>
            <span className="v">
              {s.cols}×{s.rows}
            </span>
          </span>
          {s.restoredFrom ? (
            <span>
              <span className="k">restored</span>
              <span className="v">{new Date(s.restoredFrom.endedAt).toLocaleTimeString()}</span>
            </span>
          ) : null}
        </>
      ) : (
        <span className="v">no terminal focused</span>
      )}
      <span className="spacer" />
      <span>
        <span className="k">terminals</span>
        <span className="v">{count}</span>
      </span>
      <span>
        <span className="k">daemon</span>
        <span className="v">{connection.state === 'live' ? `pid ${connection.daemonPid}` : connection.state}</span>
      </span>
    </footer>
  );
}
