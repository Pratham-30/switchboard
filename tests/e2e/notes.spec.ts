import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, launch, screenText, tempHome } from './app';

type Sb = {
  __sb: {
    daemon: { create(o: unknown): Promise<{ id: string }>; send(m: unknown): void };
    store: { getState(): { upsertSession(m: unknown): void; show(id: string): void; sessions: Record<string, unknown> } };
  };
};

const saved = (home: string): Record<string, string> => {
  const f = join(home, 'notes.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, string>) : {};
};

async function newTerminal(win: Page): Promise<string> {
  return win.evaluate(async () => {
    const sb = (window as unknown as Sb).__sb;
    const meta = await sb.daemon.create({ cols: 90, rows: 24 });
    sb.store.getState().upsertSession(meta);
    sb.store.getState().show(meta.id);
    return meta.id;
  });
}

const show = (win: Page, id: string) => win.evaluate((i) => (window as unknown as Sb).__sb.store.getState().show(i), id);
const notesButton = (win: Page) => win.locator('.pane.focused .pane-tools button[aria-label^="Notes"], .pane.focused .pane-tools button[aria-label$="Notes"]');

test('Notes: each terminal has its own, they survive a relaunch, and closing the terminal deletes them', async () => {
  const home = tempHome();
  try {
    let { app, win } = await launch(home);
    const one = await newTerminal(win);
    const two = await newTerminal(win);

    await show(win, one);
    await notesButton(win).click();
    const panel = win.locator('aside.notes');
    const text = panel.locator('textarea');
    await expect(panel).toBeVisible();
    await expect(text).toBeFocused();
    await win.keyboard.type('deploy after lunch\nrerun: npm run e2e');
    await expect(text).toHaveValue('deploy after lunch\nrerun: npm run e2e');
    expect(await screenText(win, one)).not.toContain('deploy after lunch');
    await expect(win.locator('.side-row .row-note')).toHaveCount(1);

    // Another terminal's button switches the panel to its own, empty notepad.
    await show(win, two);
    await notesButton(win).click();
    await expect(text).toHaveValue('');
    await expect(text).toBeFocused();
    await win.keyboard.type('scratch');
    await expect(win.locator('.side-row .row-note')).toHaveCount(2);
    await expect.poll(() => saved(home)).toEqual({ [one]: 'deploy after lunch\nrerun: npm run e2e', [two]: 'scratch' });
    await win.screenshot({ path: 'test-results/notes.png' });

    // A terminal with notes shows a dot on its button while they are out of sight.
    await win.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(notesButton(win).locator('.badge, [class*="badge"]')).toHaveCount(1);

    await app.close();
    ({ app, win } = await launch(home));
    await show(win, one);
    await expect(win.locator('.side-row .row-note')).toHaveCount(2);
    await notesButton(win).click();
    await expect(win.locator('aside.notes textarea')).toHaveValue('deploy after lunch\nrerun: npm run e2e');

    // Closing the terminal closes its notes panel and deletes its notes; the other terminal keeps its own.
    await win.evaluate((id) => (window as unknown as Sb).__sb.daemon.send({ t: 'kill', id }), one);
    await expect(win.locator('aside.notes')).toHaveCount(0);
    await expect(win.locator('.side-row .row-note')).toHaveCount(1);
    await expect.poll(() => saved(home)).toEqual({ [two]: 'scratch' });

    // Notes of a terminal that is gone by the next launch are dropped too.
    await app.close();
    writeFileSync(join(home, 'notes.json'), JSON.stringify({ ...saved(home), ghost: 'left behind' }));
    ({ app, win } = await launch(home));
    await expect.poll(() => saved(home)).toEqual({ [two]: 'scratch' });
  } finally {
    await cleanup(home);
  }
});
