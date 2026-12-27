import { daemon } from '../lib/daemon';
import { ensureSomethingShown, reveal } from './actions';
import { onSessionChange, syncBadge, watchWindowFocus } from './attention';
import { useStore } from './store';

export function startSync(): void {
  const s = () => useStore.getState();
  daemon.on((m) => {
    switch (m.t) {
      case 'welcome':
        s().setConnection({ state: 'live', daemonVersion: m.daemonVersion, daemonPid: m.pid });
        s().setSessions(m.sessions);
        s().setClosed(m.closed ?? []);
        ensureSomethingShown();
        syncBadge();
        return;
      case 'session': {
        const prev = s().sessions[m.session.id];
        s().upsertSession(m.session);
        onSessionChange(prev, m.session);
        syncBadge();
        return;
      }
      case 'removed':
        s().removeSession(m.id);
        ensureSomethingShown();
        syncBadge();
        return;
      case 'closed':
        s().setClosed(m.closed);
        return;
      case 'refused':
        s().setConnection({ state: 'refused', reason: m.reason });
        return;
      case 'disconnected':
        s().setConnection({ state: 'lost' });
        // The daemon died or was restarted; main brings up a new one, which restores every terminal.
        void window.switchboard.reconnect();
        return;
      default:
        return;
    }
  });
  window.switchboard.onDaemonError((message) => s().setConnection({ state: 'error', message }));
  window.switchboard.onReveal((id) => reveal(id));
  watchWindowFocus();
}
