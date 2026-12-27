import { expect, test } from '@playwright/test';
import { alive, cleanup, command, daemonPid, launch, screenText, storeView, tempHome, typeInto } from './app';

test('terminals keep running when the app quits, and come back exact', async () => {
  const home = tempHome();
  try {
    let { app, win } = await launch(home);
    const first = await storeView(win);
    const id = first.focused!;
    const pid = first.sessions[id]!.pid;
    await typeInto(win, 'echo durable-$((6*7))\n');
    await expect.poll(() => screenText(win, id)).toContain('durable-42');

    await app.close();
    const daemon = daemonPid(home)!;
    expect(alive(daemon)).toBe(true);
    expect(alive(pid)).toBe(true);

    ({ app, win } = await launch(home));
    const again = await storeView(win);
    expect(again.focused).toBe(id);
    expect(again.sessions[id]!.pid).toBe(pid);
    await expect.poll(() => screenText(win, id)).toContain('durable-42');
    await typeInto(win, 'echo still-$((40+2))\n');
    await expect.poll(() => screenText(win, id)).toContain('still-42');
    await app.close();
  } finally {
    await cleanup(home);
  }
});

test('splits, names and colours survive a relaunch; the daemon restores after a crash', async () => {
  const home = tempHome();
  try {
    let { app, win } = await launch(home);
    await command(win, 'pane.splitRight');
    await command(win, 'pane.splitDown');
    await expect.poll(async () => Object.keys((await storeView(win)).sessions).length).toBe(3);
    await expect(win.locator('.pane')).toHaveCount(3);

    const view = await storeView(win);
    const named = view.focused!;
    await win.evaluate(
      ({ id }) => (window as unknown as { __sb: { daemon: { send(m: unknown): void } } }).__sb.daemon.send({ t: 'update', id, name: 'api server', color: 'crimson' }),
      { id: named },
    );
    await expect(win.locator('.pane.focused .pane-name')).toHaveText('api server');
    await typeInto(win, 'echo before-crash-$((3*3))\n');
    await expect.poll(() => screenText(win, named)).toContain('before-crash-9');

    await app.close();
    // Wait out one persist cycle, then crash the daemon the hard way.
    await new Promise((r) => setTimeout(r, 6_000));
    process.kill(daemonPid(home)!, 'SIGKILL');

    ({ app, win } = await launch(home));
    await expect(win.locator('.pane')).toHaveCount(3);
    const back = await storeView(win);
    expect(back.sessions[named]!.name).toBe('api server');
    expect(back.sessions[named]!.color).toBe('crimson');
    expect(back.sessions[named]!.restoredFrom).not.toBeNull();
    await expect.poll(() => screenText(win, named)).toContain('before-crash-9');
    await expect.poll(() => screenText(win, named)).toContain('restored');

    await command(win, 'wall.toggle');
    await expect(win.locator('.tile')).toHaveCount(3);
    await win.screenshot({ path: 'test-results/wall.png' });
    await app.close();
  } finally {
    await cleanup(home);
  }
});
