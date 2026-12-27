import { UUID_RE, type ClaudeInfo } from '../shared/protocol';

export interface HookEvent {
  hook_event_name?: unknown;
  session_id?: unknown;
  notification_type?: unknown;
  message?: unknown;
}

const NEEDS_YOU = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);
// Claude Code versions before notification_type only had the message text.
const NEEDS_YOU_TEXT = /permission|needs your (input|attention)|waiting for your (input|response)/i;

/** Next Claude state for a hook event; undefined means no change. */
export function reduceClaude(prev: ClaudeInfo | null, ev: HookEvent, now: number): ClaudeInfo | null | undefined {
  const name = typeof ev.hook_event_name === 'string' ? ev.hook_event_name : '';
  const sid = typeof ev.session_id === 'string' && UUID_RE.test(ev.session_id) ? ev.session_id : (prev?.sessionId ?? null);
  if (!sid) return undefined;
  const turn = prev?.sessionId === sid ? prev.turnStartedAt : null;
  switch (name) {
    case 'SessionStart':
      return { sessionId: sid, state: 'idle', message: null, since: now, turnStartedAt: null };
    case 'UserPromptSubmit':
      return { sessionId: sid, state: 'working', message: null, since: now, turnStartedAt: now };
    case 'Notification': {
      const type = typeof ev.notification_type === 'string' ? ev.notification_type : '';
      const message = typeof ev.message === 'string' ? ev.message.slice(0, 300) : null;
      if (NEEDS_YOU.has(type) || (!type && message && NEEDS_YOU_TEXT.test(message))) {
        return { sessionId: sid, state: 'needs_you', message, since: now, turnStartedAt: turn };
      }
      if (type === 'idle_prompt' && prev?.state !== 'done' && prev?.state !== 'idle') {
        return { sessionId: sid, state: 'idle', message: null, since: now, turnStartedAt: null };
      }
      return undefined;
    }
    case 'Stop':
      return { sessionId: sid, state: 'done', message: null, since: now, turnStartedAt: turn };
    case 'SessionEnd':
      return null;
    default:
      return undefined;
  }
}

/** Input that is the terminal talking (focus, mouse, query replies) rather than the user answering. */
export function isTerminalChatter(data: string): boolean {
  return /^\x1b\[[IO]$/.test(data) || data.startsWith('\x1b[<') || data.startsWith('\x1b[M') || /^\x1b\[[\d;?>]*[cRn]$/.test(data);
}
