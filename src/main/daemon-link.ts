import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { encodeFrame } from '../shared/frames';
import type { Paths } from '../shared/paths';
import { PROTOCOL_VERSION } from '../shared/protocol';

function tryConnect(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connect(path);
    s.once('connect', () => {
      s.removeAllListeners('error');
      resolve(s);
    });
    s.once('error', (e) => {
      s.destroy();
      reject(e);
    });
  });
}

export class DaemonLink {
  private starting: Promise<void> | null = null;

  constructor(
    private readonly paths: Paths,
    private readonly entry: string,
  ) {}

  async connect(): Promise<Socket> {
    try {
      return await tryConnect(this.paths.daemonSock);
    } catch {
      // The old daemon may still hold the lock while it saves and exits; let it finish, then start a new one.
      await this.waitForExit(this.lockedPid(), 8_000);
      await this.start();
      return tryConnect(this.paths.daemonSock);
    }
  }

  /** Stops the daemon so a new one takes over; on SIGTERM it saves every terminal, which the next one restores. */
  async restartHost(): Promise<void> {
    const pid = this.lockedPid();
    if (!pid) return;
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
    await this.waitForExit(pid, 10_000);
  }

  /** A stale lock's pid may now belong to an unrelated process, which must not be waited on. */
  private isDaemon(pid: number): boolean {
    try {
      return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).includes('daemon.js');
    } catch {
      return false;
    }
  }

  private lockedPid(): number | null {
    try {
      const pid = Number.parseInt(readFileSync(this.paths.lockFile, 'utf8'), 10);
      return pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  private async waitForExit(pid: number | null, limitMs: number): Promise<void> {
    if (!pid || !this.isDaemon(pid)) return;
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Ends every terminal and the daemon; the next connect starts a fresh one. */
  async shutdown(): Promise<void> {
    let s: Socket;
    try {
      s = await tryConnect(this.paths.daemonSock);
    } catch {
      return;
    }
    await new Promise<void>((resolve) => {
      s.once('close', () => resolve());
      s.write(encodeFrame(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, role: 'control' })));
      s.write(encodeFrame(JSON.stringify({ t: 'shutdown' })));
    });
  }

  private start(): Promise<void> {
    this.starting ??= this.spawnAndWait().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private spawnAndWait(): Promise<void> {
    mkdirSync(this.paths.logsDir, { recursive: true, mode: 0o700 });
    const errFd = openSync(join(this.paths.logsDir, 'daemon.stderr.log'), 'a', 0o600);
    const child = spawn(process.execPath, [this.entry], {
      detached: true,
      stdio: ['ignore', 'pipe', errFd],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_HOME: this.paths.home },
      cwd: this.paths.home,
    });
    closeSync(errFd);
    return new Promise((resolve, reject) => {
      let settled = false;
      let out = '';
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        child.stdout?.destroy();
        child.unref();
        if (err) reject(err);
        else resolve();
      };
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (d: string) => {
        out += d;
        if (out.includes('ready\n')) done();
      });
      // A clean exit without "ready" means another daemon holds the lock; the caller's connect finds it.
      child.once('exit', (code) =>
        done(code === 0 ? undefined : new Error(`the daemon exited with code ${code}; see ${this.paths.logsDir}`)),
      );
      child.once('error', (e) => done(e));
    });
  }
}
