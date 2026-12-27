import { useEffect, useRef, type CSSProperties } from 'react';
import { colorOf, displayName } from '../lib/display';
import { toggleNotes } from '../state/actions';
import { useStore } from '../state/store';
import { ToolButton } from './Icon';

/** One notepad per terminal: saved as you type, kept across restarts, deleted when the terminal closes. */
export function NotesPanel({ sessionId, shown }: { sessionId: string; shown: boolean }) {
  const session = useStore((s) => s.sessions[sessionId]);
  const groups = useStore((s) => s.groups);
  const live = useStore((s) => s.connection.state === 'live');
  const text = useStore((s) => s.notes[sessionId] ?? '');
  const area = useRef<HTMLTextAreaElement>(null);
  const color = colorOf(session, groups);

  // A closed terminal takes its notes, and the panel, with it.
  useEffect(() => {
    if (live && !session) toggleNotes(null);
  }, [live, session]);

  // Opening, or switching to another terminal's notes, puts the cursor at the end, ready to type.
  useEffect(() => {
    const a = area.current;
    if (!shown || !a) return;
    a.focus();
    a.setSelectionRange(a.value.length, a.value.length);
  }, [shown, sessionId]);

  return (
    <aside
      className="notes"
      aria-label="Notes"
      onKeyDown={(e) => {
        if (e.key === 'Escape') toggleNotes(null);
      }}
    >
      <div className="changes-head">
        <span className="changes-title">NOTES</span>
        <span className="changes-of" style={(color ? { '--dot': color } : {}) as CSSProperties}>
          <i className="changes-dot" />
          {displayName(session)}
        </span>
        <span className="spacer" />
        <ToolButton icon="close" tip="Close Notes (they stay with the terminal)" keys="Esc" onClick={() => toggleNotes(null)} />
      </div>
      <textarea
        ref={area}
        className="notes-text"
        aria-label={`Notes for ${displayName(session)}`}
        spellCheck
        placeholder={'Anything to remember about this terminal: what it is for, commands to rerun, what to check next…'}
        value={text}
        onChange={(e) => useStore.getState().setNote(sessionId, e.target.value)}
      />
      <div className="notes-foot">Saved as you type · deleted when this terminal closes</div>
    </aside>
  );
}
