import { expect, test, type Locator, type Page } from '@playwright/test';
import { cleanup, command, launch, storeView, tempHome } from './app';

type Sb = { __sb: { store: { getState(): Record<string, any> }; daemon: { send(m: unknown): void } } };

async function drag(win: Page, from: Locator, to: Locator, at: { x: number; y: number }): Promise<void> {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await win.mouse.down();
  await win.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 4, { steps: 4 });
  await win.mouse.move(b.x + b.width * at.x, b.y + b.height * at.y, { steps: 12 });
  await win.mouse.up();
}

const visible = (win: Page) =>
  win.evaluate(() => {
    const s = (window as unknown as Sb).__sb.store.getState();
    const names: string[] = [];
    const walk = (n: any): void => {
      if (n.kind === 'pane') names.push(s.sessions[n.sessionId]?.name);
      else {
        walk(n.a);
        walk(n.b);
      }
    };
    if (s.tabs[0]) walk(s.tabs[0].root);
    return names;
  });

test('drag terminals between the list and the layout, reorder the list, and see finished commands', async () => {
  const home = tempHome();
  try {
    const { app, win } = await launch(home);
    await command(win, 'layout.grid');
    await expect(win.locator('.pane')).toHaveCount(4);
    await win.evaluate(() => {
      const sb = (window as unknown as Sb).__sb;
      Object.keys(sb.store.getState().sessions).forEach((id, i) => sb.daemon.send({ t: 'update', id, name: `t${i + 1}` }));
    });
    await expect(win.locator('.side-row .row-name')).toHaveText(['t1', 't2', 't3', 't4']);
    await command(win, 'layout.single');
    await expect(win.locator('.pane')).toHaveCount(1);
    const shown = (await visible(win))[0]!;

    // List row onto the right edge of the pane: a split with the dropped terminal on the right.
    const t3 = win.locator('.side-row', { hasText: 't3' });
    await drag(win, t3, win.locator('.pane-body'), { x: 0.95, y: 0.5 });
    await expect(win.locator('.pane')).toHaveCount(2);
    expect(await visible(win)).toEqual([shown, 't3']);

    // An on-screen terminal dropped on another pane's centre swaps places.
    await drag(win, win.locator('.side-row', { hasText: 't3' }), win.locator('.pane').first().locator('.pane-body'), { x: 0.5, y: 0.5 });
    await expect.poll(() => visible(win)).toEqual(['t3', shown]);

    // Reorder: t4 above t1.
    await drag(win, win.locator('.side-row', { hasText: 't4' }), win.locator('.side-row', { hasText: 't1' }), { x: 0.5, y: 0.15 });
    await expect(win.locator('.side-row .row-name').first()).toHaveText('t4');

    // A finish in a terminal you're not looking at stays marked until you look.
    const other = await win.evaluate(() => {
      const s = (window as unknown as Sb).__sb.store.getState();
      return (Object.values(s.sessions) as Array<{ id: string; name: string }>).find((x) => x.name === 't3')!.id;
    });
    await win.locator('.pane').nth(1).locator('.pane-body').click();
    await win.evaluate((id) => (window as unknown as Sb).__sb.daemon.send({ t: 'input', id, data: 'sleep 2\r' }), other);
    const row = win.locator('.side-row', { hasText: 't3' });
    await expect(row.locator('.px.running')).toHaveCount(1, { timeout: 10_000 });
    await expect(row.locator('.px.success')).toHaveCount(1, { timeout: 10_000 });
    await expect(row.locator('.row-status')).toContainText('done in 2s: sleep 2');
    await win.screenshot({ path: 'test-results/dragdrop.png' });
    await win.locator('.pane').first().locator('.pane-body').click();
    await expect(row.locator('.px.success')).toHaveCount(0);

    // A pane dragged onto the list leaves the screen but keeps running.
    await drag(win, win.locator('.pane').first().locator('.pane-head .pane-name'), win.locator('.side-scroll'), { x: 0.5, y: 0.8 });
    await expect(win.locator('.pane')).toHaveCount(1);
    expect(Object.keys((await storeView(win)).sessions)).toHaveLength(4);
    await app.close();
  } finally {
    await cleanup(home);
  }
});
