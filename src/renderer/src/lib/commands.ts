import { applyLayout, createTerminal, detachFocused, killFocused, newGroupWith, reopenLastClosed, restartFocused, reveal, saveFocusedAsService, toggleBrowser, toggleChanges, toggleNotes } from '../state/actions';
import { PRESET_LABEL, PRESETS } from '../state/layout';
import { needsYou } from '../state/attention';
import { focusedSessionId, useStore } from '../state/store';
import { THEME_LABEL, THEMES } from '../theme/themes';
import { pool } from './terminals';

export interface Command {
  id: string;
  title: string;
  keys?: string;
  run(): void;
}

const registry = new Map<string, Command>();

export function register(cmds: Command[]): void {
  for (const c of cmds) registry.set(c.id, c);
}

export function runCommand(id: string): void {
  registry.get(id)?.run();
}

export function allCommands(): Command[] {
  return [...registry.values()];
}

const st = () => useStore.getState();
const focusedEntry = () => {
  const id = focusedSessionId(st());
  return id ? pool.get(id) : undefined;
};

export function registerCoreCommands(): void {
  register([
    { id: 'terminal.new', title: 'New Terminal', keys: '⌘T', run: () => void createTerminal('here') },
    { id: 'terminal.reopenClosed', title: 'Reopen the Last Closed Terminal', keys: '⇧⌘T', run: reopenLastClosed },
    {
      id: 'group.newFromFocused',
      title: 'New Group with This Terminal',
      keys: '⌥⌘G',
      run: () => {
        const id = focusedSessionId(st());
        if (id) newGroupWith([id]);
      },
    },
    {
      id: 'host.restart',
      title: 'Restart the Terminal Host (screens come back; running commands stop)',
      run: () => void window.switchboard.restartHost(),
    },
    { id: 'pane.splitRight', title: 'Split Right', keys: '⌘D', run: () => void createTerminal('row') },
    { id: 'pane.splitDown', title: 'Split Down', keys: '⇧⌘D', run: () => void createTerminal('col') },
    { id: 'pane.close', title: 'Close Terminal (End Its Process)', keys: '⌘W', run: killFocused },
    { id: 'pane.detach', title: 'Detach Terminal to Background', keys: '⇧⌘W', run: detachFocused },
    { id: 'pane.zoom', title: 'Zoom Pane', keys: '⇧⌘↩', run: () => st().toggleZoom() },
    { id: 'pane.focusLeft', title: 'Focus Pane Left', keys: '⌥⌘←', run: () => st().moveFocus('left') },
    { id: 'pane.focusRight', title: 'Focus Pane Right', keys: '⌥⌘→', run: () => st().moveFocus('right') },
    { id: 'pane.focusUp', title: 'Focus Pane Up', keys: '⌥⌘↑', run: () => st().moveFocus('up') },
    { id: 'pane.focusDown', title: 'Focus Pane Down', keys: '⌥⌘↓', run: () => st().moveFocus('down') },
    { id: 'terminal.next', title: 'Next Terminal', keys: '⇧⌘]', run: () => st().cycleTerminal(1) },
    { id: 'terminal.prev', title: 'Previous Terminal', keys: '⇧⌘[', run: () => st().cycleTerminal(-1) },
    ...[1, 2, 3, 4].map((n) => ({
      id: `pane.focus.${n}`,
      title: `Focus Pane ${n}`,
      keys: `⌘${n}`,
      run: () => st().focusPaneIndex(n - 1),
    })),
    ...PRESETS.map((kind, i) => ({
      id: `layout.${kind}`,
      title: `Layout: ${PRESET_LABEL[kind]}`,
      keys: `⌥⌘${i + 1}`,
      run: () => void applyLayout(kind),
    })),
    {
      id: 'terminal.rename',
      title: 'Rename Terminal',
      keys: '⇧⌘R',
      run: () => st().setUi({ renamingSessionId: focusedSessionId(st()) }),
    },
    { id: 'terminal.restart', title: 'Restart Terminal', run: restartFocused },
    { id: 'service.saveFocused', title: 'Save Last Command as a Service', run: saveFocusedAsService },
    {
      id: 'attention.next',
      title: 'Go to the Terminal Waiting Longest for You',
      keys: '⌘J',
      run: () => {
        const next = needsYou()[0];
        if (next) reveal(next.id);
      },
    },
    { id: 'terminal.clear', title: 'Clear Terminal', keys: '⌘K', run: () => focusedEntry()?.term.clear() },
    { id: 'blocks.prev', title: 'Jump to Previous Command', keys: '⌘↑', run: () => focusedEntry()?.blocks.jump(-1) },
    { id: 'blocks.next', title: 'Jump to Next Command', keys: '⌘↓', run: () => focusedEntry()?.blocks.jump(1) },
    { id: 'font.bigger', title: 'Bigger Text', keys: '⌘=', run: () => setFont(st().prefs.fontSize + 1) },
    { id: 'font.smaller', title: 'Smaller Text', keys: '⌘-', run: () => setFont(st().prefs.fontSize - 1) },
    { id: 'font.reset', title: 'Actual Size', keys: '⌘0', run: () => setFont(13.5) },
    { id: 'wall.toggle', title: 'Toggle the Wall', keys: '⇧⌘G', run: () => st().setUi({ wall: !st().wall }) },
    { id: 'sidebar.toggle', title: 'Toggle Sidebar', keys: '⌘B', run: () => st().setPrefs({ sidebar: !st().prefs.sidebar }) },
    { id: 'changes.toggle', title: 'Changes: Git Diff of This Terminal’s Folder', keys: '⌥⌘C', run: () => toggleChanges(focusedSessionId(st())) },
    { id: 'notes.toggle', title: 'Notes: This Terminal’s Notes', keys: '⌥⌘N', run: () => toggleNotes(focusedSessionId(st())) },
    { id: 'browser.toggle', title: 'Browser: Show or Hide the Built-in Browser', keys: '⌥⌘B', run: toggleBrowser },
    { id: 'palette.open', title: 'Command Palette', keys: '⌘P', run: () => st().setUi({ paletteOpen: true }) },
    { id: 'settings.open', title: 'Settings', keys: '⌘,', run: () => st().setUi({ settingsOpen: true }) },
    {
      id: 'composer.toggle',
      title: 'Composer (multi-line input)',
      keys: '⌘I',
      run: () => st().setUi({ composerSessionId: st().composerSessionId ? null : focusedSessionId(st()) }),
    },
    {
      id: 'pane.broadcast',
      title: 'Toggle Broadcast Input to This Tab',
      keys: '⌥⌘I',
      run: () => st().toggleBroadcast(),
    },
    {
      id: 'theme.next',
      title: 'Next Theme',
      run: () => st().setPrefs({ theme: THEMES[(THEMES.indexOf(st().prefs.theme) + 1) % THEMES.length]! }),
    },
    {
      id: 'effects.scanlines',
      title: 'Toggle CRT Scanlines',
      run: () => st().setPrefs({ scanlines: !st().prefs.scanlines }),
    },
    {
      id: 'keys.optionMeta',
      title: 'Toggle Option as Meta Key',
      run: () => st().setPrefs({ optionIsMeta: !st().prefs.optionIsMeta }),
    },
    ...THEMES.map((name) => ({
      id: `theme.${name}`,
      title: `Theme: ${THEME_LABEL[name]}`,
      run: () => st().setPrefs({ theme: name }),
    })),
  ]);
  window.switchboard.onCommand(runCommand);
}

function setFont(px: number): void {
  st().setPrefs({ fontSize: Math.min(28, Math.max(9, px)) });
}
