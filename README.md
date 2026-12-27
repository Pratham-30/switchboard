# Switchboard

A terminal for running many shells and Claude Code sessions at once, on macOS.

- **Terminals outlive the app.** Quit, crash or update the app and every shell, dev server and Claude session keeps
  running. Reopen it and the screens are exact. If the Mac reboots, layout, names, colours and screens come back.
- **Many at once:** tabs, splits, zoom, broadcast input, and the Wall, a live grid of every terminal.
- **Session management:** rename and colour terminals, detach them to the background, bring them into any tab, and
  keep them in a sidebar grouped by git workspace with branch and ticket.
- **Claude Code aware:** each terminal shows working, needs you or done. You get a notification and a dock badge,
  ⌘J jumps to whoever is waiting, and past sessions can be resumed.
- **Command blocks:** exit and duration per command, copy output, rerun, and ⌘↑/⌘↓ to jump between commands.
- **Services:** save a dev-server command once, then start, stop or restart it from the sidebar.
- **Composer:** ⌘I opens a multi-line editor that sends into the shell or into Claude.
- **Changes:** ⌥⌘C, or the diff button on a terminal, opens that folder's git diff in a panel on the right: the
  changed files, then unified or side-by-side diffs with changed words marked. Uncommitted work, or the whole branch
  against master. Read-only.
- **Themes:** Matrix, Gothic, Cyber, Ocean and Minimal, all contrast-checked.

| Keys | |
|---|---|
| ⌘T / ⌘D / ⇧⌘D | new tab / split right / split down |
| ⌘W / ⇧⌘W | end terminal / detach it to the background |
| ⌥⌘ arrows, ⇧⌘↩ | move between panes, zoom a pane |
| ⌘P | command palette (terminals, Claude sessions, every action) |
| ⇧⌘G | the Wall |
| ⌘J | next terminal that needs you |
| ⌘I | composer |
| ⌥⌘I | broadcast input to this tab |
| ⌘K | clear |
| ⌘, | settings (theme, font, effects, Claude Code) |

## Getting Started

Requires macOS and Node.js (plus Xcode Command Line Tools if `node-pty` needs to build from source).

```bash
npm install         # postinstall fixes node-pty's spawn-helper exec bit
npm run dev         # run in dev mode (data in ~/.switchboard-dev)
npm run typecheck   # type-check main/daemon/preload and renderer
npm test            # Vitest unit and daemon/zsh integration tests
npm run e2e         # build and run Playwright E2E tests in temp homes
npm run dist:dir    # build unsigned dist/mac-arm64/Switchboard.app (data in ~/.switchboard)
```

Architecture notes and debugging conventions: see `CLAUDE.md`.

## Data & Privacy

- Runtime state lives in `~/.switchboard` (packaged app) or `~/.switchboard-dev` (dev mode). Override with `SWITCHBOARD_HOME`.
- Claude Code hooks in `~/.claude/settings.json` are only modified when you opt in from Settings → Claude Code, with confirmation and a backup created first.
