import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { UUID_RE } from '../shared/protocol';
import type { HookEvent } from './claude';
import type { Logger } from './log';

const MAX_BODY = 256 * 1024;

/** Receives Claude Code hook events, posted by the one-line hook in ~/.claude/settings.json. */
export function startHookServer(path: string, onEvent: (sessionId: string, ev: HookEvent) => void, log: Logger): Promise<Server> {
  if (existsSync(path)) unlinkSync(path);
  const srv = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://switchboard');
    const sid = url.searchParams.get('sid') ?? '';
    if (req.method !== 'POST' || url.pathname !== '/hook' || !UUID_RE.test(sid)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => {
      // Answer first: Claude waits on the hook, so it must never wait on our processing.
      res.statusCode = 204;
      res.end();
      try {
        const ev = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        if (ev && typeof ev === 'object') onEvent(sid, ev as HookEvent);
      } catch (e) {
        log.warn(`unreadable hook payload: ${String(e)}`);
      }
    });
  });
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(path, () => {
      chmodSync(path, 0o600);
      resolve(srv);
    });
  });
}
