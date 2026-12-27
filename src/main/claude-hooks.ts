export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Notification', 'Stop', 'SessionEnd'] as const;

// Self-contained so no file path can dangle; a no-op unless it runs inside a Switchboard terminal.
export const HOOK_COMMAND =
  `[ -n "$SWITCHBOARD_SESSION_ID" ] && [ -S "$SWITCHBOARD_HOOK_SOCK" ] && ` +
  `curl -s -m 1 --unix-socket "$SWITCHBOARD_HOOK_SOCK" -H 'Content-Type: application/json' --data-binary @- ` +
  `"http://switchboard/hook?sid=$SWITCHBOARD_SESSION_ID" >/dev/null 2>&1; exit 0`;

const MARK = 'SWITCHBOARD_HOOK_SOCK';

type Json = Record<string, unknown>;
interface Hook {
  command?: unknown;
}
interface Group {
  hooks?: unknown;
}

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const hooksOf = (g: unknown): Hook[] => (isObj(g) && Array.isArray((g as Group).hooks) ? ((g as Group).hooks as Hook[]) : []);
const ours = (h: Hook) => typeof h?.command === 'string' && h.command.includes(MARK);

/** Throws on malformed JSON: a file we can't read is a file we must not rewrite. */
export function parseSettings(text: string | null): Json {
  if (text === null || text.trim() === '') return {};
  const v = JSON.parse(text) as unknown;
  if (!isObj(v)) throw new Error('settings.json is not a JSON object');
  return v;
}

export function isConnected(settings: Json): boolean {
  const hooks = isObj(settings.hooks) ? settings.hooks : {};
  return HOOK_EVENTS.every((ev) => Array.isArray(hooks[ev]) && (hooks[ev] as unknown[]).some((g) => hooksOf(g).some(ours)));
}

export function connect(settings: Json): Json {
  const out = structuredClone(settings);
  const hooks: Json = isObj(out.hooks) ? out.hooks : {};
  for (const ev of HOOK_EVENTS) {
    const groups = Array.isArray(hooks[ev]) ? (hooks[ev] as unknown[]) : [];
    if (!groups.some((g) => hooksOf(g).some(ours))) groups.push({ hooks: [{ type: 'command', command: HOOK_COMMAND, timeout: 5 }] });
    hooks[ev] = groups;
  }
  out.hooks = hooks;
  return out;
}

export function disconnect(settings: Json): Json {
  const out = structuredClone(settings);
  if (!isObj(out.hooks)) return out;
  const hooks = out.hooks;
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue;
    const kept = (hooks[ev] as unknown[])
      .map((g) => (isObj(g) && Array.isArray(g.hooks) ? { ...g, hooks: (g.hooks as Hook[]).filter((h) => !ours(h)) } : g))
      .filter((g) => !isObj(g) || !Array.isArray(g.hooks) || (g.hooks as unknown[]).length > 0);
    if (kept.length > 0) hooks[ev] = kept;
    else delete hooks[ev];
  }
  if (Object.keys(hooks).length === 0) delete out.hooks;
  return out;
}
