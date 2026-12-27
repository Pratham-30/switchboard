import { expect, test, type Locator, type Page } from '@playwright/test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, command, launch, storeView, tempHome, typeInto } from './app';

type Sb = { __sb: { store: { getState(): Record<string, any> }; daemon: { send(m: unknown): void } } };

async function drag(win: Page, from: Locator, to: Locator): Promise<void> {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await win.mouse.down();
  await win.mouse.move(a.x + a.width / 2 + 6, a.y + a.height / 2 + 4, { steps: 4 });
  await win.mouse.move(b.x + b.width / 2, b.y + 8, { steps: 12 });
  await win.mouse.up();
}

const rowColor = (row: Locator) => row.evaluate((el) => getComputedStyle(el).getPropertyValue('--row-color').trim());

test('named groups share one colour, show on panes and at the top, and survive a relaunch', async () => {
  const home = tempHome();
  try {
    let { app, win } = await launch(home);
    await command(win, 'layout.grid');
    await expect(win.locator('.pane')).toHaveCount(4);
    await win.evaluate(() => {
      const sb = (window as unknown as Sb).__sb;
      Object.keys(sb.store.getState().sessions).forEach((id, i) => sb.daemon.send({ t: 'update', id, name: `t${i + 1}` }));
    });
    await expect(win.locator('.side-row .row-name')).toHaveText(['t1', 't2', 't3', 't4']);

    // Group t1 from its row, then name the group.
    const t1 = win.locator('.side-row', { hasText: 't1' });
    await t1.hover();
    await t1.locator('.tool[aria-label="Add to a group"]').click();
    await win.getByRole('button', { name: '+ new group' }).click();
    const section = win.locator('.group-section');
    await expect(section).toHaveCount(1);
    await section.locator('.group-pill').dblclick();
    await section.locator('.group-rename').fill('Backend');
    await section.locator('.group-rename').press('Enter');
    await expect(section.locator('.group-pill')).toHaveText('Backend');

    // Drag t2 into the group, once t1's move has settled the list (membership updates arrive debounced).
    await expect(section.locator('.side-row .row-name')).toHaveText(['t1']);
    await drag(win, win.locator('.side-row', { hasText: 't2' }), section.locator('.group-head'));
    await expect(section.locator('.side-row .row-name')).toHaveText(['t1', 't2']);
    const [c1, c2] = [await rowColor(section.locator('.side-row').nth(0)), await rowColor(section.locator('.side-row').nth(1))];
    expect(c1).toBe(c2);
    expect(c1).not.toBe('');

    // The group shows on its panes and, for the focused terminal, at the top.
    await expect(win.locator('.pane-group', { hasText: 'Backend' })).toHaveCount(2);
    await section.locator('.side-row', { hasText: 't1' }).locator('.side-main').click();
    await expect(win.locator('.top-group .top-group-name')).toHaveText('Backend');

    // Recolouring the group recolours every member.
    await section.locator('.group-head').hover();
    await section.locator('.tool[aria-label^="Group colour"]').click();
    await win.locator('.popover .swatch-btn[aria-label="violet"]').click();
    await expect.poll(() => rowColor(section.locator('.side-row').nth(1))).toBe('#b48cff');
    expect(await rowColor(section.locator('.side-row').nth(0))).toBe('#b48cff');

    // Show the group: its two terminals side by side.
    await section.locator('.tool[aria-label^="Show this group"]').click();
    await expect(win.locator('.pane')).toHaveCount(2);
    await expect(win.locator('.pane .pane-group')).toHaveCount(2);
    await win.screenshot({ path: 'test-results/groups.png' });

    await expect.poll(() => JSON.parse(readFileSync(join(home, 'ui-state.json'), 'utf8')).state.groups?.[0]?.name).toBe('Backend');
    await app.close();
    ({ app, win } = await launch(home));
    await expect(win.locator('.group-section .group-pill')).toHaveText('Backend');
    await expect(win.locator('.group-section .side-row .row-name')).toHaveText(['t1', 't2']);

    await win.locator('.group-section .group-head').hover();
    await win.locator('.group-section .tool[aria-label^="Ungroup"]').click();
    await expect(win.locator('.group-section')).toHaveCount(0);
    await expect(win.locator('.side-row .row-name')).toHaveCount(4);
    await app.close();
  } finally {
    await cleanup(home);
  }
});

test('List: a busy terminal\'s animation takes the terminal\'s colour; an uncoloured one keeps the theme\'s', async () => {
  const home = tempHome();
  // A stand-in named claude that keeps printing: busy Claude without hooks.
  const bin = mkdtempSync(join(tmpdir(), 'sbc-'));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\nwhile true; do echo tick; sleep 0.2; done\n');
  chmodSync(join(bin, 'claude'), 0o755);
  try {
    const { win } = await launch(home);
    const sprite = (kind: string) => win.locator(`.side-row .px.${kind}`).first();
    const colour = (kind: string) => sprite(kind).evaluate((el) => getComputedStyle(el).color);

    await typeInto(win, 'sleep 60\r');
    await expect(sprite('running')).toBeVisible();
    expect(await colour('running')).toBe('rgb(0, 255, 65)');
    const id = (await storeView(win)).focused!;
    await win.evaluate((i) => (window as unknown as Sb).__sb.daemon.send({ t: 'update', id: i, color: 'crimson' }), id);
    await expect.poll(() => colour('running')).toBe('rgb(255, 59, 92)');

    await win.keyboard.press('Control+C');
    await win.evaluate((i) => (window as unknown as Sb).__sb.daemon.send({ t: 'update', id: i, color: 'violet' }), id);
    await typeInto(win, `${join(bin, 'claude')}\r`);
    await expect(sprite('claude')).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => colour('claude')).toBe('rgb(180, 140, 255)');
    await win.evaluate((i) => (window as unknown as Sb).__sb.daemon.send({ t: 'update', id: i, color: null }), id);
    await expect.poll(() => colour('claude')).not.toBe('rgb(180, 140, 255)');
    await win.keyboard.press('Control+C');
  } finally {
    await cleanup(home);
    rmSync(bin, { recursive: true, force: true });
  }
});
