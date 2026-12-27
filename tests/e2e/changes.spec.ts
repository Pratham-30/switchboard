import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, launch, tempHome } from './app';

function fixtureRepo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sbr-')));
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args]);
  git('init', '-q', '-b', 'master');
  const lines = Array.from({ length: 40 }, (_, i) => `export const value${i + 1} = ${i + 1};`);
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/app.ts'), `${lines.join('\n')}\n`);
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  lines[19] = 'export const value20 = computeTotal(20);';
  lines.splice(30, 0, 'export const added = true;');
  writeFileSync(join(dir, 'src/app.ts'), `${lines.join('\n')}\n`);
  writeFileSync(join(dir, 'notes.md'), 'a new file\n');
  return dir;
}

test('Changes: the pane button opens a right panel with the files and a diff, unified and side by side', async () => {
  const home = tempHome();
  const repo = fixtureRepo();
  try {
    const { app, win } = await launch(home);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1600, 950));
    await win.evaluate(async (cwd) => {
      const sb = (window as unknown as { __sb: { daemon: { create(o: unknown): Promise<{ id: string }> }; store: { getState(): { upsertSession(m: unknown): void; show(id: string): void } } } }).__sb;
      const meta = await sb.daemon.create({ cols: 100, rows: 30, cwd });
      sb.store.getState().upsertSession(meta);
      sb.store.getState().show(meta.id);
    }, repo);

    const stageBefore = await win.locator('.stage').boundingBox();
    await win.locator('.pane.focused .pane-tools button[aria-label^="Changes"]').click();
    const panel = win.locator('aside.changes');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.changes-file')).toHaveCount(2);
    await expect(panel.locator('.changes-sum')).toContainText('2 files');
    await expect(panel.locator('.changes-file').nth(0)).toContainText('notes.md');
    await expect(panel.locator('.changes-dir')).toContainText('src/');
    const stageAfter = await win.locator('.stage').boundingBox();
    expect(stageAfter!.width).toBeLessThan(stageBefore!.width - 300);

    await panel.locator('.changes-file', { hasText: 'app.ts' }).click();
    await expect(panel.locator('.changes-path')).toHaveText('src/app.ts');
    await expect(panel.locator('.d-row.d-add', { hasText: 'computeTotal(20)' })).toBeVisible();
    await expect(panel.locator('.d-row.d-add', { hasText: 'computeTotal(20)' }).locator('mark.w')).toHaveText(['computeTotal(', ')']);
    await expect(panel.locator('.d-row.d-add', { hasText: 'export const added = true;' })).toBeVisible();
    const folds = panel.locator('.d-fold');
    await expect(folds).toHaveCount(3);
    const before = await panel.locator('.d-row').count();
    await folds.first().click();
    await expect.poll(() => panel.locator('.d-row').count()).toBeGreaterThan(before);
    await win.screenshot({ path: 'test-results/changes-unified.png' });

    await panel.locator('.changes-bar button[aria-label^="Side by side"]').click();
    await expect(panel.locator('.diff-split .d-pair').first()).toBeVisible();
    // One row across the full width, a line high: not squeezed into a column.
    const row = (await panel.locator('.diff-split .d-pair').first().boundingBox())!;
    const diffBox = (await panel.locator('.diff').boundingBox())!;
    expect(row.width).toBeGreaterThan(diffBox.width * 0.9);
    expect(row.height).toBeLessThan(40);
    await expect(panel.locator('.d-pair .d-del', { hasText: 'export const value20 = 20;' })).toBeVisible();
    await win.screenshot({ path: 'test-results/changes-split.png' });

    await panel.locator('.changes-bar .seg button', { hasText: 'Branch' }).click();
    await expect(panel.locator('.changes-empty')).toContainText('You are on master itself');
    await panel.locator('.changes-bar .seg button', { hasText: 'Uncommitted' }).click();
    await expect(panel.locator('.changes-file')).toHaveCount(2);

    await panel.locator('.changes-file').first().focus();
    await win.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await app.close();
  } finally {
    await cleanup(home);
    rmSync(repo, { recursive: true, force: true });
  }
});
