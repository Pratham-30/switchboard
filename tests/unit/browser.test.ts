import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PROFILES,
  cleanExternal,
  cleanProfile,
  cleanUserAgent,
  externalArgs,
  isThirdParty,
  partitionFor,
  profileIdOf,
  siteOf,
  splitArgs,
  toUrl,
  USER_AGENTS,
  userAgentFor,
} from '../../src/shared/browser';

describe('toUrl', () => {
  it('keeps web addresses as typed', () => {
    expect(toUrl('https://example.com/a?b=1', 'google')).toBe('https://example.com/a?b=1');
    expect(toUrl('  http://localhost:7003/  ', 'google')).toBe('http://localhost:7003/');
  });

  it('gives local hosts http and bare domains https', () => {
    expect(toUrl('localhost:5173', 'google')).toBe('http://localhost:5173');
    expect(toUrl('127.0.0.1:8080/x', 'google')).toBe('http://127.0.0.1:8080/x');
    expect(toUrl('github.com/anthropics', 'google')).toBe('https://github.com/anthropics');
  });

  it('searches everything else, encoded, and never loads another scheme', () => {
    expect(toUrl('how to rebase', 'google')).toBe('https://www.google.com/search?q=how%20to%20rebase');
    expect(toUrl('rust & go', 'duckduckgo')).toBe('https://duckduckgo.com/?q=rust%20%26%20go');
    expect(toUrl('javascript:alert(1)', 'google')).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
    expect(toUrl('file:///etc/passwd', 'google')).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
    expect(toUrl('', 'google')).toBe('about:blank');
  });
});

describe('third parties', () => {
  it('groups subdomains under their site, including two-part country suffixes', () => {
    expect(siteOf('a.b.example.com')).toBe('example.com');
    expect(siteOf('shop.example.co.uk')).toBe('example.co.uk');
    expect(siteOf('localhost')).toBe('localhost');
    expect(siteOf('10.0.0.7')).toBe('10.0.0.7');
  });

  it('calls a request third-party only across sites', () => {
    expect(isThirdParty('https://cdn.example.com/x.js', 'https://www.example.com/')).toBe(false);
    expect(isThirdParty('https://tracker.net/p.gif', 'https://www.example.com/')).toBe(true);
    expect(isThirdParty('http://localhost:9/x', 'http://127.0.0.1:9/')).toBe(true);
    expect(isThirdParty('not a url', 'https://example.com/')).toBe(false);
  });
});

describe('profiles', () => {
  it('maps profiles to partitions and back; forgetful ones never touch disk', () => {
    expect(partitionFor({ id: 'normal', persist: true })).toBe('persist:sb-normal');
    expect(partitionFor({ id: 'secure', persist: false })).toBe('sb-secure');
    expect(profileIdOf('persist:sb-custom-1')).toBe('custom-1');
    expect(profileIdOf('sb-secure')).toBe('secure');
    expect(profileIdOf('persist:other')).toBeNull();
    expect(profileIdOf('')).toBeNull();
  });

  it('cleans untrusted profiles: bad ids refused, unknown fields dropped, bad values defaulted', () => {
    expect(cleanProfile({ id: '../x' })).toBeNull();
    expect(cleanProfile({ id: 'UPPER' })).toBeNull();
    const p = cleanProfile({ id: 'mine', name: '  Mine  ', javascript: 'no', permissions: 'root', preload: '/x.js', builtin: true })!;
    expect(p).toMatchObject({ id: 'mine', name: 'Mine', javascript: true, permissions: 'ask', builtin: false });
    expect(p).not.toHaveProperty('preload');
    expect(p.webSecurity).toBe(true);
    expect(cleanProfile({ id: 'nocors', webSecurity: false })!.webSecurity).toBe(false);
    expect(cleanProfile({ id: 'nocors', webSecurity: 0 })!.webSecurity).toBe(true);
    const secure = cleanProfile({ id: 'secure' })!;
    expect(secure).toEqual(BUILTIN_PROFILES.find((b) => b.id === 'secure'));
  });

  it('sends a clean Chrome user agent unless told otherwise', () => {
    const electron = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) switchboard/0.1.0 Chrome/140.0 Electron/45.8.2 Safari/537.36';
    expect(cleanUserAgent(electron)).toBe('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36');
    expect(userAgentFor({ userAgent: 'iphone', customUserAgent: '' }, electron)).toBe(USER_AGENTS.iphone);
    expect(userAgentFor({ userAgent: 'custom', customUserAgent: ' Bot/1 ' }, electron)).toBe('Bot/1');
    expect(userAgentFor({ userAgent: 'custom', customUserAgent: '  ' }, electron)).not.toContain('Electron');
  });
});

describe('the outside browser', () => {
  it('splits switches like a shell, with quotes and nothing expanded', () => {
    expect(splitArgs('--incognito  --window-size=800,600')).toEqual(['--incognito', '--window-size=800,600']);
    expect(splitArgs(`--user-agent="My Agent 1" --x='a b' ""`)).toEqual(['--user-agent=My Agent 1', '--x=a b', '']);
    expect(splitArgs('$(rm -rf ~) `id`')).toEqual(['$(rm', '-rf', '~)', '`id`']);
  });

  it('starts Chromium browsers fresh with the profile and switches, others plainly', () => {
    const cfg = { app: 'Google Chrome', profile: 'Profile 2', flags: '--incognito --user-data-dir=~/chrome-dev' };
    expect(externalArgs('https://x.dev/', cfg, '/Applications/Google Chrome.app', true, '/Users/me')).toEqual([
      '-na',
      '/Applications/Google Chrome.app',
      '--args',
      '--profile-directory=Profile 2',
      '--incognito',
      '--user-data-dir=/Users/me/chrome-dev',
      'https://x.dev/',
    ]);
    expect(externalArgs('https://x.dev/', { ...cfg, app: 'Safari' }, '/Applications/Safari.app', false, '/Users/me')).toEqual([
      '-a',
      '/Applications/Safari.app',
      'https://x.dev/',
    ]);
    expect(externalArgs('https://x.dev/', { app: 'Arc', profile: null, flags: '~user' }, '/A.app', true, '/Users/me')).toEqual(['-na', '/A.app', '--args', '~user', 'https://x.dev/']);
  });

  it('cleans the saved choice', () => {
    expect(cleanExternal({ app: '', profile: 5, flags: null })).toEqual({ app: null, profile: null, flags: '' });
  });
});
