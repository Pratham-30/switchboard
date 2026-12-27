import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { pool } from '../lib/terminals';
import { useStore } from '../state/store';

/** Multi-line editor over a terminal. Sends with bracketed paste, so a multi-line prompt reaches Claude as one message. */
export function Composer({ sessionId }: { sessionId: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const st = useStore.getState;
    const past = [...st().composerHistory];
    let recall = past.length;
    const close = () => useStore.getState().setUi({ composerSessionId: null });
    const replace = (view: EditorView, text: string) =>
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } });

    const send = (view: EditorView, run: boolean) => {
      const text = view.state.doc.toString();
      if (!text.trim()) return true;
      const bracketed = pool.get(sessionId)?.term.modes.bracketedPasteMode ?? false;
      const body = bracketed ? `\x1b[200~${text}\x1b[201~` : text.replace(/\n/g, '\r');
      pool.write(sessionId, run ? `${body}\r` : body);
      st().pushComposerHistory(text);
      replace(view, '');
      st().setDraft(sessionId, null);
      close();
      return true;
    };

    const step = (view: EditorView, dir: -1 | 1) => {
      if (past.length === 0) return true;
      recall = Math.max(0, Math.min(past.length, recall + dir));
      replace(view, past[recall] ?? '');
      return true;
    };

    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: st().drafts[sessionId] ?? '',
        extensions: [
          history(),
          keymap.of([
            { key: 'Mod-Enter', run: (v) => send(v, true) },
            { key: 'Shift-Mod-Enter', run: (v) => send(v, false) },
            { key: 'Escape', run: () => (close(), true) },
            { key: 'Alt-ArrowUp', run: (v) => step(v, -1) },
            { key: 'Alt-ArrowDown', run: (v) => step(v, 1) },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.lineWrapping,
          placeholder('A command, or a prompt for Claude.  ⌘↩ send · ⇧⌘↩ insert only · ⌥↑↓ history · Esc close'),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) st().setDraft(sessionId, u.state.doc.toString());
          }),
        ],
      }),
    });
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.focus();
    return () => view.destroy();
  }, [sessionId]);

  return <div className="composer" ref={host} onMouseDown={(e) => e.stopPropagation()} />;
}
