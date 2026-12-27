import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, command, launch, screenText, storeView, tempHome, typeInto } from './app';

type Sb = { __sb: { store: { getState(): Record<string, any> }; daemon: { send(m: unknown): void } } };

test('closing the window and clicking the Dock icon brings the layout back', async () => {
  const home = tempHome();
  try {
    const { app, win } = await launch(home);
    await command(win, 'layout.columns');
    await expect(win.locator('.pane')).toHaveCount(2);
    const before = Object.keys((await storeView(win)).sessions).sort();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    const reopened = app.waitForEvent('window');
    await app.evaluate(({ app: a }) => a.emit('activate'));
    const win2 = await reopened;
    await win2.waitForSelector('.pane.focused .xterm-screen');
    await expect(win2.locator('.pane')).toHaveCount(2);
    expect(Object.keys((await storeView(win2)).sessions).sort()).toEqual(before);
    await app.close();
  } finally {
    await cleanup(home);
  }
});

test('settings, Wall mode and window size are saved to ui-state.json and survive a relaunch', async () => {
  const home = tempHome();
  try {
    let { app, win } = await launch(home);
    await win.evaluate(() => (window as unknown as Sb).__sb.store.getState().setPrefs({ theme: 'ocean', fontSize: 16 }));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setBounds({ x: 120, y: 90, width: 1100, height: 760 }));
    await expect.poll(() => existsSync(join(home, 'ui-state.json'))).toBe(true);
    await expect.poll(() => JSON.parse(readFileSync(join(home, 'ui-state.json'), 'utf8')).state.prefs.theme).toBe('ocean');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.emit('resized'));
    await app.close();

    ({ app, win } = await launch(home));
    expect(await win.evaluate(() => document.documentElement.dataset.theme)).toBe('ocean');
    expect(await win.evaluate(() => (window as unknown as Sb).__sb.store.getState().prefs.fontSize)).toBe(16);
    const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds());
    expect(bounds).toMatchObject({ width: 1100, height: 760 });
    await app.close();
  } finally {
    await cleanup(home);
  }
});

test('a closed terminal waits in Recently closed and reopens with its history', async () => {
  const home = tempHome();
  try {
    const { app, win } = await launch(home);
    await command(win, 'layout.columns');
    await expect(win.locator('.pane')).toHaveCount(2);
    const id = (await storeView(win)).focused!;
    await win.evaluate((sid) => (window as unknown as Sb).__sb.daemon.send({ t: 'update', id: sid, name: 'release notes' }), id);
    await typeInto(win, 'echo kept-$((8*8))\n');
    await expect.poll(() => screenText(win, id)).toContain('kept-64');
    await win.locator('.pane.focused .tool[aria-label="End this terminal"]').click();
    await expect(win.locator('.pane')).toHaveCount(1);
    const row = win.locator('.closed-row', { hasText: 'release notes' });
    await expect(row).toHaveCount(1);
    await command(win, 'terminal.reopenClosed');
    await expect(win.locator('.closed-row')).toHaveCount(0);
    await expect.poll(async () => (await storeView(win)).focused).toBe(id);
    await expect.poll(() => screenText(win, id)).toContain('kept-64');
    await expect.poll(() => screenText(win, id)).toContain('reopened');
    await app.close();
  } finally {
    await cleanup(home);
  }
});
