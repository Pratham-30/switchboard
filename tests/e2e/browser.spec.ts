import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cleanup, command, launch, screenText, storeView, tempHome, typeInto } from './app';

interface Site {
  base: string;
  hits: string[];
  close(): Promise<void>;
}

async function site(): Promise<Site> {
  const hits: string[] = [];
  const pages: Record<string, (cookie: string) => { body: string; headers?: Record<string, string> }> = {
    '/start': () => ({ body: `<title>Start Page</title><a id="pop" href="/two" target="_blank">two</a>` }),
    '/two': () => ({ body: '<title>Second Page</title>' }),
    '/set': () => ({ body: '<title>Set</title>', headers: { 'set-cookie': 'sbc=1; Path=/' } }),
    '/who': (cookie) => ({ body: `<title>cookie:${cookie || 'none'}</title>` }),
    '/node': () => ({ body: `<title>-</title><script>document.title = 'require:' + typeof require + ' process:' + typeof process</script>` }),
    '/cached': () => ({ body: '<title>Cached</title><img src="/pixel">' }),
    '/pixel': () => ({ body: 'GIF89a', headers: { 'content-type': 'image/gif', 'cache-control': 'max-age=3600' } }),
    '/evil': () => ({ body: '<title>evil</title>' }),
    '/api': () => ({ body: 'ok', headers: { 'content-type': 'text/plain' } }),
    '/cors': () => ({
      body: `<title>-</title><script>fetch(new URLSearchParams(location.search).get('api')).then((r) => r.text()).then((t) => (document.title = 'cors:' + t), () => (document.title = 'cors:blocked'))</script>`,
    }),
  };
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    hits.push(path);
    const page = pages[path];
    if (!page) return res.writeHead(404).end();
    const { body, headers } = page(req.headers.cookie ?? '');
    res.writeHead(200, { 'content-type': 'text/html', ...headers }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, hits, close: () => new Promise((r) => server.close(() => r())) };
}

/** Clicks a terminal's link the way a person does: the pointer moves onto it, then clicks. */
async function clickLink(win: Page, sessionId: string, url: string, modifiers: Array<'Shift'> = []): Promise<void> {
  const where = await win.evaluate(
    ({ id, url }) => {
      const sb = (window as unknown as { __sb: { pool: { get(id: string): { term: { cols: number; rows: number; buffer: { active: { viewportY: number; length: number; getLine(i: number): { translateToString(t: boolean): string } | undefined } } }; host: HTMLElement } | undefined } } }).__sb;
      const e = sb.pool.get(id)!;
      const b = e.term.buffer.active;
      let row = -1;
      for (let i = b.length - 1; i >= 0; i -= 1) if (b.getLine(i)?.translateToString(true).startsWith(url)) (row = i - b.viewportY), (i = -1);
      const r = e.host.querySelector('.xterm-screen')!.getBoundingClientRect();
      return { x: r.left + (r.width / e.term.cols) * 4.5, y: r.top + (r.height / e.term.rows) * (row + 0.5), row };
    },
    { id: sessionId, url },
  );
  expect(where.row).toBeGreaterThanOrEqual(0);
  await win.mouse.move(where.x - 8, where.y);
  await win.mouse.move(where.x, where.y);
  await win.waitForTimeout(150);
  for (const m of modifiers) await win.keyboard.down(m);
  await win.mouse.click(where.x, where.y);
  for (const m of modifiers) await win.keyboard.up(m);
}

function guestTitles(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter((w) => w.getType() === 'webview')
      .map((w) => w.getTitle()),
  );
}

function outside(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => [...((globalThis as Record<string, unknown>).__sbExternal as string[])]);
}

async function address(win: Page, text: string): Promise<void> {
  const input = win.locator('.browser-address input');
  await input.click();
  await input.fill(text);
  await input.press('Enter');
}

test('Browser: a terminal link opens beside the terminals; popups become tabs, profiles keep separate cookies, and the setting sends links outside', async () => {
  const home = tempHome();
  const web = await site();
  try {
    const { app, win } = await launch(home);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1600, 950));
    const url = `${web.base}/start`;
    await typeInto(win, `clear; echo ${url}\r`);
    const id = (await storeView(win)).focused!;
    await expect.poll(async () => (await screenText(win, id)).split('\n').some((l) => l.startsWith(url))).toBe(true);

    const stageBefore = await win.locator('.stage').boundingBox();
    await clickLink(win, id, url);
    const panel = win.locator('section.browser');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.browser-tab.on')).toHaveText(/Start Page/);
    await expect(panel.locator('.browser-address input')).toHaveValue(url);
    expect((await win.locator('.stage').boundingBox())!.width).toBeLessThan(stageBefore!.width - 300);
    expect(await outside(app)).toEqual([]);

    // A page's own window.open lands as a new tab, in the same profile.
    await app.evaluate(({ webContents }, u) => {
      const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && x.getURL() === u)!;
      return w.executeJavaScript("document.getElementById('pop').click()", true);
    }, url);
    await expect(panel.locator('.browser-tab')).toHaveCount(2);
    await expect(panel.locator('.browser-tab.on')).toHaveText(/Second Page/);
    await win.waitForTimeout(100);
    await win.screenshot({ path: 'test-results/browser-panel.png' });

    // Normal keeps the cookie it was given; the same page in Secure has none.
    await address(win, `${web.base}/set`);
    await expect(panel.locator('.browser-tab.on')).toHaveText(/Set/);
    await address(win, `127.0.0.1:${new URL(web.base).port}/who`);
    await expect(panel.locator('.browser-tab.on')).toHaveText(/cookie:sbc=1/);
    await panel.locator('select.browser-profile').selectOption('secure');
    await expect(panel.locator('.browser-tab.on')).toHaveText(/cookie:none/);
    await address(win, 'http://127.0.0.1:1/');
    await expect(panel.locator('.browser-error')).toContainText('127.0.0.1:1');

    // Shift-click goes outside even while the browser is on.
    const tabs = await panel.locator('.browser-tab').count();
    await clickLink(win, id, url, ['Shift']);
    await expect.poll(() => outside(app)).toEqual([url]);
    expect(await panel.locator('.browser-tab').count()).toBe(tabs);

    // With Changes open too, the dock shows tabs; switching keeps the pages alive rather than reloading them.
    const guests = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.id).sort());
    const alive = await guests();
    const diffButton = win.locator('.pane.focused .pane-tools button[aria-label^="Changes"]');
    await diffButton.click();
    const dockTabs = win.locator('.dock-tabs');
    await expect(dockTabs.locator('[role="tab"]')).toHaveText([/Changes/, /Browser/]);
    await expect(win.locator('aside.changes')).toBeVisible();
    await expect(panel).toBeHidden();
    await dockTabs.locator('[role="tab"]', { hasText: 'Browser' }).click();
    await expect(panel).toBeVisible();
    await expect(win.locator('aside.changes')).toBeHidden();
    expect(await guests()).toEqual(alive);
    await win.locator('.pane.focused .pane-tools button[aria-label^="Show Changes"]').click();
    await expect(win.locator('aside.changes')).toBeVisible();
    await dockTabs.getByLabel('Close Changes').click();
    await expect(dockTabs).toHaveCount(0);
    await expect(panel).toBeVisible();

    // Off in Settings: links go outside, the browser and its button are gone.
    await command(win, 'settings.open');
    const row = win.locator('.setting-row', { hasText: 'Open links in the built-in browser' });
    await win.locator('.profile-picker').scrollIntoViewIfNeeded();
    await win.screenshot({ path: 'test-results/browser-settings.png' });
    await row.locator('button[role="switch"]').click();
    await expect(row.locator('button[role="switch"]')).toHaveAttribute('aria-checked', 'false');
    await win.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(win.locator('.titlebar button[aria-label^="Browser"]')).toHaveCount(0);
    await clickLink(win, id, url);
    await expect.poll(() => outside(app)).toEqual([url, url]);
    await expect(panel).toHaveCount(0);
  } finally {
    await cleanup(home);
    await web.close();
  }
});

test('Browser: pages run locked down, and only in a known profile; Disable cache really refetches', async () => {
  const home = tempHome();
  const web = await site();
  try {
    const { app, win } = await launch(home);

    // A webview the app did not make: a foreign partition, a file address, Node asked for. None may get through.
    await win.evaluate((base) => {
      const add = (attrs: Record<string, string>) => {
        const v = document.createElement('webview');
        for (const [k, val] of Object.entries(attrs)) v.setAttribute(k, val);
        v.style.cssText = 'position:fixed;width:50px;height:50px;left:0;top:0';
        document.body.appendChild(v);
      };
      add({ partition: 'persist:evil', src: `${base}/evil` });
      add({ src: `${base}/evil` });
      add({ partition: 'persist:sb-normal', src: 'file:///etc/hosts' });
      add({ partition: 'persist:sb-normal', src: `${base}/node`, nodeintegration: 'on', webpreferences: 'nodeIntegration=yes, sandbox=no, contextIsolation=no' });
    }, web.base);
    await expect.poll(() => guestTitles(app)).toContain('require:undefined process:undefined');
    await win.waitForTimeout(800);
    expect(web.hits).not.toContain('/evil');
    const urls = await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').map((w) => w.getURL()));
    expect(urls.filter((u) => !u.endsWith('/node'))).toEqual([]);

    // Reload serves the image from cache, unless the profile turns the cache off.
    const pixels = () => web.hits.filter((h) => h === '/pixel').length;
    const load = async (profileId: string) => {
      await win.evaluate(
        ({ u, p }) => (window as unknown as { __sb: { store: { getState(): { openBrowserPage(u: string, p: string): void } } } }).__sb.store.getState().openBrowserPage(u, p),
        { u: `${web.base}/cached`, p: profileId },
      );
      await expect(win.locator('.browser-tab.on')).toHaveText(/Cached/);
      const before = pixels();
      await win.locator('.browser-bar button[aria-label^="Reload"]').click();
      await expect.poll(() => web.hits.filter((h) => h === '/cached').length).toBeGreaterThan(0);
      await win.waitForTimeout(700);
      return pixels() - before;
    };
    expect(await load('normal')).toBe(0);
    await win.evaluate(() => {
      const st = (window as unknown as { __sb: { store: { getState(): { prefs: { browserProfiles: unknown[] }; setPrefs(p: unknown): void } } } }).__sb.store.getState();
      st.setPrefs({ browserProfiles: [...st.prefs.browserProfiles, { id: 'nocache', name: 'No cache', disableCache: true }] });
    });
    await expect.poll(() => win.locator('select.browser-profile option[value="nocache"]').count()).toBe(1);
    expect(await load('nocache')).toBe(1);
  } finally {
    await cleanup(home);
    await web.close();
  }
});

test('Browser: pages come back after a relaunch, except a forgetful profile\'s', async () => {
  const home = tempHome();
  const web = await site();
  try {
    let { app, win } = await launch(home);
    const open = (u: string, p: string) =>
      win.evaluate(
        ({ u, p }) => (window as unknown as { __sb: { store: { getState(): { openBrowserPage(u: string, p: string): void } } } }).__sb.store.getState().openBrowserPage(u, p),
        { u, p },
      );
    await open(`${web.base}/two`, 'normal');
    await open(`${web.base}/who`, 'secure');
    await expect(win.locator('.browser-tab')).toHaveCount(2);
    await expect(win.locator('.browser-tab.on')).toHaveText(/cookie:none/);
    await win.waitForTimeout(1_200);
    await app.close();

    ({ app, win } = await launch(home));
    await expect(win.locator('.browser-tab')).toHaveCount(1);
    await expect(win.locator('.browser-tab')).toHaveText(/Second Page/);
    await expect(win.locator('.browser-address input')).toHaveValue(`${web.base}/two`);
  } finally {
    await cleanup(home);
    await web.close();
  }
});

test('Browser: a profile with web security off can call an API on another origin; the others are held to CORS', async () => {
  const home = tempHome();
  const web = await site();
  const api = await site();
  try {
    const { win } = await launch(home);
    const page = `${web.base}/cors?api=${encodeURIComponent(`${api.base}/api`)}`;
    const open = (p: string) =>
      win.evaluate(
        ({ u, p }) => (window as unknown as { __sb: { store: { getState(): { openBrowserPage(u: string, p: string): void } } } }).__sb.store.getState().openBrowserPage(u, p),
        { u: page, p },
      );
    await open('developer');
    await expect(win.locator('.browser-tab.on')).toHaveText(/cors:blocked/);
    await expect(win.locator('select.browser-profile')).not.toHaveClass(/unsafe/);
    await win.evaluate(() => {
      const st = (window as unknown as { __sb: { store: { getState(): { prefs: { browserProfiles: unknown[] }; setPrefs(p: unknown): void } } } }).__sb.store.getState();
      st.setPrefs({ browserProfiles: [...st.prefs.browserProfiles, { id: 'nocors', name: 'No CORS', webSecurity: false }] });
    });
    await expect.poll(() => win.locator('select.browser-profile option[value="nocors"]').count()).toBe(1);
    await open('nocors');
    await expect(win.locator('.browser-tab.on')).toHaveText(/cors:ok/);
    await expect(win.locator('select.browser-profile')).toHaveClass(/unsafe/);
    expect(api.hits.filter((h) => h === '/api').length).toBeGreaterThanOrEqual(1);
  } finally {
    await cleanup(home);
    await web.close();
    await api.close();
  }
});
