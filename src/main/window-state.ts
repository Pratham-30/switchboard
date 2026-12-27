import { screen, type BrowserWindow } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';

export interface WindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
}

/** The last saved bounds, if they still land on a connected display. */
export function loadWindowState(file: string): WindowState | null {
  let s: WindowState;
  try {
    s = JSON.parse(readFileSync(file, 'utf8')) as WindowState;
  } catch {
    return null;
  }
  if (![s.x, s.y, s.width, s.height].every(Number.isFinite) || s.width < 400 || s.height < 300) return null;
  const visible = screen.getAllDisplays().some(({ workArea: a }) => s.x < a.x + a.width - 80 && s.x + s.width > a.x + 80 && s.y < a.y + a.height - 40 && s.y + s.height > a.y);
  return visible ? s : null;
}

export function trackWindowState(win: BrowserWindow, file: string): void {
  const save = () => {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    const state: WindowState = { ...b, maximized: win.isMaximized(), fullscreen: win.isFullScreen() };
    try {
      writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    } catch {
      // Losing a window position is not worth an error.
    }
  };
  for (const ev of ['resized', 'moved', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'close'] as const) {
    win.on(ev as 'resized', save);
  }
}
