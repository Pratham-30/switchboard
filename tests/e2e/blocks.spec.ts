import { expect, test } from '@playwright/test';
import { cleanup, command, launch, storeView, tempHome, typeInto } from './app';

test('commands get exit marks, and a long command finishing out of sight notifies', async () => {
  const home = tempHome();
  try {
    const { app, win } = await launch(home);
    await expect.poll(async () => Object.values((await storeView(win)).sessions)[0] as unknown).toBeTruthy();
    await win.waitForFunction(() => {
      const s = (window as unknown as { __sb: { store: { getState(): { sessions: Record<string, { shell: { integrated: boolean } }> } } } }).__sb.store.getState();
      return Object.values(s.sessions).some((x) => x.shell.integrated);
    });
    await typeInto(win, 'false\n');
    await expect(win.locator('.pane.focused .blk-gutter.fail')).toHaveCount(1);
    await expect(win.locator('.pane.focused .blk-badge.fail .blk-label')).toHaveText(/exit 1/);
    await typeInto(win, 'true\n');
    await expect(win.locator('.pane.focused .blk-gutter.ok')).toHaveCount(1);

    await win.evaluate(() => (window as unknown as { __sb: { store: { getState(): { setPrefs(p: object): void } } } }).__sb.store.getState().setPrefs({ notifyAfterSeconds: 1 }));
    const first = (await storeView(win)).focused!;
    await typeInto(win, 'sleep 2; echo slept\n');
    await command(win, 'terminal.new');
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __sbNotifications?: Array<{ sessionId: string; body: string }> }).__sbNotifications ?? []), { timeout: 15_000 })
      .toEqual([expect.objectContaining({ sessionId: first, body: expect.stringContaining('sleep 2; echo slept') })]);
    await win.screenshot({ path: 'test-results/blocks.png' });
    await app.close();
  } finally {
    await cleanup(home);
  }
});
