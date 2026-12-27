import { useEffect, useState } from 'react';
import { pool } from '../lib/terminals';
import { activeTab, profilesOf, UI_SCALE_PX, useStore } from '../state/store';
import { browserShown, openLink } from '../state/actions';
import { dockTrack } from '../lib/dock';
import { Dock } from './Dock';
import { XTERM_THEMES } from '../theme/themes';
import { paneOfSession, panes } from '../state/layout';
import { TooltipHost } from './Overlay';
import { Palette } from './Palette';
import { Settings } from './Settings';
import { Sidebar } from './Sidebar';
import { Splash } from './Splash';
import { TabView } from './SplitView';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import { Wall } from './Wall';

export function App() {
  const prefs = useStore((s) => s.prefs);
  const connection = useStore((s) => s.connection);
  const tab = useStore(activeTab);
  const wall = useStore((s) => s.wall);
  const changesId = useStore((s) => s.changesSessionId);
  const notesId = useStore((s) => s.notesSessionId);
  const browserOn = useStore(browserShown);
  const [browserReady, setBrowserReady] = useState(false);
  const dockOpen = changesId !== null || notesId !== null || (browserOn && browserReady);

  useEffect(() => {
    void window.switchboard.notes().then((all) => useStore.getState().setNotes(all));
    return window.switchboard.onNoteChanged(({ id, text }) => useStore.getState().setNote(id, text, true));
  }, []);

  // Main enforces the profiles; no page loads until it has them, or a custom profile's page would be refused.
  useEffect(() => {
    let alive = true;
    void window.switchboard.browserConfig({ profiles: profilesOf(prefs), external: prefs.externalBrowser }).then(() => alive && setBrowserReady(true));
    return () => {
      alive = false;
    };
  }, [prefs.browserProfiles, prefs.externalBrowser]);
  useEffect(
    () =>
      window.switchboard.onBrowserOpen(({ url, profileId }) => {
        if (useStore.getState().prefs.browserEnabled) useStore.getState().openBrowserPage(url, profileId);
        else void window.switchboard.openExternal(url);
      }),
    [],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    pool.setTheme(XTERM_THEMES[prefs.theme]);
  }, [prefs.theme]);
  useEffect(() => pool.setFontSize(prefs.fontSize), [prefs.fontSize]);
  useEffect(() => pool.setOptionIsMeta(prefs.optionIsMeta), [prefs.optionIsMeta]);
  useEffect(() => pool.setCursor(prefs.cursorStyle, prefs.cursorBlink), [prefs.cursorStyle, prefs.cursorBlink]);
  useEffect(() => {
    document.documentElement.style.fontSize = `${UI_SCALE_PX[prefs.uiScale]}px`;
  }, [prefs.uiScale]);
  useEffect(() => {
    document.documentElement.dataset.scanlines = prefs.scanlines ? 'on' : 'off';
  }, [prefs.scanlines]);
  useEffect(() => {
    pool.setScrollMemory({
      get: (id) => useStore.getState().scroll[id] ?? 0,
      set: (id, linesUp) => useStore.getState().setScroll(id, linesUp),
    });
    pool.setLinkOpener(openLink);
    pool.setRouter((id) => {
      const s = useStore.getState();
      const t = s.tabs.find((x) => s.broadcastTabIds.includes(x.id) && paneOfSession(x.root, id));
      return t ? panes(t.root).map((p) => p.sessionId) : [id];
    });
  }, []);

  const ready = connection.state === 'live' && tab !== null;
  return (
    <div className="app">
      <TitleBar />
      <div
        className="body"
        style={{
          gridTemplateColumns: [
            prefs.sidebar ? `${prefs.sidebarWidth}px` : '',
            'minmax(0, 1fr)',
            dockOpen ? dockTrack(prefs.dockWidth, prefs.sidebar ? prefs.sidebarWidth : 0) : '',
          ].join(' '),
        }}
      >
        {prefs.sidebar ? <Sidebar /> : null}
        <main className="stage">
          {wall ? <Wall /> : tab ? <TabView key={tab.id} tab={tab} /> : null}
          {!ready && !wall ? <Splash /> : null}
        </main>
        {dockOpen ? <Dock browserReady={browserReady} /> : null}
      </div>
      <StatusBar />
      <Palette />
      <Settings />
      <TooltipHost />
    </div>
  );
}
