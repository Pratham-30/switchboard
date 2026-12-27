export type ChangesMode = 'uncommitted' | 'branch';

export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'untracked' | 'typechange';

export interface ChangedFile {
  path: string;
  /** Where a renamed or copied file came from. */
  oldPath: string | null;
  kind: ChangeKind;
  /** Null for binary files. */
  added: number | null;
  removed: number | null;
}

export type ChangesResult =
  | {
      ok: true;
      root: string;
      repo: string;
      branch: string | null;
      /** What the files are compared with, e.g. HEAD or origin/master. */
      base: string;
      files: ChangedFile[];
      /** More files changed than are listed. */
      truncated: boolean;
    }
  | { ok: false; reason: 'not-a-repo' | 'no-base' | 'error'; message: string };

export interface DiffLine {
  kind: 'ctx' | 'add' | 'del';
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface Hunk {
  oldStart: number;
  newStart: number;
  /** The text after the second @@, usually the enclosing function. */
  section: string;
  lines: DiffLine[];
}

export interface FileDiff {
  binary: boolean;
  hunks: Hunk[];
  /** Fetched with three lines of context only, so unchanged stretches can't be expanded. */
  partial: boolean;
  tooLarge: boolean;
  /** Changes git shows outside the hunks, such as a mode change. */
  notes: string[];
}

export type DiffResult = ({ ok: true; sig: string } & FileDiff) | { ok: false; message: string };

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

/** Parses the output of `git diff` for one file. */
export function parseUnifiedDiff(text: string): Pick<FileDiff, 'binary' | 'hunks' | 'notes'> {
  const hunks: Hunk[] = [];
  const notes: string[] = [];
  let binary = false;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const line of lines) {
    const h = HUNK_RE.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      hunk = { oldStart: oldNo, newStart: newNo, section: h[3] ?? '', lines: [] };
      hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      if (/^Binary files .* differ$/.test(line) || line === 'GIT binary patch') binary = true;
      else if (/^(old|new) mode |^(deleted|new) file mode /.test(line)) notes.push(line);
      continue;
    }
    const mark = line[0];
    const body = line.slice(1).replace(/\r$/, '');
    if (mark === ' ' || (mark === undefined && line === '')) {
      hunk.lines.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text: body });
    } else if (mark === '-') {
      hunk.lines.push({ kind: 'del', oldNo: oldNo++, newNo: null, text: body });
    } else if (mark === '+') {
      hunk.lines.push({ kind: 'add', oldNo: null, newNo: newNo++, text: body });
    }
    // "\ No newline at end of file" and anything else carries no line of its own.
  }
  // A mode note is only worth showing when it is the whole change.
  return { binary, hunks, notes: hunks.length === 0 && !binary ? notes : [] };
}
