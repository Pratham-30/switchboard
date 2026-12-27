import { homedir } from 'node:os';
import { join } from 'node:path';

/** macOS sun_path holds 104 bytes including the terminating NUL. */
const MAX_SOCKET_PATH = 103;

export interface Paths {
  home: string;
  daemonSock: string;
  hookSock: string;
  lockFile: string;
  sessionsDir: string;
  logsDir: string;
  shellDir: string;
  binDir: string;
  settingsFile: string;
  workspacesFile: string;
  layoutFile: string;
}

export function resolvePaths(home: string = process.env.SWITCHBOARD_HOME || join(homedir(), '.switchboard')): Paths {
  const p: Paths = {
    home,
    daemonSock: join(home, 'daemon.sock'),
    hookSock: join(home, 'hook.sock'),
    lockFile: join(home, 'daemon.lock'),
    sessionsDir: join(home, 'sessions'),
    logsDir: join(home, 'logs'),
    shellDir: join(home, 'shell'),
    binDir: join(home, 'bin'),
    settingsFile: join(home, 'settings.json'),
    workspacesFile: join(home, 'workspaces.json'),
    layoutFile: join(home, 'layout.json'),
  };
  for (const sock of [p.daemonSock, p.hookSock]) {
    if (Buffer.byteLength(sock) > MAX_SOCKET_PATH) {
      throw new Error(`socket path is ${Buffer.byteLength(sock)} bytes, over macOS's ${MAX_SOCKET_PATH}: ${sock}`);
    }
  }
  return p;
}
