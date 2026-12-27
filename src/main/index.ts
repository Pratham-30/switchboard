import { app, BrowserWindow, dialog, ipcMain, Menu, Notification } from 'electron';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { version as appVersion } from '../../package.json';
import { resolvePaths } from '../shared/paths';
import { Bridge } from './bridge';
import { clearProfile, guardWebview, installedBrowsers, openOutside, setBrowserConfig, setupGuest } from './browser';
import { fileDiff, listChanges } from './changes';
import { NOTE_MAX, Notes } from './notes';
import { claudeHistory, claudeStatus, setClaudeConnected } from './claude';
import { UiState } from './ui-state';
import { loadWindowState, trackWindowState } from './window-state';
import { DaemonLink } from './daemon-link';
import { buildMenu } from './menu';

// Dev builds get their own daemon and data, so hacking on Switchboard never touches the terminals you work in.
process.env.SWITCHBOARD_HOME ||= join(homedir(), app.isPackaged ? '.switchboard' : '.switchboard-dev');
const paths = resolvePaths();
// Layout and prefs live beside the daemon's data, so each home (dev, tests) is fully isolated.
app.setPath('userData', join(paths.home, 'electron'));
const daemon = new DaemonLink(paths, join(__dirname, 'daemon.js'));
const bridges = new Map<number, Bridge>();
const uiState = new UiState(join(paths.home, 'ui-state.json'));
const terminalNotes = new Notes(join(paths.home, 'notes.json'));
const windowStateFile = join(paths.home, 'window.json');
/** webContents id -> window index; index 0 is the primary window, which restores the saved layout. */
const windowIndex = new Map<number, number>();

// Held until clicked or closed; a collected Notification loses its click handler.
const notes = new Set<Notification>();
const e2eNotes: Array<{ title: string; body: string; sessionId: string }> = [];
if (process.env.SWITCHBOARD_E2E) (globalThis as Record<string, unknown>).__sbNotifications = e2eNotes;

function notify(win: BrowserWindow | null, n: { title: string; body: string; sessionId: string }): void {
  if (process.env.SWITCHBOARD_E2E) e2eNotes.push(n);
  const note = new Notification({ title: n.title.slice(0, 120), body: n.body.slice(0, 300) });
  notes.add(note);
  note.on('click', () => {
    notes.delete(note);
    if (!win || win.isDestroyed()) return;
    win.show();
    win.focus();
    win.webContents.send('sb:reveal', n.sessionId);
  });
  note.on('close', () => notes.delete(note));
  note.show();
}

// The lowest free index: a window opened after the last one closed (Dock click) is the primary again.
function freeIndex(): number {
  const used = new Set(windowIndex.values());
  let i = 0;
  while (used.has(i)) i += 1;
  return i;
}

function createWindow(): BrowserWindow {
  const index = freeIndex();
  const query: Record<string, string> = { w: String(index) };
  if (process.env.SWITCHBOARD_E2E) query.e2e = '1';
  const saved = index === 0 ? loadWindowState(windowStateFile) : null;
  const win = new BrowserWindow({
    ...(saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : { width: 1360, height: 860 }),
    minWidth: 760,
    minHeight: 460,
    backgroundColor: '#000502',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 13 },
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webviewTag: true,
      // A hidden window must keep acking output, or flow control would stall its shells.
      backgroundThrottling: false,
    },
  });
  const id = win.webContents.id;
  windowIndex.set(id, index);
  const bridge = new Bridge(win, daemon);
  bridges.set(id, bridge);
  if (index === 0) trackWindowState(win, windowStateFile);
  win.on('closed', () => {
    windowIndex.delete(id);
    bridges.delete(id);
    bridge.dispose();
    uiState.flush();
  });
  win.once('ready-to-show', () => {
    if (saved?.maximized) win.maximize();
    if (saved?.fullscreen) win.setFullScreen(true);
    // show() activates the app; a test window must never take the keyboard from whoever is using the Mac.
    if (process.env.SWITCHBOARD_E2E) win.showInactive();
    else win.show();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      openOutside(url);
    }
  });
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    if (!guardWebview(prefs, params)) e.preventDefault();
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}?${new URLSearchParams(query)}`);
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { query });
  return win;
}

async function quitAndEndAll(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: 'End every terminal and quit?',
    detail: 'Running commands, servers and Claude sessions will be stopped. Quitting normally keeps them running.',
    buttons: ['End All and Quit', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  await daemon.shutdown();
  app.quit();
}

void app.whenReady().then(() => {
  Menu.setApplicationMenu(
    buildMenu({
      newWindow: () => createWindow(),
      quitAndEndAll: () => void quitAndEndAll(),
      command: (win, command) => (win ?? BrowserWindow.getFocusedWindow())?.webContents.send('sb:command', command),
    }),
  );
  ipcMain.handle('sb:reconnect', (e) => bridges.get(e.sender.id)?.connect());
  ipcMain.handle('sb:open-external', (_e, url: unknown) => openOutside(url));
  // Every other window hears a notes change; the one that typed it already shows it.
  const tellNotes = (from: number | null, id: string, text: string) => {
    for (const w of BrowserWindow.getAllWindows()) if (w.webContents.id !== from) w.webContents.send('sb:note-changed', { id, text });
  };
  ipcMain.handle('sb:notes', () => terminalNotes.all());
  ipcMain.handle('sb:note-set', (e, id: unknown, text: unknown) => {
    if (terminalNotes.set(id, text)) tellNotes(e.sender.id, id as string, (text as string).slice(0, NOTE_MAX));
  });
  ipcMain.handle('sb:note-remove', (_e, id: unknown) => {
    if (terminalNotes.remove(id)) tellNotes(null, id as string, '');
  });
  ipcMain.handle('sb:notes-prune', (_e, liveIds: unknown) => {
    for (const id of terminalNotes.prune(liveIds)) tellNotes(null, id, '');
  });
  ipcMain.handle('sb:browser-config', (_e, config: unknown) => setBrowserConfig(config));
  ipcMain.handle('sb:browser-apps', () => installedBrowsers());
  ipcMain.handle('sb:browser-clear', (_e, profileId: unknown, scope: unknown) => clearProfile(profileId, scope === 'memory' ? 'memory' : 'all'));
  app.on('web-contents-created', (_e, wc) => {
    if (wc.getType() === 'webview') setupGuest(wc);
  });
  ipcMain.handle('sb:notify', (e, n: unknown) => {
    const v = n as { title?: unknown; body?: unknown; sessionId?: unknown } | null;
    if (!v || typeof v.title !== 'string' || typeof v.sessionId !== 'string') return;
    notify(BrowserWindow.fromWebContents(e.sender), { title: v.title, body: typeof v.body === 'string' ? v.body : '', sessionId: v.sessionId });
  });
  ipcMain.on('sb:state-load', (e) => {
    e.returnValue = uiState.load();
  });
  ipcMain.on('sb:state-save', (e, json: unknown) => {
    if (typeof json === 'string' && json.length < 8_000_000) uiState.save(json, windowIndex.get(e.sender.id) === 0);
  });
  // Not app.getVersion(): launched as `electron out/main/index.js` that reports Electron's own version.
  ipcMain.on('sb:app-version', (e) => {
    e.returnValue = appVersion;
  });
  ipcMain.handle('sb:restart-host', async () => {
    await daemon.restartHost();
    for (const b of bridges.values()) void b.connect();
  });
  ipcMain.handle('sb:claude-status', () => claudeStatus());
  ipcMain.handle('sb:claude-connect', (e, on: unknown) => setClaudeConnected(BrowserWindow.fromWebContents(e.sender), on === true));
  ipcMain.handle('sb:claude-history', (_e, roots: unknown) =>
    claudeHistory(Array.isArray(roots) ? roots.filter((r): r is string => typeof r === 'string' && r.startsWith('/')) : []),
  );
  ipcMain.handle('sb:changes', (_e, cwd: unknown, mode: unknown) =>
    typeof cwd === 'string' ? listChanges(cwd, mode === 'branch' ? 'branch' : 'uncommitted') : { ok: false, reason: 'error', message: 'no folder' },
  );
  ipcMain.handle('sb:changes-diff', (_e, cwd: unknown, mode: unknown, file: unknown) => {
    const f = (file ?? {}) as { path?: unknown; oldPath?: unknown; kind?: unknown };
    if (typeof cwd !== 'string') return { ok: false, message: 'no folder' };
    return fileDiff(cwd, mode === 'branch' ? 'branch' : 'uncommitted', { path: f.path, oldPath: f.oldPath ?? null, kind: f.kind });
  });
  ipcMain.handle('sb:badge', (_e, count: unknown) => {
    app.dock?.setBadge(typeof count === 'number' && count > 0 ? String(count) : '');
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  uiState.flush();
  terminalNotes.flush();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
