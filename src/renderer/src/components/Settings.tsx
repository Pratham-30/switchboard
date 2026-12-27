import { useEffect, useState, type ReactNode } from 'react';
import type { ClaudeStatus } from '../../../preload/api';
import { BUILTIN_PROFILES, type BrowserProfile, type InstalledBrowser, type PermissionMode, type UserAgentKind } from '../../../shared/browser';
import { allCommands } from '../lib/commands';
import { PRESET_LABEL, PRESETS } from '../state/layout';
import { DEFAULT_PREFS, profilesOf, useStore, type Prefs, type UiScale } from '../state/store';
import { THEME_LABEL, THEMES, XTERM_THEMES, type ThemeName } from '../theme/themes';
import { applyLayout } from '../state/actions';
import { Icon } from './Icon';

const PRESET_SHORT: Record<(typeof PRESETS)[number], string> = {
  single: 'One',
  columns: 'Side by side',
  rows: 'Stacked',
  mainSide: 'Big + two',
  grid: 'Four',
};

const UI_SCALES: Array<[UiScale, string]> = [
  ['compact', 'Compact'],
  ['comfortable', 'Comfortable'],
  ['large', 'Large'],
];

export function Settings() {
  const open = useStore((s) => s.settingsOpen);
  const prefs = useStore((s) => s.prefs);
  const close = () => useStore.getState().setUi({ settingsOpen: false });
  const set = (p: Partial<Prefs>) => useStore.getState().setPrefs(p);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  return (
    <div className="settings-backdrop" onMouseDown={close}>
      <div className="settings" role="dialog" aria-label="Settings" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <h2>SETTINGS</h2>
          <span className="spacer" />
          <button type="button" className="settings-reset" data-tip="Every option back to its default" onClick={() => set(DEFAULT_PREFS)}>
            reset all
          </button>
          <button type="button" className="settings-close" data-tip="Close" data-keys="Esc" onClick={close}>
            done
          </button>
        </div>

        <Section title="Appearance">
          <div className="theme-cards">
            {THEMES.map((t) => (
              <ThemeCard key={t} name={t} on={prefs.theme === t} onPick={() => set({ theme: t })} />
            ))}
          </div>
          <Row label="Interface size" hint="Sidebar, toolbar and headers; terminal text has its own size">
            <Segmented options={UI_SCALES} value={prefs.uiScale} onPick={(uiScale) => set({ uiScale })} />
          </Row>
          <Row label="Terminal text size">
            <Stepper value={prefs.fontSize} unit="px" min={9} max={28} onChange={(fontSize) => set({ fontSize })} />
          </Row>
          <Row label="CRT scanlines" hint="Thin lines over the window chrome">
            <Toggle on={prefs.scanlines} onFlip={() => set({ scanlines: !prefs.scanlines })} />
          </Row>
        </Section>

        <Section title="Layout">
          <Row label="Arrange the screen" hint="Empty slots fill with your other terminals first">
            <span className="seg">
              {PRESETS.map((k) => (
                <button key={k} type="button" className="seg-icon" data-tip={PRESET_LABEL[k]} onClick={() => void applyLayout(k)}>
                  <Icon name={k} />
                  {PRESET_SHORT[k]}
                </button>
              ))}
            </span>
          </Row>
          <Row label="Terminal list" hint="The sidebar on the left">
            <Toggle on={prefs.sidebar} onFlip={() => set({ sidebar: !prefs.sidebar })} />
          </Row>
          <Row label="List width" hint="Or drag the list's right edge">
            <Stepper value={prefs.sidebarWidth} unit="px" step={20} min={220} max={520} onChange={(sidebarWidth) => set({ sidebarWidth })} />
          </Row>
        </Section>

        <Section title="Terminal">
          <Row label="Cursor">
            <Segmented
              options={[
                ['bar', 'Bar'],
                ['block', 'Block'],
                ['underline', 'Underline'],
              ]}
              value={prefs.cursorStyle}
              onPick={(cursorStyle) => set({ cursorStyle })}
            />
          </Row>
          <Row label="Blinking cursor">
            <Toggle on={prefs.cursorBlink} onFlip={() => set({ cursorBlink: !prefs.cursorBlink })} />
          </Row>
          <Row label="Option key sends Meta" hint="Off: Option+arrows jump words, like a text field">
            <Toggle on={prefs.optionIsMeta} onFlip={() => set({ optionIsMeta: !prefs.optionIsMeta })} />
          </Row>
        </Section>

        <Section title="Notifications">
          <Row label="When a long command finishes out of sight">
            <Toggle on={prefs.notifyLongCommands} onFlip={() => set({ notifyLongCommands: !prefs.notifyLongCommands })} />
          </Row>
          <Row label="Counts as long after">
            <Stepper value={prefs.notifyAfterSeconds} unit="s" min={1} max={600} onChange={(notifyAfterSeconds) => set({ notifyAfterSeconds })} />
          </Row>
          <Row label="When Claude needs you, or finishes a long turn">
            <Toggle on={prefs.notifyClaude} onFlip={() => set({ notifyClaude: !prefs.notifyClaude })} />
          </Row>
        </Section>

        <BrowserSection prefs={prefs} set={set} />

        <HostSection />

        <ClaudeSection />

        <Section title="Keyboard shortcuts">
          <div className="shortcuts">
            {allCommands()
              .filter((c) => c.keys)
              .map((c) => (
                <div key={c.id} className="shortcut">
                  <span>{c.title}</span>
                  <kbd>{c.keys}</kbd>
                </div>
              ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <span className="setting-label">
        {label}
        {hint ? <span className="setting-hint">{hint}</span> : null}
      </span>
      <span className="spacer" />
      {children}
    </div>
  );
}

function Toggle({ on, onFlip }: { on: boolean; onFlip: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`switch${on ? ' on' : ''}`} onClick={onFlip}>
      <i />
      <span>{on ? 'on' : 'off'}</span>
    </button>
  );
}

function Segmented<T extends string>({ options, value, onPick }: { options: Array<[T, string]>; value: T; onPick: (v: T) => void }) {
  return (
    <span className="seg">
      {options.map(([v, label]) => (
        <button key={v} type="button" className={v === value ? 'on' : ''} onClick={() => onPick(v)}>
          {label}
        </button>
      ))}
    </span>
  );
}

function Stepper({
  value,
  unit,
  min,
  max,
  step = 1,
  onChange,
}: {
  value: number;
  unit: string;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <span className="stepper">
      <button type="button" aria-label="less" onClick={() => onChange(Math.max(min, value - step))}>
        −
      </button>
      <span className="stepper-value">
        {value}
        {unit}
      </span>
      <button type="button" aria-label="more" onClick={() => onChange(Math.min(max, value + step))}>
        +
      </button>
    </span>
  );
}

function ThemeCard({ name, on, onPick }: { name: ThemeName; on: boolean; onPick: () => void }) {
  const t = XTERM_THEMES[name];
  return (
    <button type="button" className={`theme-card${on ? ' on' : ''}`} onClick={onPick}>
      <div className="preview" style={{ background: t.background, color: t.foreground }}>
        <div>
          <span style={{ color: t.cursor }}>~ %</span> git status
        </div>
        <div style={{ color: t.red }}>modified: api.ts</div>
        <div style={{ color: t.green }}>tests passed</div>
        <div style={{ color: t.brightBlack }}>
          <span style={{ color: t.cyan }}>claude</span> working…
        </div>
      </div>
      <span className="label">{THEME_LABEL[name]}</span>
    </button>
  );
}

function BrowserSection({ prefs, set }: { prefs: Prefs; set: (p: Partial<Prefs>) => void }) {
  const profiles = profilesOf(prefs);
  const [editing, setEditing] = useState(prefs.browserProfile);
  const [apps, setApps] = useState<InstalledBrowser[]>([]);
  const [cleared, setCleared] = useState<string | null>(null);
  const profile = profiles.find((p) => p.id === editing) ?? profiles[0]!;
  const ext = prefs.externalBrowser;
  const extApp = apps.find((a) => a.name === ext.app);

  useEffect(() => {
    void window.switchboard.browserApps().then(setApps);
  }, []);

  const saveProfile = (patch: Partial<BrowserProfile>) =>
    set({ browserProfiles: profiles.map((p) => (p.id === profile.id ? { ...p, ...patch } : p)) });
  const addProfile = () => {
    const id = `custom-${Date.now().toString(36)}`;
    set({ browserProfiles: [...profiles, { ...BUILTIN_PROFILES[0]!, id, name: `Profile ${profiles.length - 2}`, builtin: false }] });
    setEditing(id);
  };
  const deleteProfile = () => {
    void window.switchboard.browserClear(profile.id, 'all');
    set({
      browserProfiles: profiles.filter((p) => p.id !== profile.id),
      browserProfile: prefs.browserProfile === profile.id ? 'normal' : prefs.browserProfile,
    });
    setEditing('normal');
  };

  return (
    <Section title="Browser">
      <Row label="Open links in the built-in browser" hint="Off: links go to the outside browser below. Shift-click a link to send it outside either way">
        <Toggle on={prefs.browserEnabled} onFlip={() => set({ browserEnabled: !prefs.browserEnabled })} />
      </Row>
      <Row label="Links open as" hint="Each page can switch profile from the address bar">
        <Segmented options={profiles.map((p) => [p.id, p.name] as [string, string])} value={prefs.browserProfile} onPick={(browserProfile) => set({ browserProfile })} />
      </Row>
      <Row label="The address bar searches with">
        <Segmented
          options={[
            ['google', 'Google'],
            ['duckduckgo', 'DuckDuckGo'],
          ]}
          value={prefs.browserSearch}
          onPick={(browserSearch) => set({ browserSearch })}
        />
      </Row>

      <div className="profile-picker">
        <span className="setting-label">Profiles</span>
        {profiles.map((p) => (
          <button key={p.id} type="button" className={`profile-chip${p.id === profile.id ? ' on' : ''}`} onClick={() => setEditing(p.id)}>
            {p.name}
          </button>
        ))}
        <button type="button" className="profile-chip profile-add" onClick={addProfile}>
          + new profile
        </button>
      </div>
      <div className="profile-editor" aria-label={`${profile.name} profile`}>
        {profile.builtin ? null : (
          <Row label="Name">
            <input className="set-input" value={profile.name} maxLength={40} onChange={(e) => saveProfile({ name: e.target.value })} />
          </Row>
        )}
        <Row label="Keep logins and cookies" hint="Off: everything is forgotten once its last page closes, and its pages aren't reopened">
          <Toggle on={profile.persist} onFlip={() => saveProfile({ persist: !profile.persist })} />
        </Row>
        <Row label="Block third-party cookies" hint="Sites embedded in a page can't follow you from page to page">
          <Toggle on={profile.blockThirdPartyCookies} onFlip={() => saveProfile({ blockThirdPartyCookies: !profile.blockThirdPartyCookies })} />
        </Row>
        <Row label="Camera, microphone, location, notifications">
          <Segmented<PermissionMode>
            options={[
              ['ask', 'Ask'],
              ['allow', 'Allow'],
              ['block', 'Block'],
            ]}
            value={profile.permissions}
            onPick={(permissions) => saveProfile({ permissions })}
          />
        </Row>
        <Row label="Web security" hint="Off drops CORS and the same-origin rule, for calling an API on another port. Any page in it can then read other sites as you: keep it to a profile of its own">
          <Toggle on={profile.webSecurity} onFlip={() => saveProfile({ webSecurity: !profile.webSecurity })} />
        </Row>
        <Row label="JavaScript" hint="Off makes most sites static, and some stop working">
          <Toggle on={profile.javascript} onFlip={() => saveProfile({ javascript: !profile.javascript })} />
        </Row>
        <Row label="Images">
          <Toggle on={profile.images} onFlip={() => saveProfile({ images: !profile.images })} />
        </Row>
        <Row label="Open DevTools with each page">
          <Toggle on={profile.devtools} onFlip={() => saveProfile({ devtools: !profile.devtools })} />
        </Row>
        <Row label="Disable cache" hint="Every load comes fresh from the server, like DevTools' own switch">
          <Toggle on={profile.disableCache} onFlip={() => saveProfile({ disableCache: !profile.disableCache })} />
        </Row>
        <Row label="Identify as" hint="The user agent sites see">
          <Segmented<UserAgentKind>
            options={[
              ['default', 'Chrome'],
              ['iphone', 'iPhone'],
              ['android', 'Android'],
              ['custom', 'Custom'],
            ]}
            value={profile.userAgent}
            onPick={(userAgent) => saveProfile({ userAgent })}
          />
        </Row>
        {profile.userAgent === 'custom' ? (
          <Row label="Custom user agent">
            <input
              className="set-input set-input-wide"
              placeholder="Mozilla/5.0 …"
              value={profile.customUserAgent}
              onChange={(e) => saveProfile({ customUserAgent: e.target.value })}
            />
          </Row>
        ) : null}
        <Row label="Saved data" hint={cleared === profile.id ? 'Cleared' : 'Cookies, logins, storage and cache'}>
          <span className="profile-actions">
            <button
              type="button"
              className="settings-reset"
              onClick={() => void window.switchboard.browserClear(profile.id, 'all').then(() => setCleared(profile.id))}
            >
              clear
            </button>
            {profile.builtin ? null : (
              <button type="button" className="settings-reset danger" onClick={deleteProfile}>
                delete profile
              </button>
            )}
          </span>
        </Row>
      </div>

      <Row label="Outside browser" hint="Shift-clicked links, the ↗ button, and every link while the built-in browser is off">
        <select
          className="set-select"
          value={ext.app ?? ''}
          onChange={(e) => set({ externalBrowser: { app: e.target.value || null, profile: null, flags: ext.flags } })}
        >
          <option value="">System default</option>
          {apps.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
      </Row>
      {extApp?.chromium ? (
        <>
          <Row label={`${extApp.name} profile`}>
            <select className="set-select" value={ext.profile ?? ''} onChange={(e) => set({ externalBrowser: { ...ext, profile: e.target.value || null } })}>
              <option value="">The one it last used</option>
              {extApp.profiles.map((p) => (
                <option key={p.dir} value={p.dir}>
                  {p.name}
                </option>
              ))}
            </select>
          </Row>
          <Row
            label="Extra switches"
            hint="Like --incognito. Switches that change how it starts (--disable-extensions) need a separate copy: add --user-data-dir=~/some-folder"
          >
            <input
              className="set-input set-input-wide"
              spellCheck={false}
              placeholder="--incognito"
              value={ext.flags}
              onChange={(e) => set({ externalBrowser: { ...ext, flags: e.target.value } })}
            />
          </Row>
        </>
      ) : null}
    </Section>
  );
}

function ClaudeSection() {
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void window.switchboard.claudeStatus().then(setStatus);
  }, []);
  return (
    <Section title="Claude Code">
      <Row
        label={status?.connected ? 'Connected' : 'Not connected'}
        hint={
          status?.connected
            ? 'Every terminal shows what its Claude is doing'
            : 'Connect to get needs-you lamps, notifications and the dock badge'
        }
      >
        <button
          type="button"
          className={`action${status?.connected ? '' : ' primary'}`}
          disabled={busy || !status}
          onClick={async () => {
            setBusy(true);
            setStatus(await window.switchboard.claudeConnect(!status?.connected));
            setBusy(false);
          }}
        >
          {status?.connected ? 'disconnect' : 'connect'}
        </button>
      </Row>
      {status ? (
        <div className="claude-row">
          <span className="path">{status.path}</span>
          {status.error ? <span className="err">{status.error}</span> : null}
        </div>
      ) : null}
    </Section>
  );
}

function HostSection() {
  const connection = useStore((s) => s.connection);
  const [busy, setBusy] = useState(false);
  const appVersion = window.switchboard.appVersion;
  const host = connection.state === 'live' ? connection.daemonVersion : null;
  const stale = host !== null && host !== appVersion;
  return (
    <Section title="Terminal host">
      <Row
        label={host ? `Host ${host} · app ${appVersion}` : 'Host not connected'}
        hint={
          stale
            ? 'An updated host is ready. Restarting saves every terminal and brings each one back with its history; running commands stop.'
            : 'Keeps terminals alive when the app quits. A restart brings each one back with its history; running commands stop.'
        }
      >
        <button
          type="button"
          className={`action${stale ? ' primary' : ''}`}
          disabled={busy || !host}
          onClick={async () => {
            setBusy(true);
            await window.switchboard.restartHost();
            setBusy(false);
          }}
        >
          {busy ? 'restarting…' : 'restart host'}
        </button>
      </Row>
    </Section>
  );
}
