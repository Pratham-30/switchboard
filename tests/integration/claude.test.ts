import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { HOOK_COMMAND } from '../../src/main/claude-hooks';
import type { DaemonMessage } from '../../src/shared/protocol';
import { TestClient, TestDaemon } from './harness';

type SessionMsg = Extract<DaemonMessage, { t: 'session' }>;
const SID = '3f2c8a10-1b2c-4d5e-8f90-a1b2c3d4e5f6';

let daemon: TestDaemon | null = null;
let client: TestClient | null = null;
afterEach(() => {
  client?.close();
  daemon?.stop();
  client = null;
  daemon = null;
});

it('the settings.json hook reports from inside a terminal, stays silent outside, and typing answers it', async () => {
  daemon = new TestDaemon();
  await daemon.start();
  client = await TestClient.connect(daemon.paths.daemonSock);
  const c = client;
  c.send({ t: 'create', req: 1, opts: { cols: 100, rows: 30 } });
  const { session } = await c.next<Extract<DaemonMessage, { t: 'created' }>>((m) => m.t === 'created');
  c.send({ t: 'attach', id: session.id, cols: 100, rows: 30 });
  await c.next((m) => m.t === 'snapshot');

  const ev = (name: string, extra: object = {}) => JSON.stringify({ hook_event_name: name, session_id: SID, ...extra });
  writeFileSync(join(daemon.shellHome, 'hook.sh'), HOOK_COMMAND);
  writeFileSync(join(daemon.shellHome, 'prompt.json'), ev('UserPromptSubmit'));
  writeFileSync(join(daemon.shellHome, 'perm.json'), ev('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }));

  c.send({ t: 'input', id: session.id, data: 'sh ~/hook.sh < ~/prompt.json; sh ~/hook.sh < ~/perm.json; echo hook-rc=$?\r' });
  const needs = await c.next<SessionMsg>((m) => m.t === 'session' && m.session.claude?.state === 'needs_you');
  expect(needs.session.claude?.message).toBe('Claude needs your permission to use Bash');
  expect(needs.session.lastClaudeSessionId).toBe(SID);
  await c.waitForOutput(session.id, 'hook-rc=0');

  // Outside Switchboard (no SWITCHBOARD_* env) the same command exits 0 and reports nothing.
  execFileSync('sh', ['-c', HOOK_COMMAND], { input: ev('Stop'), env: { PATH: '/usr/bin:/bin' } });

  c.send({ t: 'input', id: session.id, data: '1' });
  const answered = await c.next<SessionMsg>((m) => m.t === 'session' && m.session.claude?.state === 'working');
  expect(answered.session.claude?.sessionId).toBe(SID);
});
