import { runCommand } from '../lib/commands';
import { applyLayout, createTerminal, dockShowing, groupMembers, showGroup } from '../state/actions';
import { PRESET_LABEL, PRESETS, presetOf, type PresetKind } from '../state/layout';
import { focusedSessionId, groupOf, useStore } from '../state/store';
import { SESSION_HEX } from '../theme/themes';
import type { CSSProperties } from 'react';
import { THEME_LABEL } from '../theme/themes';
import { Icon, ToolButton, type IconName } from './Icon';

const PRESET_ICON: Record<PresetKind, IconName> = {
  single: 'single',
  columns: 'columns',
  rows: 'rows',
  mainSide: 'mainSide',
  grid: 'grid',
};

export function TitleBar() {
  const wall = useStore((s) => s.wall);
  const browserEnabled = useStore((s) => s.prefs.browserEnabled);
  const browserOn = useStore((s) => dockShowing(s) === 'browser');
  const preset = useStore((s) => (s.tabs[0] ? presetOf(s.tabs[0].root) : null));
  const broadcasting = useStore((s) => s.tabs[0] !== undefined && s.broadcastTabIds.includes(s.tabs[0].id));
  const connection = useStore((s) => s.connection);
  const theme = useStore((s) => s.prefs.theme);
  const sidebar = useStore((s) => s.prefs.sidebar);
  const hostStale = connection.state === 'live' && connection.daemonVersion !== window.switchboard.appVersion;
  const group = useStore((s) => groupOf(s.sessions[focusedSessionId(s) ?? ''], s.groups));
  const groupSize = useStore((s) => (group ? Object.values(s.sessions).filter((x) => x.workspaceId === group.id).length : 0));

  return (
    <div className="titlebar">
      <span className="wordmark">Switchboard</span>
      <div className="toolgroup no-drag" role="toolbar" aria-label="Layout">
        {PRESETS.map((k, i) => (
          <ToolButton
            key={k}
            icon={PRESET_ICON[k]}
            tip={`Layout: ${PRESET_LABEL[k]}`}
            keys={`⌥⌘${i + 1}`}
            on={!wall && preset === k}
            onClick={() => void applyLayout(k)}
          />
        ))}
      </div>
      <div className="toolgroup no-drag" role="toolbar" aria-label="Terminal">
        <ToolButton icon="plus" tip="New terminal in the focused slot" keys="⌘T" onClick={() => void createTerminal('here')} />
        <ToolButton icon="splitRight" tip="Split right: a new terminal beside this one" keys="⌘D" onClick={() => void createTerminal('row')} />
        <ToolButton icon="splitDown" tip="Split down: a new terminal below this one" keys="⇧⌘D" onClick={() => void createTerminal('col')} />
        <ToolButton
          icon="broadcast"
          tip={broadcasting ? 'Stop broadcasting' : 'Broadcast: type into every terminal on screen at once'}
          keys="⌥⌘I"
          on={broadcasting}
          onClick={() => runCommand('pane.broadcast')}
        />
      </div>
      {group ? (
        <button
          type="button"
          className="top-group no-drag"
          style={{ '--group-color': SESSION_HEX[group.color] } as CSSProperties}
          data-tip={`Group "${group.name}": click to lay out its ${Math.min(4, groupMembers(group.id).length)} terminals`}
          onClick={() => showGroup(group.id)}
        >
          <Icon name="group" />
          <span className="top-group-name">{group.name}</span>
          <span className="top-group-count">{groupSize}</span>
        </button>
      ) : null}
      <span className="spacer" />
      <div className="toolgroup no-drag" role="toolbar" aria-label="App">
        <ToolButton icon="sidebar" tip={sidebar ? 'Hide the terminal list' : 'Show the terminal list'} keys="⌘B" on={sidebar} onClick={() => runCommand('sidebar.toggle')} />
        <ToolButton icon="wall" tip="The Wall: every terminal live at once" keys="⇧⌘G" on={wall} onClick={() => runCommand('wall.toggle')} />
        {browserEnabled ? (
          <ToolButton icon="globe" tip="Browser: links you click open here, beside the terminals" keys="⌥⌘B" on={browserOn} onClick={() => runCommand('browser.toggle')} />
        ) : null}
        <ToolButton icon="composer" tip="Composer: write a long command or a Claude prompt" keys="⌘I" onClick={() => runCommand('composer.toggle')} />
        <ToolButton icon="list" tip="Command palette: every action, terminal and Claude session" keys="⌘P" onClick={() => runCommand('palette.open')} />
        <ToolButton icon="theme" tip={`Theme: ${THEME_LABEL[theme]} (click for the next one)`} onClick={() => runCommand('theme.next')} />
        <ToolButton
          icon="gear"
          tip={hostStale ? 'Settings: an updated terminal host is ready' : 'Settings: every option and shortcut'}
          keys="⌘,"
          badge={hostStale}
          onClick={() => runCommand('settings.open')}
        />
      </div>
      <span
        className="daemon-state no-drag"
        data-tip={connection.state === 'live' ? `Terminal host running (pid ${connection.daemonPid}); terminals survive quitting` : `Terminal host: ${connection.state}`}
      >
        <i className={`lamp ${connection.state === 'live' ? 'running' : 'needs'}`} />
      </span>
    </div>
  );
}
