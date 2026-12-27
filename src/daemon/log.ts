import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string, err?: unknown): void;
}

const MAX_BYTES = 5 * 1024 * 1024;

export function createLogger(dir: string, name = 'daemon'): Logger {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${name}.log`);
  const write = (level: string, msg: string) => {
    try {
      try {
        if (statSync(file).size > MAX_BYTES) renameSync(file, join(dir, `${name}.1.log`));
      } catch {
        // No log file yet.
      }
      appendFileSync(file, `${new Date().toISOString()} ${level} ${msg}\n`, { mode: 0o600 });
    } catch {
      // Logging must never take the daemon down.
    }
  };
  return {
    info: (m) => write('INFO', m),
    warn: (m) => write('WARN', m),
    error: (m, e) => write('ERROR', e === undefined ? m : `${m}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`),
  };
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
