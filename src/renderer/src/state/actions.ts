import type { CreateOptions, SessionColor } from '../../../shared/protocol';
import { daemon } from '../lib/daemon';
import { pool } from '../lib/terminals';
import { buildPreset, findPane, panes, PRESET_SLOTS, type PresetKind } from './layout';
import { activeTab, focusedSessionId, shownSessionIds, useStore, windowIndex, type DockTab, type Service } from './store';

const store = useStore;

export async function createTerminal(place: 'here' | 'row' | 'col' = 'here', opts: Partial<CreateOptions> = {}): Promise<void> {
  const s = store.getState();
  const from = focusedSessionId(s);
  const meta = await daemon.create({ cols: 100, rows: 30, cwd: from ? s.sessions[from]?.cwd : undefined, ...opts });
  s.upsertSession(meta);
  if (place === 'here') s.show(meta.id);
  else s.splitFocused(place, meta.id);
}

/** Opens the Changes panel on a terminal's folder, or closes it when it already shows that terminal. */
type St = ReturnType<typeof store.getState>;

/** The dock's open panels, in tab order. */
export function dockPanels(s: Pick<St, 'changesSessionId' | 'notesSessionId' | 'browser' | 'prefs'>): DockTab[] {
  const open: DockTab[] = [];
  if (s.changesSessionId) open.push('changes');
  if (browserShown(s)) open.push('browser');
  if (s.notesSessionId) open.push('notes');
  return open;
}

/** The panel the dock is showing, or null when it is closed. */
export function dockShowing(s: Pick<St, 'changesSessionId' | 'notesSessionId' | 'browser' | 'prefs' | 'dockTab'>): DockTab | null {
  const open = dockPanels(s);
  return open.includes(s.dockTab) ? s.dockTab : (open[0] ?? null);
}

export function toggleChanges(sessionId: string | null): void {
  const s = store.getState();
  // Open under another tab: the first press brings it forward rather than closing it.
  if (sessionId && s.changesSessionId === sessionId && dockShowing(s) !== 'changes') return s.setUi({ dockTab: 'changes' });
  s.setUi({ changesSessionId: !sessionId || s.changesSessionId === sessionId ? null : sessionId, dockTab: 'changes' });
}

/** Opens a terminal's notes in the dock, or closes them; another terminal's button switches the panel to it. */
export function toggleNotes(sessionId: string | null): void {
  const s = store.getState();
  if (sessionId && s.notesSessionId === sessionId && dockShowing(s) !== 'notes') return s.setUi({ dockTab: 'notes' });
  s.setUi({ notesSessionId: !sessionId || s.notesSessionId === sessionId ? null : sessionId, dockTab: 'notes' });
}

export function browserShown(s: Pick<St, 'browser' | 'prefs'>): boolean {
  return s.prefs.browserEnabled && s.browser.open && s.browser.pages.length > 0;
}

/** Shows or hides the built-in browser; with no pages yet it opens a blank one to type an address into. */
export function toggleBrowser(): void {
  const s = store.getState();
  if (!s.prefs.browserEnabled) return;
  if (dockShowing(s) === 'browser') return s.setBrowser({ open: false });
  if (s.browser.pages.length === 0) return s.openBrowserPage('about:blank');
  s.setBrowser({ open: true });
  s.setUi({ dockTab: 'browser' });
}

/** A link clicked in a terminal: the built-in browser when it is on, else the outside one; Shift always goes outside. */
export function openLink(uri: string, outside = false): void {
  if (!/^https?:\/\//i.test(uri)) return;
  const s = store.getState();
  if (outside || !s.prefs.browserEnabled) void window.switchboard.openExternal(uri);
  else s.openBrowserPage(uri);
}

/** Cmd+W: ends the focused terminal's process; the pane closes when the daemon confirms. */
export function killFocused(): void {
  const id = focusedSessionId(store.getState());
  if (id) daemon.send({ t: 'kill', id });
}

/** Takes the focused terminal off screen but leaves it running; a lone pane shows the next terminal instead. */
export function detachFocused(): void {
  const s = store.getState();
  const tab = activeTab(s);
  if (!tab) return;
  const p = findPane(tab.root, tab.focusedPaneId);
  if (!p) return;
  if (panes(tab.root).length === 1) {
    if (Object.keys(s.sessions).length > 1) s.cycleTerminal(1);
  } else {
    s.removePane(tab.id, p.id);
  }
  if (!shownSessionIds(store.getState()).has(p.sessionId)) pool.release(p.sessionId);
}

export function closePaneOf(sessionId: string): void {
  daemon.send({ t: 'kill', id: sessionId });
}

export function reveal(sessionId: string): void {
  store.getState().show(sessionId);
}

/** Arranges the screen as a preset, filling empty slots with background terminals first, then new ones. */
export async function applyLayout(kind: PresetKind): Promise<void> {
  const s = store.getState();
  const tab = activeTab(s);
  const focused = focusedSessionId(s);
  const onScreen = tab ? panes(tab.root).map((p) => p.sessionId) : [];
  const ordered = focused ? [focused, ...onScreen.filter((id) => id !== focused)] : onScreen;
  const background = Object.values(s.sessions)
    .filter((x) => x.status === 'running' && !ordered.includes(x.id))
    .sort((a, b) => b.lastOutputAt - a.lastOutputAt)
    .map((x) => x.id);
  const ids = [...ordered, ...background].slice(0, PRESET_SLOTS[kind]);
  const cwd = focused ? s.sessions[focused]?.cwd : undefined;
  while (ids.length < PRESET_SLOTS[kind]) {
    const meta = await daemon.create({ cols: 80, rows: 24, cwd });
    store.getState().upsertSession(meta);
    ids.push(meta.id);
  }
  store.getState().setLayout(buildPreset(kind, ids), focused);
  for (const id of onScreen) if (!ids.includes(id)) pool.release(id);
}

export function rename(id: string, name: string | null): void {
  daemon.send({ t: 'update', id, name });
}

export function recolor(id: string, color: SessionColor | null): void {
  daemon.send({ t: 'update', id, color });
}

export function restartFocused(): void {
  const id = focusedSessionId(store.getState());
  if (id) daemon.send({ t: 'restart', id });
}

/** After every (re)connect: drop panes for terminals that are gone, and never leave a window empty. */
export function ensureSomethingShown(): void {
  const s = store.getState();
  if (s.tabs.length > 0) return;
  const shown = shownSessionIds(s);
  const candidates = Object.values(s.sessions)
    .filter((x) => x.status === 'running' && !shown.has(x.id))
    .sort((a, b) => b.lastOutputAt - a.lastOutputAt);
  if (windowIndex === 0 && candidates[0]) s.show(candidates[0].id);
  else void createTerminal('here');
}

export function focusedEntryId(): string | null {
  const s = store.getState();
  const tab = activeTab(s);
  if (!tab) return null;
  return panes(tab.root).find((p) => p.id === tab.focusedPaneId)?.sessionId ?? null;
}

export function workspaceRoot(s: { git: { root: string } | null; cwd: string }): string {
  return s.git?.root ?? s.cwd;
}

export async function newTerminalIn(cwd: string): Promise<void> {
  const meta = await daemon.create({ cols: 100, rows: 30, cwd });
  const st = store.getState();
  st.upsertSession(meta);
  st.show(meta.id);
}

function serviceSession(svc: Service) {
  const s = svc.sessionId ? store.getState().sessions[svc.sessionId] : undefined;
  return s && s.status === 'running' ? s : undefined;
}

export async function startService(svc: Service): Promise<void> {
  const live = serviceSession(svc);
  if (live) {
    if (!live.shell.running) daemon.send({ t: 'run', id: live.id, command: svc.command, interrupt: false });
    return;
  }
  const meta = await daemon.create({
    cols: 100,
    rows: 30,
    cwd: svc.cwd,
    name: svc.name,
    color: 'cyan',
    startup: { kind: 'command', command: svc.command },
  });
  const st = store.getState();
  st.upsertSession(meta);
  st.bindService(svc.id, meta.id);
}

export function stopService(svc: Service): void {
  const live = serviceSession(svc);
  if (live?.shell.running) daemon.send({ t: 'input', id: live.id, data: '\x03' });
}

export function restartService(svc: Service): void {
  const live = serviceSession(svc);
  if (live) daemon.send({ t: 'run', id: live.id, command: svc.command, interrupt: true });
  else void startService(svc);
}

/** Turns the focused terminal's last command into a named service of its workspace. */
export function saveFocusedAsService(): void {
  const st = store.getState();
  const id = focusedSessionId(st);
  const s = id ? st.sessions[id] : undefined;
  const command = s?.shell.command?.trim();
  if (!s || !command) return;
  const words = command.split(/\s+/).filter((w) => !w.startsWith('-'));
  const name = (words.at(-1) ?? 'service').split('/').at(-1)!.slice(0, 40);
  st.addService({ root: workspaceRoot(s), name, command, cwd: s.cwd, sessionId: s.id });
  rename(s.id, name);
}

export async function reopenClosed(id: string): Promise<void> {
  const meta = await daemon.reopen(id);
  const st = store.getState();
  st.upsertSession(meta);
  st.show(meta.id);
}

export function reopenLastClosed(): void {
  const last = store.getState().closed[0];
  if (last) void reopenClosed(last.id);
}

export function moveToGroup(sessionId: string, groupId: string | null): void {
  daemon.send({ t: 'update', id: sessionId, workspaceId: groupId });
}

/** Makes a new group (next free colour) and puts these terminals in it. */
export function newGroupWith(sessionIds: string[], name?: string): string {
  const g = store.getState().createGroup(name);
  for (const id of sessionIds) moveToGroup(id, g.id);
  return g.id;
}

/** Dissolves a group; its terminals keep running, ungrouped. */
export function ungroup(groupId: string): void {
  for (const s of Object.values(store.getState().sessions)) if (s.workspaceId === groupId) moveToGroup(s.id, null);
  store.getState().removeGroup(groupId);
}

export function groupMembers(groupId: string): string[] {
  const st = store.getState();
  const pos = new Map(st.order.map((id, i) => [id, i]));
  return Object.values(st.sessions)
    .filter((s) => s.workspaceId === groupId && s.status === 'running')
    .sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0))
    .map((s) => s.id);
}

/** Lays a group's terminals out on screen: one, side by side, one big and two, or a grid of the first four. */
export function showGroup(groupId: string): void {
  const ids = groupMembers(groupId).slice(0, 4);
  if (ids.length === 0) return;
  const kind: PresetKind = ids.length === 1 ? 'single' : ids.length === 2 ? 'columns' : ids.length === 3 ? 'mainSide' : 'grid';
  store.getState().setLayout(buildPreset(kind, ids), ids[0]);
}

export async function newTerminalInGroup(groupId: string): Promise<void> {
  const st = store.getState();
  const anyMember = Object.values(st.sessions).find((s) => s.workspaceId === groupId);
  const meta = await daemon.create({ cols: 100, rows: 30, cwd: anyMember?.cwd, workspaceId: groupId });
  st.upsertSession(meta);
  st.show(meta.id);
}
