import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';

export interface MenuActions {
  newWindow(): void;
  quitAndEndAll(): void;
  command(win: BrowserWindow | undefined, command: string): void;
}

// Accelerators route to renderer commands, so the palette and the menu share one registry.
export function buildMenu(actions: MenuActions): Menu {
  const cmd = (label: string, command: string, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: (_item, win) => actions.command(win as BrowserWindow | undefined, command),
  });

  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        cmd('Settings…', 'settings.open', 'CmdOrCtrl+,'),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: 'Quit (Terminals Keep Running)', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
        { label: 'Quit and End All Terminals…', click: () => actions.quitAndEndAll() },
      ],
    },
    {
      label: 'Shell',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => actions.newWindow() },
        cmd('New Terminal', 'terminal.new', 'CmdOrCtrl+T'),
        cmd('Reopen Closed Terminal', 'terminal.reopenClosed', 'CmdOrCtrl+Shift+T'),
        cmd('New Group with This Terminal', 'group.newFromFocused', 'CmdOrCtrl+Alt+G'),
        cmd('Split Right', 'pane.splitRight', 'CmdOrCtrl+D'),
        cmd('Split Down', 'pane.splitDown', 'CmdOrCtrl+Shift+D'),
        { type: 'separator' },
        cmd('Close Terminal', 'pane.close', 'CmdOrCtrl+W'),
        cmd('Detach to Background', 'pane.detach', 'CmdOrCtrl+Shift+W'),
        cmd('Broadcast Input to Tab', 'pane.broadcast', 'CmdOrCtrl+Alt+I'),
        { type: 'separator' },
        cmd('Rename Terminal…', 'terminal.rename', 'CmdOrCtrl+Shift+R'),
        cmd('Restart Terminal', 'terminal.restart'),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        cmd('Find…', 'terminal.find', 'CmdOrCtrl+F'),
        cmd('Clear Terminal', 'terminal.clear', 'CmdOrCtrl+K'),
      ],
    },
    {
      label: 'View',
      submenu: [
        cmd('Command Palette…', 'palette.open', 'CmdOrCtrl+P'),
        cmd('Composer', 'composer.toggle', 'CmdOrCtrl+I'),
        cmd('Wall', 'wall.toggle', 'CmdOrCtrl+Shift+G'),
        cmd('Toggle Sidebar', 'sidebar.toggle', 'CmdOrCtrl+B'),
        cmd('Changes', 'changes.toggle', 'CmdOrCtrl+Alt+C'),
        cmd('Browser', 'browser.toggle', 'CmdOrCtrl+Alt+B'),
        cmd('Notes', 'notes.toggle', 'CmdOrCtrl+Alt+N'),
        cmd('Zoom Pane', 'pane.zoom', 'CmdOrCtrl+Shift+Enter'),
        cmd('Focus Pane Left', 'pane.focusLeft', 'CmdOrCtrl+Alt+Left'),
        cmd('Focus Pane Right', 'pane.focusRight', 'CmdOrCtrl+Alt+Right'),
        cmd('Focus Pane Up', 'pane.focusUp', 'CmdOrCtrl+Alt+Up'),
        cmd('Focus Pane Down', 'pane.focusDown', 'CmdOrCtrl+Alt+Down'),
        { type: 'separator' },
        cmd('Next Terminal Needing You', 'attention.next', 'CmdOrCtrl+J'),
        cmd('Previous Command', 'blocks.prev', 'CmdOrCtrl+Up'),
        cmd('Next Command', 'blocks.next', 'CmdOrCtrl+Down'),
        { type: 'separator' },
        cmd('Bigger Text', 'font.bigger', 'CmdOrCtrl+='),
        cmd('Smaller Text', 'font.smaller', 'CmdOrCtrl+-'),
        cmd('Actual Size', 'font.reset', 'CmdOrCtrl+0'),
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        cmd('Next Terminal', 'terminal.next', 'CmdOrCtrl+Shift+]'),
        cmd('Previous Terminal', 'terminal.prev', 'CmdOrCtrl+Shift+['),
        ...[1, 2, 3, 4].map((n) => cmd(`Focus Pane ${n}`, `pane.focus.${n}`, `CmdOrCtrl+${n}`)),
        { type: 'separator' },
        cmd('One Terminal', 'layout.single', 'CmdOrCtrl+Alt+1'),
        cmd('Side by Side', 'layout.columns', 'CmdOrCtrl+Alt+2'),
        cmd('One Above the Other', 'layout.rows', 'CmdOrCtrl+Alt+3'),
        cmd('One Big, Two Stacked', 'layout.mainSide', 'CmdOrCtrl+Alt+4'),
        cmd('Grid of Four', 'layout.grid', 'CmdOrCtrl+Alt+5'),
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}
