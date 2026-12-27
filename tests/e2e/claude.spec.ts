import { expect, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOOK_COMMAND } from '../../src/main/claude-hooks';
import { cleanup, command, launch, storeView, tempHome, typeInto } from './app';

const SID = '3f2c8a10-1b2c-4d5e-8f90-a1b2c3d4e5f6';

test('Claude needs-you: connect, lamp, notification, badge, Cmd+J, answer, disconnect', async () => {
  const home = tempHome();
  const claudeDir = mkdtempSync(join(tmpdir(), 'sbc-'));
  const settings = join(claudeDir, 'settings.json');
  const original = '{\n  "model": "opus"\n}\n';
  writeFileSync(settings, original);
  writeFileSync(join(claudeDir, 'hook.sh'), HOOK_COMMAND);
  writeFileSync(join(claudeDir, 'prompt.json'), JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: SID }));
  writeFileSync(
    join(claudeDir, 'perm.json'),
    JSON.stringify({ hook_event_name: 'Notification', session_id: SID, notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }),
  );
  const { app, win } = await launch(home, { SWITCHBOARD_CLAUDE_SETTINGS: settings });
  try {
    await command(win, 'settings.open');
    await win.getByRole('button', { name: 'connect' }).click();
    await expect(win.getByRole('button', { name: 'disconnect' })).toBeVisible();
    const connected = JSON.parse(readFileSync(settings, 'utf8'));
    expect(connected.model).toBe('opus');
    expect(Object.keys(connected.hooks)).toEqual(['SessionStart', 'UserPromptSubmit', 'Notification', 'Stop', 'SessionEnd']);
    expect(readdirSync(claudeDir).some((f) => f.startsWith('settings.json.switchboard-backup-'))).toBe(true);
    await win.keyboard.press('Escape');

    const agent = (await storeView(win)).focused!;
    await typeInto(win, `sleep 1; sh ${claudeDir}/hook.sh < ${claudeDir}/prompt.json; sh ${claudeDir}/hook.sh < ${claudeDir}/perm.json\n`);
    await command(win, 'terminal.new');

    const notes = () => app.evaluate(() => (globalThis as unknown as { __sbNotifications?: Array<{ title: string; body: string; sessionId: string }> }).__sbNotifications ?? []);
    await expect.poll(notes, { timeout: 15_000 }).toContainEqual(
      expect.objectContaining({ sessionId: agent, body: 'Claude needs your permission to use Bash', title: expect.stringContaining('needs you') }),
    );
    await expect.poll(() => app.evaluate(({ app: a }) => a.dock?.getBadge() ?? '')).toBe('1');
    await expect(win.locator('.side-group.alert .side-row')).toHaveCount(1);
    await win.screenshot({ path: 'test-results/needs-you.png' });

    await command(win, 'attention.next');
    await expect.poll(async () => (await storeView(win)).focused).toBe(agent);
    await typeInto(win, '1');
    await expect.poll(() => app.evaluate(({ app: a }) => a.dock?.getBadge() ?? '')).toBe('');

    await command(win, 'settings.open');
    await win.getByRole('button', { name: 'disconnect' }).click();
    await expect(win.getByRole('button', { name: 'connect' })).toBeVisible();
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual(JSON.parse(original));
  } finally {
    await app.close();
    await cleanup(home);
    rmSync(claudeDir, { recursive: true, force: true });
  }
});
