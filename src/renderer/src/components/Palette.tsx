import { Command } from 'cmdk';
import { useEffect, useState } from 'react';
import type { ClaudeSessionSummary } from '../../../preload/api';
import { allCommands, runCommand } from '../lib/commands';
import { ago, closedName, displayName, lamp, LAMP_LABEL, shortCwd } from '../lib/display';
import { createTerminal, reopenClosed, reveal } from '../state/actions';
import { useStore } from '../state/store';

export function Palette() {
  const open = useStore((s) => s.paletteOpen);
  const sessions = useStore((s) => s.sessions);
  const closed = useStore((s) => s.closed);
  const [history, setHistory] = useState<ClaudeSessionSummary[]>([]);
  useEffect(() => {
    if (!open) return;
    const roots = new Set<string>();
    for (const s of Object.values(useStore.getState().sessions)) roots.add(s.git?.root ?? s.cwd);
    void window.switchboard.claudeHistory([...roots]).then(setHistory);
  }, [open]);
  if (!open) return null;
  const close = () => useStore.getState().setUi({ paletteOpen: false });

  return (
    <div className="palette-backdrop" onMouseDown={close}>
      <Command
        className="palette"
        label="Command palette"
        loop
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      >
        <Command.Input autoFocus placeholder="a command, or a terminal by name or folder…" />
        <Command.List>
          <Command.Empty>no match</Command.Empty>
          <Command.Group heading="Terminals">
            {Object.values(sessions).map((s) => (
              <Command.Item
                key={s.id}
                value={`terminal ${displayName(s)} ${s.cwd} ${s.id}`}
                onSelect={() => {
                  close();
                  reveal(s.id);
                }}
              >
                <i className={`lamp ${lamp(s)}`} />
                <span className="p-name">{displayName(s)}</span>
                <span className="p-meta">
                  {shortCwd(s.cwd)} · {LAMP_LABEL[lamp(s)]}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
          {closed.length > 0 ? (
            <Command.Group heading="Reopen a closed terminal">
              {closed.map((c) => (
                <Command.Item
                  key={c.id}
                  value={`reopen closed ${closedName(c)} ${c.cwd} ${c.id}`}
                  onSelect={() => {
                    close();
                    void reopenClosed(c.id);
                  }}
                >
                  <span className="p-name">{closedName(c)}</span>
                  <span className="p-meta">
                    closed {ago(c.closedAt)} · {shortCwd(c.cwd)}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          ) : null}
          {history.length > 0 ? (
            <Command.Group heading="Resume a Claude session">
              {history.map((h) => (
                <Command.Item
                  key={h.id}
                  value={`claude resume ${h.title} ${h.cwd} ${h.branch ?? ''} ${h.id}`}
                  onSelect={() => {
                    close();
                    void createTerminal('here', { cwd: h.cwd, startup: { kind: 'claude-resume', sessionId: h.id } });
                  }}
                >
                  <span className="p-name">{h.title}</span>
                  <span className="p-meta">
                    {h.branch ?? shortCwd(h.cwd)} · {ago(h.updatedAt)}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          ) : null}
          <Command.Group heading="Commands">
            {allCommands()
              .filter((c) => c.id !== 'palette.open')
              .map((c) => (
                <Command.Item
                  key={c.id}
                  value={`${c.title} ${c.id}`}
                  onSelect={() => {
                    close();
                    runCommand(c.id);
                  }}
                >
                  <span className="p-name">{c.title}</span>
                  {c.keys ? <kbd>{c.keys}</kbd> : null}
                </Command.Item>
              ))}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}

