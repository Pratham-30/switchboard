import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, session, shell, type Session, type WebContents, type WebPreferences } from 'electron';
import {
  BUILTIN_PROFILES,
  cleanExternal,
  cleanProfile,
  DEFAULT_EXTERNAL,
  externalArgs,
  isThirdParty,
  partitionFor,
  profileIdOf,
  userAgentFor,
  type BrowserProfile,
  type ExternalBrowser,
  type InstalledBrowser,
} from '../shared/browser';

const KNOWN: Array<{ name: string; support: string | null }> = [
  { name: 'Google Chrome', support: 'Google/Chrome' },
  { name: 'Google Chrome Beta', support: 'Google/Chrome Beta' },
  { name: 'Google Chrome Canary', support: 'Google/Chrome Canary' },
  { name: 'Chromium', support: 'Chromium' },
  { name: 'Brave Browser', support: 'BraveSoftware/Brave-Browser' },
  { name: 'Microsoft Edge', support: 'Microsoft Edge' },
  { name: 'Vivaldi', support: 'Vivaldi' },
  { name: 'Arc', support: null },
  { name: 'Firefox', support: null },
  { name: 'Safari', support: null },
];

// Granted without asking: harmless, and pages break without them.
const ALWAYS = new Set(['clipboard-sanitized-write', 'fullscreen', 'pointerLock']);
const LABEL: Record<string, string> = {
  media: 'your camera or microphone',
  geolocation: 'your location',
  notifications: 'to show notifications',
  'clipboard-read': 'to read your clipboard',
  'display-capture': 'to record your screen',
  midi: 'MIDI devices',
  midiSysex: 'MIDI devices',
  openExternal: 'to open another app',
};

let profiles = new Map(BUILTIN_PROFILES.map((p) => [p.id, p]));
let external: ExternalBrowser = DEFAULT_EXTERNAL;
const sessionProfile = new WeakMap<Session, string>();
const sessions: Session[] = [];
const e2eExternal: string[] = [];
if (process.env.SWITCHBOARD_E2E) (globalThis as Record<string, unknown>).__sbExternal = e2eExternal;

const profileOf = (ses: Session): BrowserProfile | undefined => profiles.get(sessionProfile.get(ses) ?? '');

/** The renderer's profiles and external-browser choice; it is the editor, this side enforces them. */
export function setBrowserConfig(raw: unknown): void {
  const r = (raw ?? {}) as { profiles?: unknown; external?: unknown };
  const list = (Array.isArray(r.profiles) ? r.profiles : []).map(cleanProfile).filter((p): p is BrowserProfile => p !== null);
  profiles = new Map([...BUILTIN_PROFILES, ...list].map((p) => [p.id, p]));
  external = cleanExternal(r.external);
  for (const ses of sessions) {
    const p = profileOf(ses);
    if (p) ses.setUserAgent(userAgentFor(p, app.userAgentFallback));
  }
}

function stripHeader(headers: Record<string, string | string[]>, name: string): Record<string, string | string[]> {
  const out = { ...headers };
  for (const k of Object.keys(out)) if (k.toLowerCase() === name) delete out[k];
  return out;
}

function pageUrl(d: { webContents?: WebContents; referrer: string }): string {
  return d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : d.referrer;
}

function configureSession(partition: string, profileId: string): void {
  const ses = session.fromPartition(partition);
  if (sessionProfile.has(ses)) return;
  sessionProfile.set(ses, profileId);
  sessions.push(ses);
  const p = profileOf(ses);
  if (p) ses.setUserAgent(userAgentFor(p, app.userAgentFallback));

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (ALWAYS.has(permission)) return callback(true);
    const mode = profileOf(ses)?.permissions ?? 'block';
    if (mode !== 'ask') return callback(mode === 'allow');
    let host = 'This page';
    try {
      host = new URL(details.requestingUrl || wc.getURL()).host || host;
    } catch {
      // keep the generic name
    }
    const owner = BrowserWindow.fromWebContents(wc.hostWebContents ?? wc);
    const ask = { type: 'question' as const, message: `${host} wants ${LABEL[permission] ?? permission}.`, buttons: ['Block', 'Allow'], defaultId: 0, cancelId: 0 };
    void (owner ? dialog.showMessageBox(owner, ask) : dialog.showMessageBox(ask)).then((r) => callback(r.response === 1));
  });
  ses.setPermissionCheckHandler((_wc, permission) => ALWAYS.has(permission) || profileOf(ses)?.permissions === 'allow');

  // Third-party cookies go out and come in as headers; dropping both keeps other sites from tracking across pages.
  ses.webRequest.onBeforeSendHeaders((d, callback) => {
    if (d.resourceType !== 'mainFrame' && profileOf(ses)?.blockThirdPartyCookies && isThirdParty(d.url, pageUrl(d))) {
      return callback({ requestHeaders: stripHeader(d.requestHeaders, 'cookie') as Record<string, string> });
    }
    callback({});
  });
  ses.webRequest.onHeadersReceived((d, callback) => {
    if (d.resourceType !== 'mainFrame' && d.responseHeaders && profileOf(ses)?.blockThirdPartyCookies && isThirdParty(d.url, pageUrl(d))) {
      return callback({ responseHeaders: stripHeader(d.responseHeaders, 'set-cookie') as Record<string, string[]> });
    }
    callback({});
  });
}

/** Checks a <webview> before it attaches: a known profile's partition, a web address, and no way into Node. */
export function guardWebview(prefs: WebPreferences, params: Record<string, string>): boolean {
  const id = profileIdOf(params.partition ?? '');
  const p = id ? profiles.get(id) : undefined;
  if (!p || !/^(https?:\/\/|about:blank$)/i.test(params.src ?? '')) return false;
  const loose = prefs as WebPreferences & { preloadURL?: string };
  delete loose.preload;
  delete loose.preloadURL;
  Object.assign(prefs, {
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: p.webSecurity,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false,
    javascript: p.javascript,
    images: p.images,
  } satisfies WebPreferences);
  configureSession(params.partition!, p.id);
  return true;
}

/** Every page in the built-in browser: popups become tabs, and it only ever navigates to web addresses. */
export function setupGuest(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) wc.hostWebContents?.send('sb:browser-open', { url, profileId: sessionProfile.get(wc.session) ?? null });
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!/^(https?:|about:|blob:)/i.test(url)) e.preventDefault();
  });
  if (profileOf(wc.session)?.disableCache) {
    try {
      wc.debugger.attach('1.3');
      void wc.debugger.sendCommand('Network.enable').then(() => wc.debugger.sendCommand('Network.setCacheDisabled', { cacheDisabled: true }));
    } catch {
      // DevTools may already hold the page; it has its own cache switch.
    }
  }
}

/** Forgets a profile's cookies, storage and cache: this run's only, or what it keeps on disk too. */
export async function clearProfile(profileId: unknown, scope: 'all' | 'memory'): Promise<void> {
  if (typeof profileId !== 'string' || !profileIdOf(`sb-${profileId}`)) return;
  for (const persist of scope === 'all' ? [true, false] : [false]) {
    const ses = session.fromPartition(partitionFor({ id: profileId, persist }));
    await ses.clearStorageData();
    await ses.clearCache();
  }
}

function appPath(name: string): string | null {
  for (const dir of ['/Applications', join(homedir(), 'Applications')]) {
    const p = join(dir, `${name}.app`);
    if (existsSync(p)) return p;
  }
  return null;
}

function chromiumProfiles(support: string): Array<{ dir: string; name: string }> {
  const file = join(homedir(), 'Library/Application Support', support, 'Local State');
  try {
    if (statSync(file).size > 20 * 1024 * 1024) return [];
    const cache = (JSON.parse(readFileSync(file, 'utf8')) as { profile?: { info_cache?: Record<string, { name?: unknown }> } }).profile?.info_cache ?? {};
    return Object.entries(cache)
      .map(([dir, v]) => ({ dir, name: typeof v.name === 'string' && v.name ? v.name : dir }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export function installedBrowsers(): InstalledBrowser[] {
  return KNOWN.filter((b) => appPath(b.name)).map((b) => ({
    name: b.name,
    chromium: b.support !== null,
    profiles: b.support ? chromiumProfiles(b.support) : [],
  }));
}

/** Opens a web address outside: in the chosen browser, with its profile and switches, or the system default. */
export function openOutside(url: unknown): void {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
  if (process.env.SWITCHBOARD_E2E) {
    e2eExternal.push(url);
    return;
  }
  const known = external.app ? KNOWN.find((b) => b.name === external.app) : undefined;
  const path = known ? appPath(known.name) : null;
  if (!known || !path) {
    void shell.openExternal(url);
    return;
  }
  execFile('open', externalArgs(url, external, path, known.support !== null, homedir()), (err) => {
    if (err) void shell.openExternal(url);
  });
}
