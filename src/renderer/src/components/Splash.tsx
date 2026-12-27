import { useStore } from '../state/store';
import { DigitalRain } from './DigitalRain';

export function Splash() {
  const connection = useStore((s) => s.connection);
  const theme = useStore((s) => s.prefs.theme);
  let line = 'waking the daemon';
  if (connection.state === 'lost') line = 'reconnecting to the daemon';
  if (connection.state === 'refused') line = `daemon refused this app: ${connection.reason}`;
  if (connection.state === 'error') line = connection.message;
  const stuck = connection.state === 'error' || connection.state === 'refused';
  return (
    <div className="splash">
      <DigitalRain theme={theme} />
      <div className="card">
        <div className="title">Switchboard</div>
        <div className="line">{line}</div>
        {stuck ? (
          <button type="button" className="no-drag" onClick={() => void window.switchboard.reconnect()}>
            retry
          </button>
        ) : null}
      </div>
    </div>
  );
}
