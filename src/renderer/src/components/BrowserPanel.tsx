import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { partitionFor, toUrl, type BrowserProfile } from '../../../shared/browser';
import { profileFor, profilesOf, useStore, type BrowserPage } from '../state/store';
import { ToolButton } from './Icon';

/** The parts of Electron's <webview> element this panel drives. */
interface Webview extends HTMLElement {
  loadURL(url: string): Promise<void>;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  openDevTools(): void;
  closeDevTools(): void;
  isDevToolsOpened(): boolean;
}

interface NavState {
  ready: boolean;
  loading: boolean;
  back: boolean;
  forward: boolean;
  error: string | null;
}

const IDLE: NavState = { ready: false, loading: true, back: false, forward: false, error: null };
const shownUrl = (url: string) => (url === 'about:blank' ? '' : url);

function labelOf(page: BrowserPage): string {
  if (page.title) return page.title;
  if (page.url === 'about:blank') return 'New page';
  try {
    return new URL(page.url).host;
  } catch {
    return page.url;
  }
}

/** Forgets a forgetful profile once its last page is gone, as its name promises. */
function closePage(page: BrowserPage): void {
  const s = useStore.getState();
  s.removeBrowserPage(page.id);
  const profile = profileFor(s.prefs, page.profileId);
  if (!profile.persist && !useStore.getState().browser.pages.some((p) => p.profileId === profile.id)) {
    void window.switchboard.browserClear(profile.id, 'memory');
  }
}

export function BrowserPanel() {
  const browser = useStore((s) => s.browser);
  const prefs = useStore((s) => s.prefs);
  const profiles = profilesOf(prefs);
  const active = browser.pages.find((p) => p.id === browser.activeId) ?? browser.pages[0] ?? null;
  const views = useRef(new Map<string, Webview>());
  const [nav, setNav] = useState<Record<string, NavState>>({});
  const [draft, setDraft] = useState<string | null>(null);
  const address = useRef<HTMLInputElement>(null);
  const state = active ? (nav[active.id] ?? IDLE) : IDLE;
  const view = active ? views.current.get(active.id) : undefined;
  const can = (fn: (v: Webview) => void) => () => {
    try {
      if (view && state.ready) fn(view);
    } catch {
      // The page is between loads; the next click works.
    }
  };

  // A new blank page is for typing an address into.
  useEffect(() => {
    if (active?.url === 'about:blank') address.current?.focus();
  }, [active?.id]);
  useEffect(() => setDraft(null), [active?.id, active?.url]);

  const go = (text: string) => {
    if (!active) return;
    const url = toUrl(text, prefs.browserSearch);
    setDraft(null);
    address.current?.blur();
    const v = views.current.get(active.id);
    if (v && nav[active.id]?.ready) void v.loadURL(url).catch(() => undefined);
    useStore.getState().updateBrowserPage(active.id, { url });
  };

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.metaKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      address.current?.select();
    }
  };

  return (
    <section className="browser" aria-label="Browser" onKeyDown={onKey}>
      <div className="browser-head">
        <span className="changes-title">BROWSER</span>
        <div className="browser-tabs" role="tablist">
          {browser.pages.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={p.id === active?.id}
              className={`browser-tab${p.id === active?.id ? ' on' : ''}`}
              data-tip={`${labelOf(p)} · ${profileFor(prefs, p.profileId).name}`}
              onClick={() => useStore.getState().setBrowser({ activeId: p.id })}
              onAuxClick={(e) => e.button === 1 && closePage(p)}
            >
              <span className="browser-tab-label">{labelOf(p)}</span>
              <i role="button" aria-label="Close page" className="dock-x" onClick={(e) => (e.stopPropagation(), closePage(p))}>
                ×
              </i>
            </button>
          ))}
        </div>
        <ToolButton icon="plus" tip="New page" onClick={() => useStore.getState().openBrowserPage('about:blank')} />
        <ToolButton icon="close" tip="Hide the browser (its pages are kept)" keys="⌥⌘B" onClick={() => useStore.getState().setBrowser({ open: false })} />
      </div>

      <div className="browser-bar">
        <ToolButton icon="back" tip="Back" onClick={can((v) => v.goBack())} />
        <ToolButton icon="forward" tip="Forward" onClick={can((v) => v.goForward())} />
        <ToolButton icon={state.loading ? 'close' : 'restart'} tip={state.loading ? 'Stop loading' : 'Reload'} onClick={can((v) => (state.loading ? v.stop() : v.reload()))} />
        <form
          className="browser-address"
          onSubmit={(e) => {
            e.preventDefault();
            go(draft ?? active?.url ?? '');
          }}
        >
          <input
            ref={address}
            aria-label="Address"
            spellCheck={false}
            placeholder="Search or type a web address"
            value={draft ?? shownUrl(active?.url ?? '')}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setDraft(null);
                e.currentTarget.blur();
              }
            }}
          />
        </form>
        {active ? (
          <select
            className={`browser-profile${profileFor(prefs, active.profileId).webSecurity ? '' : ' unsafe'}`}
            aria-label="Profile"
            data-tip={
              profileFor(prefs, active.profileId).webSecurity
                ? 'Which profile this page runs in: each keeps its own logins and cookies'
                : 'Web security is off in this profile: no CORS, no same-origin rule'
            }
            value={profileFor(prefs, active.profileId).id}
            onChange={(e) => useStore.getState().updateBrowserPage(active.id, { profileId: e.target.value, title: '' })}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : null}
        <ToolButton icon="devtools" tip="DevTools for this page" onClick={can((v) => (v.isDevToolsOpened() ? v.closeDevTools() : v.openDevTools()))} />
        <ToolButton
          icon="external"
          tip="Open in your outside browser (Settings → Browser picks which, and how)"
          onClick={() => active && active.url !== 'about:blank' && void window.switchboard.openExternal(active.url)}
        />
      </div>

      <div className="browser-views">
        {browser.pages.map((p) => {
          const profile = profileFor(prefs, p.profileId);
          return (
            <PageView
              // A new profile, or JavaScript or images switched, needs a fresh page: Chromium fixes them at creation.
              key={`${p.id}|${partitionFor(profile)}|${profile.javascript}|${profile.images}|${profile.webSecurity}`}
              page={p}
              profile={profile}
              active={p.id === active?.id}
              onView={(v) => (v ? views.current.set(p.id, v) : views.current.delete(p.id))}
              onNav={(patch) => setNav((n) => ({ ...n, [p.id]: { ...(n[p.id] ?? IDLE), ...patch } }))}
            />
          );
        })}
        {active && state.error ? (
          <div className="browser-error">
            <b>Couldn’t open this page</b>
            <span>{state.error}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function PageView({
  page,
  profile,
  active,
  onView,
  onNav,
}: {
  page: BrowserPage;
  profile: BrowserProfile;
  active: boolean;
  onView: (v: Webview | null) => void;
  onNav: (patch: Partial<NavState>) => void;
}) {
  const ref = useRef<Webview>(null);
  // Only the first address goes in as src; later ones load through the element, or React would reload on every move.
  const [src] = useState(page.url);
  const devtoolsOnce = useRef(profile.devtools);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    onView(v);
    onNav(IDLE);
    const { updateBrowserPage } = useStore.getState();
    const history = () => onNav({ back: v.canGoBack(), forward: v.canGoForward() });
    const handlers: Record<string, (e: Event & Record<string, unknown>) => void> = {
      'dom-ready': () => {
        onNav({ ready: true });
        history();
        if (devtoolsOnce.current) {
          devtoolsOnce.current = false;
          v.openDevTools();
        }
      },
      'did-start-loading': () => onNav({ loading: true, error: null }),
      'did-stop-loading': () => (onNav({ loading: false }), history()),
      'did-navigate': (e) => (updateBrowserPage(page.id, { url: e.url as string }), history()),
      'did-navigate-in-page': (e) => {
        if (e.isMainFrame) updateBrowserPage(page.id, { url: e.url as string });
        history();
      },
      'page-title-updated': (e) => updateBrowserPage(page.id, { title: String(e.title ?? '').slice(0, 200) }),
      'did-fail-load': (e) => {
        // -3 is a load the user or a redirect replaced, not a failure.
        if (e.isMainFrame && e.errorCode !== -3) onNav({ loading: false, error: `${e.errorDescription || 'Failed'} · ${e.validatedURL as string}` });
      },
    };
    for (const [name, fn] of Object.entries(handlers)) v.addEventListener(name, fn as EventListener);
    return () => {
      for (const [name, fn] of Object.entries(handlers)) v.removeEventListener(name, fn as EventListener);
      onView(null);
    };
  }, []);

  return (
    <div className={`browser-view${active ? '' : ' browser-view-off'}`} data-page={page.id}>
      <webview ref={ref as never} src={src} partition={partitionFor(profile)} {...({ allowpopups: 'true' } as object)} />
    </div>
  );
}
