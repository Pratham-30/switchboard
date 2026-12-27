import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/share-tech-mono/400.css';
import '@fontsource/unifrakturmaguntia/400.css';
import '@fontsource/orbitron/700.css';
import '@xterm/xterm/css/xterm.css';
import './theme/tokens.css';
import './theme/base.css';
import './theme/app.css';
import { createRoot } from 'react-dom/client';
import { App } from './components/App';
import { registerCoreCommands, runCommand } from './lib/commands';
import { daemon } from './lib/daemon';
import { pool } from './lib/terminals';
import { startSync } from './state/sync';
import { useStore } from './state/store';

// xterm measures glyphs when a terminal opens; an unloaded web font would leave every cell the wrong width.
await Promise.all([
  document.fonts.load("13px 'JetBrains Mono'"),
  document.fonts.load("bold 13px 'JetBrains Mono'"),
  document.fonts.load("13px 'Share Tech Mono'"),
  document.fonts.load("21px 'UnifrakturMaguntia'"),
  document.fonts.load("bold 16px 'Orbitron'"),
]).catch(() => undefined);

startSync();
registerCoreCommands();
createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.DEV || new URLSearchParams(location.search).has('e2e')) {
  (window as unknown as { __sb: unknown }).__sb = { daemon, pool, store: useStore, runCommand };
}
