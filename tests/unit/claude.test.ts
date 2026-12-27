import { describe, expect, it } from 'vitest';
import { isTerminalChatter, reduceClaude } from '../../src/daemon/claude';
import { connect, disconnect, HOOK_EVENTS, isConnected, parseSettings } from '../../src/main/claude-hooks';
import { isClaudeCommand, statusOf } from '../../src/renderer/src/lib/display';
import type { ClaudeInfo, SessionMeta } from '../../src/shared/protocol';

const SID = '3f2c8a10-1b2c-4d5e-8f90-a1b2c3d4e5f6';

function run(events: Array<Record<string, unknown>>): Array<ClaudeInfo | null> {
  let s: ClaudeInfo | null = null;
  const seen: Array<ClaudeInfo | null> = [];
  events.forEach((ev, i) => {
    const next = reduceClaude(s, { session_id: SID, ...ev }, 1000 + i);
    if (next !== undefined) s = next;
    seen.push(s);
  });
  return seen;
}

describe('Claude state machine', () => {
  it('walks a turn: idle, working, needs you, done', () => {
    const states = run([
      { hook_event_name: 'SessionStart' },
      { hook_event_name: 'UserPromptSubmit' },
      { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' },
      { hook_event_name: 'Stop' },
    ]).map((s) => s?.state);
    expect(states).toEqual(['idle', 'working', 'needs_you', 'done']);
  });

  it('keeps the message and the turn start through a permission prompt', () => {
    const [, working, needs, done] = run([
      { hook_event_name: 'SessionStart' },
      { hook_event_name: 'UserPromptSubmit' },
      { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' },
      { hook_event_name: 'Stop' },
    ]);
    expect(needs?.message).toBe('Claude needs your permission to use Bash');
    expect(done?.turnStartedAt).toBe(working?.turnStartedAt);
  });

  it('ignores unknown events and notification types, and an idle prompt never hides "done"', () => {
    const states = run([
      { hook_event_name: 'UserPromptSubmit' },
      { hook_event_name: 'PreCompact' },
      { hook_event_name: 'Notification', notification_type: 'auth_success' },
      { hook_event_name: 'Stop' },
      { hook_event_name: 'Notification', notification_type: 'idle_prompt' },
    ]).map((s) => s?.state);
    expect(states).toEqual(['working', 'working', 'working', 'done', 'done']);
  });

  it('falls back to the message text on Claude Code builds without notification_type', () => {
    const [s] = run([{ hook_event_name: 'Notification', message: 'Claude needs your permission to use Write' }]);
    expect(s?.state).toBe('needs_you');
  });

  it('ends with the session and rejects a malformed session id', () => {
    expect(run([{ hook_event_name: 'SessionStart' }, { hook_event_name: 'SessionEnd' }]).at(-1)).toBeNull();
    expect(reduceClaude(null, { hook_event_name: 'SessionStart', session_id: '../etc' }, 1)).toBeUndefined();
  });

  it('tells terminal chatter from a user answering', () => {
    for (const chatter of ['\x1b[I', '\x1b[O', '\x1b[<0;10;5M', '\x1b[?1;2c', '\x1b[12;40R']) expect(isTerminalChatter(chatter)).toBe(true);
    for (const typed of ['1', '\r', 'y', '\x1b[B', '\x1b']) expect(isTerminalChatter(typed)).toBe(false);
  });
});

describe('pane and list status for a terminal whose command is claude', () => {
  const meta = (command: string, claude: ClaudeInfo | null = null): SessionMeta => ({
    id: 't',
    name: null,
    title: '',
    color: null,
    workspaceId: null,
    cwd: '/Users/p',
    pid: 1,
    cols: 80,
    rows: 24,
    createdAt: 0,
    lastOutputAt: 0,
    status: 'running',
    exitCode: null,
    restoredFrom: null,
    shell: { integrated: true, running: true, command, commandStartedAt: 0, lastExitCode: null },
    git: null,
    claude,
    lastClaudeSessionId: null,
  });

  // Of these kinds only 'claude' (hopping dots) and 'running' (rain, marching strip) animate.
  it('animates only during a turn, while any other command shows running until it exits', () => {
    const kinds = run([{ hook_event_name: 'SessionStart' }, { hook_event_name: 'UserPromptSubmit' }, { hook_event_name: 'Stop' }]).map((c) =>
      statusOf(meta('claude --dangerously-skip-permissions', c)),
    );
    expect(kinds).toEqual(['claudeIdle', 'claude', 'claudeDone']);
    expect(statusOf(meta('sleep 100'))).toBe('running');
  });

  it('without the hooks, reads claude as Claude: working only while it prints on its own', () => {
    expect(statusOf(meta('claude'))).toBe('claudeIdle');
    expect(statusOf({ ...meta('claude --resume x'), busy: true })).toBe('claude');
    expect(statusOf({ ...meta('sleep 100'), busy: true })).toBe('running');
    const idle: ClaudeInfo = { sessionId: SID, state: 'idle', message: null, since: 0, turnStartedAt: null };
    expect(statusOf({ ...meta('claude', idle), busy: true })).toBe('claudeIdle');
  });

  it('tells a claude command line from one that only mentions it', () => {
    for (const c of ['claude', 'claude -c', 'FOO=1 claude', '~/.local/bin/claude --resume x', 'exec claude', 'npx -y @anthropic-ai/claude-code@latest']) {
      expect(isClaudeCommand(c)).toBe(true);
    }
    for (const c of ['echo claude', 'vim claude.md', 'claudette', 'git commit -m claude', '', null]) expect(isClaudeCommand(c)).toBe(false);
  });
});

describe('settings.json hooks installer', () => {
  const theirs = {
    model: 'opus',
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/usr/local/bin/audit' }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] },
  };

  it('adds one hook per event, keeps everything else, and is idempotent', () => {
    const once = connect(theirs);
    expect(isConnected(once)).toBe(true);
    expect(connect(once)).toEqual(once);
    expect(once.model).toBe('opus');
    const hooks = once.hooks as Record<string, unknown[]>;
    expect(hooks.PreToolUse).toEqual(theirs.hooks.PreToolUse);
    expect(hooks.Stop).toHaveLength(2);
    for (const ev of HOOK_EVENTS) expect(hooks[ev]).toBeDefined();
  });

  it('disconnect leaves the file as it was', () => {
    expect(disconnect(connect(theirs))).toEqual(theirs);
    expect(disconnect(connect({}))).toEqual({});
    expect(isConnected(disconnect(connect(theirs)))).toBe(false);
  });

  it('refuses malformed JSON and accepts an empty or missing file', () => {
    expect(() => parseSettings('{ "model": ')).toThrow();
    expect(() => parseSettings('[1,2]')).toThrow();
    expect(parseSettings(null)).toEqual({});
    expect(parseSettings('  ')).toEqual({});
  });
});
