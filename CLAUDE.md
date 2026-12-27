# Switchboard

A macOS terminal (Electron + TypeScript) whose terminals outlive the app, grouped by git workspace, aware of Claude
Code.

## Run

```bash
npm install                 # postinstall fixes node-pty's spawn-helper exec bit (bare `npm install` only)
npm run dev                 # app against ~/.switchboard-dev
npm test                    # Vitest: unit + daemon/zsh integration with real PTYs in temp homes
npm run e2e                 # build, then Playwright against the real app in temp homes
npm run dist:dir            # dist/mac-arm64/Switchboard.app (unsigned), uses ~/.switchboard
npm run typecheck
```

## Map

| Path | What |
|---|---|
| `src/daemon/` | pty-host: sessions (node-pty + headless mirror), socket server, hook server, git, zsh install |
| `src/main/` | Electron main: daemon link (spawn, wait for `ready`), per-window bridge, menu, notifications, Claude installer and history |
| `src/preload/` | `window.switchboard` API plus the MessagePort hand-off |
| `src/renderer/` | React UI: zustand store, xterm pool, blocks, sidebar, Wall, palette, composer, settings, themes |
| `src/shared/` | Wire protocol, frames, paths |
| `resources/shell/zsh/` | ZDOTDIR wrapper and `switchboard.zsh` |

## Facts that cost debugging (don't re-derive)

- **Never point tests at a real home.** `SWITCHBOARD_HOME` sets the data dir, and the app keeps Electron's
  `userData` under it. Tests use `os.tmpdir()` because macOS caps socket paths at 103 bytes and the scratch dirs are
  longer. Every ad-hoc script must kill its daemon (pid in `daemon.lock`) in `finally`, or it is left running.
- **Daemon code changes need a daemon restart.** The running daemon keeps the old code. Bump `PROTOCOL_VERSION` for
  incompatible changes.
- **xterm decorations:** add classes, never replace `className`. xterm's own classes carry the z-index that lifts
  decorations above the WebGL canvas.
- **`@xterm/headless` imports** go through `cjsExport` (see `src/daemon/cjs.ts`).
- **A shell can report "running" before the program owns the terminal**, because OSC 133;C comes from `preexec`.
  Wait for the program's own output before sending it Ctrl-C.
- **Assert on the screen, not the raw stream.** zle redraws, so assert through `renderScreen()`
  (`tests/integration/harness.ts`).

## Conventions

- Comments: one or two lines at most, only for a why or a gotcha.
- No emojis anywhere in code.
- No timing hacks where a real signal exists (prompt-ready, write callbacks, `ready` line).
- `~/.claude/settings.json` is changed only through Settings → Claude Code, which confirms and backs up first.
