import type { SessionMeta } from '../../../shared/protocol';
import { formatDuration } from '../lib/blocks';
import { displayName } from '../lib/display';
import { activeTab, focusedSessionId, useStore } from './store';
import { panes } from './layout';

/** Is the user looking at this terminal right now: window focused and the terminal on screen. */
export function watching(sessionId: string): boolean {
  const s = useStore.getState();
  if (!document.hasFocus() || s.wall) return false;
  const tab = activeTab(s);
  return !!tab && panes(tab.root).some((p) => p.sessionId === sessionId);
}

const TURN_WORTH_NOTIFYING_MS = 30_000;
const FINISH_WORTH_MARKING_MS = 1_500;

/** Focused window, focused pane: the user saw it happen. */
function lookingAt(sessionId: string): boolean {
  const s = useStore.getState();
  return document.hasFocus() && !s.wall && focusedSessionId(s) === sessionId;
}

/** Coming back to the window counts as seeing whatever finished in the focused pane. */
export function watchWindowFocus(): void {
  window.addEventListener('focus', () => {
    const id = focusedSessionId(useStore.getState());
    if (id) useStore.getState().clearFinished(id);
  });
}

export function onSessionChange(prev: SessionMeta | undefined, next: SessionMeta): void {
  if (!prev) return;
  const prefs = useStore.getState().prefs;
  const was = prev.claude?.state;
  const now = next.claude?.state;
  if (prefs.notifyClaude && now === 'needs_you' && was !== 'needs_you' && !watching(next.id)) {
    void window.switchboard.notify({
      title: `${displayName(next)} needs you`,
      body: next.claude?.message ?? 'Claude is waiting for you',
      sessionId: next.id,
    });
  }
  if (prefs.notifyClaude && now === 'done' && (was === 'working' || was === 'needs_you') && !watching(next.id)) {
    const took = Date.now() - (next.claude?.turnStartedAt ?? Date.now());
    if (took >= TURN_WORTH_NOTIFYING_MS) {
      void window.switchboard.notify({ title: `${displayName(next)} · Claude finished`, body: `after ${formatDuration(took)}`, sessionId: next.id });
    }
  }
  const startedAt = prev.shell.commandStartedAt;
  if (!prev.shell.running && next.shell.running) useStore.getState().clearFinished(next.id);
  if (prev.shell.running && !next.shell.running && startedAt !== null) {
    const took = Date.now() - startedAt;
    // Quick commands (ls, cd) would only flicker; a finish worth marking is one you might have walked away from.
    if (took >= FINISH_WORTH_MARKING_MS && !lookingAt(next.id)) {
      useStore.getState().markFinished(next.id, { exitCode: next.shell.lastExitCode, command: prev.shell.command, took, at: Date.now() });
    }
  }
  if (prefs.notifyLongCommands && prev.shell.running && !next.shell.running && startedAt !== null) {
    const took = Date.now() - startedAt;
    if (took >= useStore.getState().prefs.notifyAfterSeconds * 1_000 && !watching(next.id)) {
      const code = next.shell.lastExitCode;
      void window.switchboard.notify({
        title: `${displayName(next)} · ${code === 0 ? 'done' : `failed (exit ${code ?? '?'})`}`,
        body: `${prev.shell.command ?? 'command'} · ${formatDuration(took)}`,
        sessionId: next.id,
      });
    }
  }
}

export function needsYou(): SessionMeta[] {
  return Object.values(useStore.getState().sessions)
    .filter((s) => s.claude?.state === 'needs_you')
    .sort((a, b) => (a.claude?.since ?? 0) - (b.claude?.since ?? 0));
}

let lastBadge = -1;
export function syncBadge(): void {
  const n = needsYou().length;
  if (n === lastBadge) return;
  lastBadge = n;
  void window.switchboard.setBadge(n);
}
