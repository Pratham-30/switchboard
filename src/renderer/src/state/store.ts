import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { BUILTIN_PROFILES, cleanProfile, DEFAULT_EXTERNAL, type BrowserProfile, type ExternalBrowser, type SearchEngine } from '../../../shared/browser';
import type { ChangesMode } from '../../../shared/diff';
import { SESSION_COLORS, type ClosedTerminal, type SessionColor, type SessionMeta } from '../../../shared/protocol';
import type { ThemeName } from '../theme/themes';
import {
  findPane,
  makeTab,
  newId,
  neighbor,
  paneOfSession,
  panes,
  prune,
  remove,
  setRatio,
  setSession,
  split,
  type Direction,
  type DropZone,
  type LayoutNode,
  type Tab,
  dropOn,
  reorder,
} from './layout';

export type Connection =
  | { state: 'connecting' }
  | { state: 'live'; daemonVersion: string; daemonPid: number }
  | { state: 'lost' }
  | { state: 'refused'; reason: string }
  | { state: 'error'; message: string };

export type UiScale = 'compact' | 'comfortable' | 'large';
export const UI_SCALE_PX: Record<UiScale, number> = { compact: 13, comfortable: 14.5, large: 16 };

export interface Prefs {
  theme: ThemeName;
  uiScale: UiScale;
  fontSize: number;
  cursorStyle: 'bar' | 'block' | 'underline';
  cursorBlink: boolean;
  scanlines: boolean;
  sidebar: boolean;
  sidebarWidth: number;
  optionIsMeta: boolean;
  notifyLongCommands: boolean;
  notifyAfterSeconds: number;
  notifyClaude: boolean;
  /** Width of the panel docked on the right (Changes, Browser). */
  dockWidth: number;
  changesView: 'unified' | 'split';
  changesMode: ChangesMode;
  /** Links open in the built-in browser; off sends them to the outside browser and hides it. */
  browserEnabled: boolean;
  browserProfile: string;
  browserSearch: SearchEngine;
  browserProfiles: BrowserProfile[];
  externalBrowser: ExternalBrowser;
}

export type DockTab = 'changes' | 'browser' | 'notes';

export interface BrowserPage {
  id: string;
  url: string;
  profileId: string;
  title: string;
}

export const DEFAULT_PREFS: Prefs = {
  theme: 'matrix',
  uiScale: 'comfortable',
  fontSize: 14,
  cursorStyle: 'bar',
  cursorBlink: true,
  scanlines: true,
  sidebar: true,
  sidebarWidth: 290,
  optionIsMeta: false,
  notifyLongCommands: true,
  notifyAfterSeconds: 10,
  notifyClaude: true,
  dockWidth: 560,
  changesView: 'unified',
  changesMode: 'uncommitted',
  browserEnabled: true,
  browserProfile: 'normal',
  browserSearch: 'google',
  browserProfiles: BUILTIN_PROFILES,
  externalBrowser: DEFAULT_EXTERNAL,
};

const MAX_PAGES = 12;

function savedBrowser(raw: unknown): State['browser'] {
  const r = (raw ?? {}) as Partial<State['browser']>;
  const pages = (Array.isArray(r.pages) ? r.pages : [])
    .filter((p): p is BrowserPage => typeof p?.id === 'string' && typeof p.url === 'string' && /^(https?:\/\/|about:blank$)/i.test(p.url) && typeof p.profileId === 'string')
    .slice(0, MAX_PAGES)
    .map((p) => ({ id: p.id, url: p.url, profileId: p.profileId, title: typeof p.title === 'string' ? p.title : '' }));
  const activeId = pages.some((p) => p.id === r.activeId) ? r.activeId! : (pages[0]?.id ?? null);
  return { open: r.open === true && pages.length > 0, pages, activeId };
}

/** Every profile, the three built-ins always among them, each checked. */
export function profilesOf(prefs: Pick<Prefs, 'browserProfiles'>): BrowserProfile[] {
  const saved = prefs.browserProfiles.map(cleanProfile).filter((p): p is BrowserProfile => p !== null);
  const builtins = BUILTIN_PROFILES.map((b) => saved.find((p) => p.id === b.id) ?? b);
  return [...builtins, ...saved.filter((p) => !p.builtin)];
}

export function profileFor(prefs: Pick<Prefs, 'browserProfiles'>, id: string | null | undefined): BrowserProfile {
  const all = profilesOf(prefs);
  return all.find((p) => p.id === id) ?? all[0]!;
}

export interface Service {
  id: string;
  /** Workspace (git root, or the folder when outside git) the service belongs to. */
  root: string;
  name: string;
  command: string;
  cwd: string;
  sessionId: string | null;
}

/** A named set of terminals sharing one colour. Membership lives on each terminal (its workspaceId). */
export interface Group {
  id: string;
  name: string;
  color: SessionColor;
  collapsed: boolean;
}

/** A command that finished while you weren't looking; shown until you look at that terminal. */
export interface Finished {
  exitCode: number | null;
  command: string | null;
  took: number;
  at: number;
}

export interface State {
  connection: Connection;
  groups: Group[];
  /** Terminals the user closed, newest first, kept by the daemon with their history. */
  closed: ClosedTerminal[];
  /** Lines scrolled up from the bottom, per terminal, so reopening lands where you were reading. */
  scroll: Record<string, number>;
  drafts: Record<string, string>;
  composerHistory: string[];
  /** Sidebar order, rearranged by dragging. */
  order: string[];
  finished: Record<string, Finished>;
  drag: { sessionId: string; from: 'list' | 'pane' } | null;
  services: Service[];
  sessions: Record<string, SessionMeta>;
  tabs: Tab[];
  activeTabId: string | null;
  prefs: Prefs;
  wall: boolean;
  paletteOpen: boolean;
  settingsOpen: boolean;
  renamingSessionId: string | null;
  composerSessionId: string | null;
  /** The terminal whose folder the Changes panel shows; null when the panel is closed. */
  changesSessionId: string | null;
  browser: { open: boolean; pages: BrowserPage[]; activeId: string | null };
  /** The terminal whose notes the Notes panel shows; null when the panel is closed. */
  notesSessionId: string | null;
  /** Each terminal's notes, kept by the main process; never in the saved UI state. */
  notes: Record<string, string>;
  /** Which panel the right dock shows when more than one is open. */
  dockTab: DockTab;
  broadcastTabIds: string[];

  setConnection(c: Connection): void;
  setSessions(list: SessionMeta[]): void;
  upsertSession(s: SessionMeta): void;
  removeSession(id: string): void;
  /** Shows a terminal: focuses it if on screen, otherwise puts it in the focused slot (the one there keeps running). */
  show(sessionId: string): void;
  /** Shows a terminal beside the focused one (a split), or focuses it if already on screen. */
  openBeside(sessionId: string): void;
  setLayout(root: LayoutNode, focusSessionId?: string | null): void;
  dropOnPane(paneId: string, sessionId: string, zone: DropZone): void;
  takeOffScreen(sessionId: string): void;
  reorderSessions(dragId: string, targetId: string, after: boolean): void;
  markFinished(id: string, f: Finished): void;
  clearFinished(id: string): void;
  setDrag(drag: State['drag']): void;
  setClosed(closed: ClosedTerminal[]): void;
  createGroup(name?: string): Group;
  updateGroup(id: string, patch: Partial<Pick<Group, 'name' | 'color' | 'collapsed'>>): void;
  removeGroup(id: string): void;
  setScroll(id: string, linesUp: number): void;
  setDraft(id: string, text: string | null): void;
  pushComposerHistory(text: string): void;
  splitFocused(dir: 'row' | 'col', sessionId: string): void;
  removePane(tabId: string, paneId: string): void;
  focusPane(tabId: string, paneId: string): void;
  focusPaneIndex(i: number): void;
  cycleTerminal(step: number): void;
  moveFocus(dir: Direction): void;
  toggleZoom(): void;
  resizeSplit(tabId: string, splitId: string, ratio: number): void;
  toggleBroadcast(): void;
  addService(s: Omit<Service, 'id'>): Service;
  removeService(id: string): void;
  bindService(id: string, sessionId: string | null): void;
  setPrefs(p: Partial<Prefs>): void;
  setUi(p: Partial<Pick<State, 'wall' | 'paletteOpen' | 'settingsOpen' | 'renamingSessionId' | 'composerSessionId' | 'changesSessionId' | 'notesSessionId' | 'dockTab'>>): void;
  /** A terminal's notes as typed here; `remote` is another window's edit, already saved. */
  setNote(id: string, text: string, remote?: boolean): void;
  setNotes(all: Record<string, string>): void;
  /** Opens a page in the built-in browser, or brings forward the tab already showing it. */
  openBrowserPage(url: string, profileId?: string | null): void;
  updateBrowserPage(id: string, patch: Partial<Omit<BrowserPage, 'id'>>): void;
  removeBrowserPage(id: string): void;
  setBrowser(patch: Partial<State['browser']>): void;
}

// Only the primary window restores the saved layout; later windows start fresh instead of duplicating it.
export const windowIndex = Number(new URLSearchParams(location.search).get('w') ?? '0');

let lastSaved: string | null = null;
// Saved by the main process to ~/.switchboard/ui-state.json; localStorage is read once, to carry older state over.
const fileStorage = {
  getItem: (name: string): string | null => {
    try {
      return window.switchboard.loadState() ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (_name: string, value: string): void => {
    if (value === lastSaved) return;
    lastSaved = value;
    window.switchboard.saveState(value);
  },
  removeItem: (): void => {},
};

const withTab = (tabs: Tab[], id: string, f: (t: Tab) => Tab): Tab[] => tabs.map((t) => (t.id === id ? f(t) : t));

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      connection: { state: 'connecting' },
      groups: [],
      closed: [],
      scroll: {},
      drafts: {},
      composerHistory: [],
      order: [],
      finished: {},
      drag: null,
      services: [],
      sessions: {},
      tabs: [],
      activeTabId: null,
      prefs: DEFAULT_PREFS,
      wall: false,
      paletteOpen: false,
      settingsOpen: false,
      renamingSessionId: null,
      composerSessionId: null,
      changesSessionId: null,
      browser: { open: false, pages: [], activeId: null },
      notesSessionId: null,
      notes: {},
      dockTab: 'changes',
      broadcastTabIds: [],

      setConnection: (connection) => set({ connection }),

      setSessions: (list) => {
        const sessions = Object.fromEntries(list.map((s) => [s.id, s]));
        const tabs = prune(get().tabs, (id) => id in sessions);
        const activeTabId = tabs.some((t) => t.id === get().activeTabId) ? get().activeTabId : (tabs[0]?.id ?? null);
        const kept = get().order.filter((id) => id in sessions);
        const added = list.filter((x) => !kept.includes(x.id)).sort((a, b) => a.createdAt - b.createdAt).map((x) => x.id);
        set({ sessions, tabs, activeTabId, order: [...kept, ...added] });
        // The full list: notes of a terminal that closed while no window was open go now.
        void window.switchboard.notesPrune(list.map((x) => x.id));
      },

      upsertSession: (s) => {
        const order = get().order.includes(s.id) ? get().order : [...get().order, s.id];
        set({ sessions: { ...get().sessions, [s.id]: s }, order });
      },

      removeSession: (id) => {
        const { [id]: _gone, ...sessions } = get().sessions;
        const { [id]: _done, ...finished } = get().finished;
        const tabs = prune(get().tabs, (sid) => sid in sessions);
        const activeTabId = tabs.some((t) => t.id === get().activeTabId) ? get().activeTabId : (tabs.at(-1)?.id ?? null);
        const { [id]: _note, ...notes } = get().notes;
        set({ sessions, tabs, activeTabId, finished, notes, order: get().order.filter((x) => x !== id) });
        // A terminal's notes close with it.
        void window.switchboard.noteRemove(id);
      },

      show: (sessionId) => {
        const tab = get().tabs[0];
        if (!tab) {
          const t = makeTab(sessionId);
          return set({ tabs: [t], activeTabId: t.id, wall: false });
        }
        const p = paneOfSession(tab.root, sessionId);
        if (p) return set({ tabs: [{ ...tab, focusedPaneId: p.id }], activeTabId: tab.id, wall: false });
        set({ tabs: [{ ...tab, root: setSession(tab.root, tab.focusedPaneId, sessionId), zoomedPaneId: null }], activeTabId: tab.id, wall: false });
      },

      openBeside: (sessionId) => {
        const tab = get().tabs[0];
        const p = tab ? paneOfSession(tab.root, sessionId) : null;
        if (tab && p) return set({ tabs: [{ ...tab, focusedPaneId: p.id }], wall: false });
        get().splitFocused('row', sessionId);
      },

      setLayout: (root, focusSessionId) => {
        const all = panes(root);
        const focus = all.find((x) => x.sessionId === focusSessionId) ?? all[0]!;
        const tab = get().tabs[0];
        const t: Tab = { id: tab?.id ?? newId('tab'), root, focusedPaneId: focus.id, zoomedPaneId: null };
        set({ tabs: [t], activeTabId: t.id, wall: false });
      },

      dropOnPane: (paneId, sessionId, zone) => {
        const tab = get().tabs[0];
        if (!tab) return get().show(sessionId);
        const r = dropOn(tab.root, paneId, sessionId, zone);
        if (r) set({ tabs: [{ ...tab, root: r.root, focusedPaneId: r.paneId, zoomedPaneId: null }], wall: false });
      },

      takeOffScreen: (sessionId) => {
        const tab = get().tabs[0];
        const p = tab ? paneOfSession(tab.root, sessionId) : null;
        if (tab && p && panes(tab.root).length > 1) get().removePane(tab.id, p.id);
      },

      reorderSessions: (dragId, targetId, after) => set({ order: reorder(get().order, dragId, targetId, after) }),

      markFinished: (id, f) => set({ finished: { ...get().finished, [id]: f } }),

      clearFinished: (id) => {
        if (!(id in get().finished)) return;
        const { [id]: _seen, ...finished } = get().finished;
        set({ finished });
      },

      setDrag: (drag) => set({ drag }),

      setClosed: (closed) => set({ closed }),

      createGroup: (name) => {
        const taken = new Set(get().groups.map((g) => g.color));
        const color = SESSION_COLORS.find((c) => !taken.has(c)) ?? SESSION_COLORS[get().groups.length % SESSION_COLORS.length]!;
        const g: Group = { id: newId('group'), name: name ?? `Group ${get().groups.length + 1}`, color, collapsed: false };
        set({ groups: [...get().groups, g] });
        return g;
      },

      updateGroup: (id, patch) => set({ groups: get().groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }),

      removeGroup: (id) => set({ groups: get().groups.filter((g) => g.id !== id) }),

      setScroll: (id, linesUp) => {
        if ((get().scroll[id] ?? 0) === linesUp) return;
        const { [id]: _old, ...rest } = get().scroll;
        set({ scroll: linesUp > 0 ? { ...rest, [id]: linesUp } : rest });
      },

      setDraft: (id, text) => {
        const { [id]: _old, ...rest } = get().drafts;
        set({ drafts: text ? { ...rest, [id]: text } : rest });
      },

      pushComposerHistory: (text) => set({ composerHistory: [...get().composerHistory.filter((t) => t !== text), text].slice(-100) }),

      splitFocused: (dir, sessionId) => {
        const tab = get().tabs[0];
        if (!tab) return get().show(sessionId);
        const r = split(tab.root, tab.focusedPaneId, dir, sessionId);
        set({ tabs: [{ ...tab, root: r.root, focusedPaneId: r.pane.id, zoomedPaneId: null }], wall: false });
      },

      removePane: (tabId, paneId) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        const root = remove(tab.root, paneId);
        if (!root) return set({ tabs: [], activeTabId: null });
        const focus = tab.focusedPaneId === paneId ? panes(root)[0]!.id : tab.focusedPaneId;
        set({ tabs: withTab(get().tabs, tabId, (t) => ({ ...t, root, focusedPaneId: focus, zoomedPaneId: null })) });
      },

      focusPane: (tabId, paneId) =>
        set({ tabs: withTab(get().tabs, tabId, (t) => ({ ...t, focusedPaneId: paneId })), activeTabId: tabId }),

      focusPaneIndex: (i) => {
        const tab = get().tabs[0];
        const p = tab ? panes(tab.root)[i] : undefined;
        if (tab && p) set({ tabs: [{ ...tab, focusedPaneId: p.id }], wall: false });
      },

      cycleTerminal: (step) => {
        const list = Object.values(get().sessions).sort((a, b) => a.createdAt - b.createdAt);
        if (list.length === 0) return;
        const current = focusedSessionId(get());
        const i = Math.max(0, list.findIndex((x) => x.id === current));
        get().show(list[(i + step + list.length) % list.length]!.id);
      },

      moveFocus: (dir) => {
        const tab = get().tabs[0];
        if (!tab) return;
        const next = neighbor(tab.root, tab.focusedPaneId, dir);
        if (next) get().focusPane(tab.id, next);
      },

      toggleZoom: () => {
        const tab = get().tabs[0];
        if (tab) set({ tabs: [{ ...tab, zoomedPaneId: tab.zoomedPaneId ? null : tab.focusedPaneId }] });
      },

      resizeSplit: (tabId, splitId, ratio) =>
        set({ tabs: withTab(get().tabs, tabId, (t) => ({ ...t, root: setRatio(t.root, splitId, ratio) })) }),

      toggleBroadcast: () => {
        const { broadcastTabIds, activeTabId } = get();
        if (!activeTabId) return;
        set({
          broadcastTabIds: broadcastTabIds.includes(activeTabId)
            ? broadcastTabIds.filter((id) => id !== activeTabId)
            : [...broadcastTabIds, activeTabId],
        });
      },

      addService: (svc) => {
        const s: Service = { ...svc, id: newId('svc') };
        set({ services: [...get().services, s] });
        return s;
      },
      removeService: (id) => set({ services: get().services.filter((s) => s.id !== id) }),
      bindService: (id, sessionId) =>
        set({ services: get().services.map((s) => (s.id === id ? { ...s, sessionId } : s)) }),

      setPrefs: (p) => set({ prefs: { ...get().prefs, ...p } }),
      setUi: (p) => set(p),
      setNote: (id, text, remote) => {
        const { [id]: _old, ...rest } = get().notes;
        set({ notes: text ? { ...rest, [id]: text } : rest });
        if (!remote) void window.switchboard.noteSet(id, text);
      },
      setNotes: (notes) => set({ notes }),
      openBrowserPage: (url, profileId) => {
        const { browser, prefs } = get();
        const profile = profileFor(prefs, profileId ?? prefs.browserProfile).id;
        const same = browser.pages.find((p) => p.url === url && p.profileId === profile);
        if (same) return set({ browser: { ...browser, open: true, activeId: same.id }, dockTab: 'browser' });
        const page: BrowserPage = { id: crypto.randomUUID(), url, profileId: profile, title: '' };
        let pages = [...browser.pages, page];
        // Past the cap, the oldest tab you aren't looking at makes room.
        if (pages.length > MAX_PAGES) pages = pages.filter((p) => p.id !== pages.find((x) => x.id !== browser.activeId)?.id);
        set({ browser: { open: true, pages, activeId: page.id }, dockTab: 'browser' });
      },
      updateBrowserPage: (id, patch) => {
        const { browser } = get();
        set({ browser: { ...browser, pages: browser.pages.map((p) => (p.id === id ? { ...p, ...patch } : p)) } });
      },
      removeBrowserPage: (id) => {
        const { browser } = get();
        const i = browser.pages.findIndex((p) => p.id === id);
        const pages = browser.pages.filter((p) => p.id !== id);
        const activeId = browser.activeId === id ? (pages[Math.min(i, pages.length - 1)]?.id ?? null) : browser.activeId;
        set({ browser: { open: pages.length > 0 && browser.open, pages, activeId } });
      },
      setBrowser: (patch) => set({ browser: { ...get().browser, ...patch } }),
    }),
    {
      name: 'sb:layout',
      storage: createJSONStorage(() => fileStorage),
      partialize: (s) => ({
        tabs: windowIndex === 0 ? s.tabs : [],
        activeTabId: s.activeTabId,
        prefs: s.prefs,
        services: s.services,
        order: s.order,
        groups: s.groups,
        wall: s.wall,
        changesSessionId: s.changesSessionId,
        notesSessionId: s.notesSessionId,
        dockTab: s.dockTab,
        // Pages of a forgetful profile are not written down anywhere.
        browser: (() => {
          const pages = windowIndex === 0 ? s.browser.pages.filter((p) => profileFor(s.prefs, p.profileId).persist) : [];
          return { open: s.browser.open && pages.length > 0, pages, activeId: pages.some((p) => p.id === s.browser.activeId) ? s.browser.activeId : (pages[0]?.id ?? null) };
        })(),
        scroll: s.scroll,
        drafts: s.drafts,
        composerHistory: s.composerHistory,
      }),
      // Prefs added later fall back to defaults; old layouts with several tabs keep the one on screen; a second
      // window starts fresh rather than duplicating the first.
      merge: (saved, current) => {
        const p = (saved ?? {}) as Partial<State>;
        const keep = windowIndex === 0 ? (p.tabs?.find((t) => t.id === p.activeTabId) ?? p.tabs?.[0]) : undefined;
        return {
          ...current,
          ...p,
          tabs: keep ? [keep] : [],
          activeTabId: keep?.id ?? null,
          wall: windowIndex === 0 ? (p.wall ?? false) : false,
          changesSessionId: windowIndex === 0 ? (p.changesSessionId ?? null) : null,
          notesSessionId: windowIndex === 0 ? (p.notesSessionId ?? null) : null,
          notes: {},
          browser: windowIndex === 0 ? savedBrowser(p.browser) : current.browser,
          prefs: { ...current.prefs, ...(p.prefs ?? {}) },
        };
      },
    },
  ),
);

export function activeTab(s: State): Tab | null {
  return s.tabs.find((t) => t.id === s.activeTabId) ?? null;
}

export function focusedSessionId(s: State): string | null {
  const t = activeTab(s);
  return t ? (findPane(t.root, t.focusedPaneId)?.sessionId ?? null) : null;
}

export function shownSessionIds(s: State): Set<string> {
  return new Set(s.tabs.flatMap((t) => panes(t.root).map((p) => p.sessionId)));
}

/** The group a terminal belongs to, if that group still exists. */
export function groupOf(s: { workspaceId: string | null } | undefined, groups: Group[]): Group | null {
  return (s?.workspaceId && groups.find((g) => g.id === s.workspaceId)) || null;
}
