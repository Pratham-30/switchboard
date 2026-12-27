import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { version } from '../../package.json';
import { resolvePaths } from '../shared/paths';
import { createLogger } from './log';
import { Registry } from './registry';
import { DaemonServer } from './server';
import { startHookServer } from './hooks';
import { installZshIntegration } from './shell';
import { Store } from './store';

const PERSIST_EVERY_MS = 5_000;
const STALL_CHECK_MS = 2_000;
const IDLE_EXIT_MS = 10 * 60_000;
const SHUTDOWN_GRACE_MS = 3_500;

function isDaemon(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }
  // A stale lock's pid may now belong to another process.
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).includes('daemon');
  } catch {
    return false;
  }
}

function acquireLock(file: string): boolean {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, 'wx', 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const pid = Number.parseInt(readFileSync(file, 'utf8'), 10);
      if (pid > 0 && pid !== process.pid && isDaemon(pid)) return false;
      try {
        unlinkSync(file);
      } catch {
        // Someone else took it over; the retry decides.
      }
    }
  }
  return false;
}

async function main(): Promise<void> {
  const paths = resolvePaths();
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  if (!acquireLock(paths.lockFile)) return;

  const log = createLogger(paths.logsDir);
  log.info(`daemon ${version} starting: pid ${process.pid}, node ${process.version}, home ${paths.home}`);

  const store = new Store(paths.sessionsDir, log);
  let server: DaemonServer | null = null;
  const registry = new Registry(
    {
      shell: process.env.SHELL || '/bin/zsh',
      version,
      hookSock: paths.hookSock,
      scrollback: 10_000,
      zshIntegrationDir: process.env.SWITCHBOARD_NO_SHELL_INTEGRATION ? null : installZshIntegration(paths.shellDir),
      log,
    },
    store,
    (msg) => server?.broadcast(msg),
  );
  server = new DaemonServer(registry, { version }, log);

  const restored = registry.restoreAll();
  const hooks = await startHookServer(paths.hookSock, (sid, ev) => registry.get(sid)?.claudeEvent(ev), log);
  await server.listen(paths.daemonSock);
  log.info(`listening on ${paths.daemonSock}; restored ${restored} terminal(s)`);
  // The app waits for this line instead of polling the socket, then drops the pipe.
  process.stdout.write('ready\n', () => process.stdout.destroy());

  let idleSince = Date.now();
  const timers = [
    setInterval(() => registry.persist(), PERSIST_EVERY_MS),
    setInterval(() => registry.checkStalls(), STALL_CHECK_MS),
    setInterval(() => {
      if (registry.size > 0 || (server?.clientCount ?? 0) > 0) idleSince = Date.now();
      else if (Date.now() - idleSince > IDLE_EXIT_MS) stop('idle', false);
    }, 30_000),
  ];

  let stopping = false;
  function stop(reason: string, persist: boolean): void {
    if (stopping) return;
    stopping = true;
    log.info(`stopping: ${reason}`);
    for (const t of timers) clearInterval(t);
    if (persist) registry.persist(true);
    server?.close();
    hooks.close();
    for (const f of [paths.daemonSock, paths.hookSock, paths.lockFile]) {
      try {
        unlinkSync(f);
      } catch {
        // Already gone.
      }
    }
    process.exit(0);
  }

  server.onShutdownRequest = () => {
    registry.killAll();
    const started = Date.now();
    const wait = setInterval(() => {
      if (registry.size === 0 || Date.now() - started > SHUTDOWN_GRACE_MS) {
        clearInterval(wait);
        stop('shutdown requested', false);
      }
    }, 100);
  };

  process.on('SIGTERM', () => stop('SIGTERM', true));
  process.on('SIGINT', () => stop('SIGINT', true));
  process.on('SIGHUP', () => {});
  process.on('uncaughtException', (e) => log.error('uncaught exception', e));
  process.on('unhandledRejection', (e) => log.error('unhandled rejection', e));
}

main().catch((e) => {
  try {
    createLogger(resolvePaths().logsDir).error('daemon failed to start', e);
  } catch {
    // Nowhere left to report it.
  }
  process.exit(1);
});
