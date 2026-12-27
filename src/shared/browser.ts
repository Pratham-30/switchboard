export type PermissionMode = 'ask' | 'allow' | 'block';
export type UserAgentKind = 'default' | 'iphone' | 'android' | 'custom';
export type SearchEngine = 'google' | 'duckduckgo';

/** A kind of browser: its own cookies and logins, and the switches it runs with. */
export interface BrowserProfile {
  id: string;
  name: string;
  builtin: boolean;
  /** Keep cookies and logins between launches; off forgets them when its pages close. */
  persist: boolean;
  javascript: boolean;
  images: boolean;
  /** Off drops CORS and the same-origin rule, so a page can call any API; its pages can then read other sites. */
  webSecurity: boolean;
  blockThirdPartyCookies: boolean;
  /** Camera, microphone, location, notifications and the like. */
  permissions: PermissionMode;
  devtools: boolean;
  disableCache: boolean;
  userAgent: UserAgentKind;
  customUserAgent: string;
}

/** Where links go outside the built-in browser: an installed browser (null is the system default), and for Chromium
 *  browsers which of its profiles and what extra command-line switches. */
export interface ExternalBrowser {
  app: string | null;
  profile: string | null;
  flags: string;
}

export interface InstalledBrowser {
  name: string;
  chromium: boolean;
  profiles: Array<{ dir: string; name: string }>;
}

const base: Omit<BrowserProfile, 'id' | 'name'> = {
  builtin: true,
  persist: true,
  javascript: true,
  images: true,
  webSecurity: true,
  blockThirdPartyCookies: false,
  permissions: 'ask',
  devtools: false,
  disableCache: false,
  userAgent: 'default',
  customUserAgent: '',
};

export const BUILTIN_PROFILES: BrowserProfile[] = [
  { ...base, id: 'normal', name: 'Normal' },
  { ...base, id: 'secure', name: 'Secure', persist: false, blockThirdPartyCookies: true, permissions: 'block' },
  { ...base, id: 'developer', name: 'Developer', devtools: true, disableCache: true },
];

export const DEFAULT_EXTERNAL: ExternalBrowser = { app: null, profile: null, flags: '' };

export const SEARCH_URL: Record<SearchEngine, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
};

export const USER_AGENTS: Record<'iphone' | 'android', string> = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
};

const ID_RE = /^[a-z0-9-]{1,40}$/;

export function partitionFor(p: Pick<BrowserProfile, 'id' | 'persist'>): string {
  return `${p.persist ? 'persist:' : ''}sb-${p.id}`;
}

export function profileIdOf(partition: string): string | null {
  const m = /^(?:persist:)?sb-([a-z0-9-]{1,40})$/.exec(partition);
  return m ? m[1]! : null;
}

/** What the address bar was given, as a URL to load: a web address as typed, a bare host, or else a search. */
export function toUrl(input: string, search: SearchEngine): string {
  const text = input.trim();
  if (!text) return 'about:blank';
  if (/^https?:\/\/\S+$/i.test(text) || text === 'about:blank') return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(text)) return `http://${text}`;
  if (/^[^\s/:?#]+\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(text)) return `https://${text}`;
  return `${SEARCH_URL[search]}${encodeURIComponent(text)}`;
}

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'ne', 'or', 'gen']);

/** The site a host belongs to (example.co.uk for a.b.example.co.uk); an IP address or a bare name is its own site. */
export function siteOf(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') || h.includes(':') || /^\d+(\.\d+){3}$/.test(h)) return h;
  const labels = h.split('.');
  const n = labels.length >= 3 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-n).join('.');
}

/** Whether a request goes to a different site from the page that made it. */
export function isThirdParty(requestUrl: string, pageUrl: string): boolean {
  try {
    const a = new URL(requestUrl);
    const b = new URL(pageUrl);
    if (!/^https?:$/.test(a.protocol) || !/^https?:$/.test(b.protocol)) return false;
    return siteOf(a.hostname) !== siteOf(b.hostname);
  } catch {
    return false;
  }
}

/** Electron's user agent names Electron and the app, which some sites refuse; without them it reads as Chrome. */
export function cleanUserAgent(ua: string): string {
  return ua.replace(/\s(?:Electron|switchboard|Switchboard)\/\S+/g, '');
}

export function userAgentFor(p: Pick<BrowserProfile, 'userAgent' | 'customUserAgent'>, fallback: string): string {
  if (p.userAgent === 'iphone' || p.userAgent === 'android') return USER_AGENTS[p.userAgent];
  if (p.userAgent === 'custom' && p.customUserAgent.trim()) return p.customUserAgent.trim();
  return cleanUserAgent(fallback);
}

/** Command-line switches as typed, split like a shell would split them, quotes included; nothing is expanded. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let started = false;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) out.push(cur);
      cur = '';
      started = false;
    } else {
      cur += ch;
      started = true;
    }
  }
  if (started) out.push(cur);
  return out;
}

/** The arguments for macOS `open`. A Chromium browser starts through -n, the only way its switches reach it while it
 *  is already running; a chosen profile and the same switches then join that profile's open browser.
 *  No shell sees the switches, so a leading ~ (as in --user-data-dir=~/chrome-dev) is expanded here. */
export function externalArgs(url: string, cfg: ExternalBrowser, path: string, chromium: boolean, home: string): string[] {
  if (!chromium) return ['-a', path, url];
  const flags = splitArgs(cfg.flags).map((a) => a.replace(/^(--[\w-]+=)?~(?=\/|$)/, (_m, key: string | undefined) => `${key ?? ''}${home}`));
  return ['-na', path, '--args', ...(cfg.profile ? [`--profile-directory=${cfg.profile}`] : []), ...flags, url];
}

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

/** A profile from untrusted input: unknown fields dropped, every value checked, the rest from the defaults. */
export function cleanProfile(raw: unknown): BrowserProfile | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
  const d = BUILTIN_PROFILES.find((p) => p.id === r.id) ?? { ...base, id: r.id, name: r.id, builtin: false };
  return {
    id: r.id,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 40) : d.name,
    builtin: BUILTIN_PROFILES.some((p) => p.id === r.id),
    persist: bool(r.persist, d.persist),
    javascript: bool(r.javascript, d.javascript),
    images: bool(r.images, d.images),
    webSecurity: bool(r.webSecurity, d.webSecurity),
    blockThirdPartyCookies: bool(r.blockThirdPartyCookies, d.blockThirdPartyCookies),
    permissions: r.permissions === 'allow' || r.permissions === 'block' || r.permissions === 'ask' ? r.permissions : d.permissions,
    devtools: bool(r.devtools, d.devtools),
    disableCache: bool(r.disableCache, d.disableCache),
    userAgent: ['default', 'iphone', 'android', 'custom'].includes(r.userAgent as string) ? (r.userAgent as UserAgentKind) : d.userAgent,
    customUserAgent: typeof r.customUserAgent === 'string' ? r.customUserAgent.slice(0, 500) : '',
  };
}

export function cleanExternal(raw: unknown): ExternalBrowser {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    app: typeof r.app === 'string' && r.app ? r.app.slice(0, 80) : null,
    profile: typeof r.profile === 'string' && r.profile ? r.profile.slice(0, 120) : null,
    flags: typeof r.flags === 'string' ? r.flags.slice(0, 2000) : '',
  };
}
