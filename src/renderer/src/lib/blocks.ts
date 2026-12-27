import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';
import type { CommandMark } from '../../../shared/protocol';

interface Block {
  prompt: IMarker;
  output: IMarker | null;
  end: IMarker | null;
  command: string | null;
  exitCode: number | null;
  startedAt: number | null;
  endedAt: number | null;
  decorations: IDecoration[];
}

const BADGE_CELLS = 18;
const MAX_BLOCKS = 1_000;

const live = (m: IMarker | null): m is IMarker => m !== null && !m.isDisposed && m.line >= 0;

function decodeOscText(s: string): string {
  return s.replace(/\\(\\|x([0-9a-fA-F]{2}))/g, (_m, _a: string, hex?: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : '\\'));
}

export function formatDuration(ms: number): string {
  if (ms < 1_000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m${Math.round((ms % 60_000) / 1_000)}s`;
}

/** Command blocks from shell-integration marks: gutter, exit badge, copy output, rerun, jump. */
export class Blocks {
  private blocks: Block[] = [];
  private pendingCommand: string | null = null;

  constructor(
    private readonly term: Terminal,
    private readonly rerun: (command: string) => void,
  ) {
    term.parser.registerOscHandler(133, (data) => {
      this.onMark(data);
      return true;
    });
    term.parser.registerOscHandler(6973, (data) => {
      if (data.startsWith('cmd;')) this.pendingCommand = decodeOscText(data.slice(4));
      return true;
    });
    term.onResize(() => this.redecorateAll());
  }

  /** Rebuilds blocks from the daemon's marks once a snapshot has been written. */
  restore(marks: CommandMark[]): void {
    this.clear();
    const b = this.term.buffer.active;
    const cursor = b.baseY + b.cursorY;
    const at = (line: number | null) => (line === null ? null : (this.term.registerMarker(line - cursor) ?? null));
    for (const m of marks) {
      const prompt = at(m.line);
      if (!prompt) continue;
      const block: Block = {
        prompt,
        output: at(m.outputLine),
        end: at(m.endLine),
        command: m.command,
        exitCode: m.exitCode,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
        decorations: [],
      };
      this.blocks.push(block);
      if (block.endedAt !== null) this.decorate(block);
    }
  }

  jump(dir: -1 | 1): void {
    const top = this.term.buffer.active.viewportY;
    const lines = this.blocks.filter((b) => live(b.prompt) && b.command !== null).map((b) => b.prompt.line);
    const target = dir < 0 ? lines.filter((l) => l < top).at(-1) : lines.find((l) => l > top);
    if (target === undefined) {
      if (dir > 0) this.term.scrollToBottom();
      return;
    }
    this.term.scrollToLine(target);
  }

  private onMark(data: string): void {
    const [kind, arg] = data.split(';');
    const last = this.blocks.at(-1);
    if (kind === 'A') {
      const b = this.term.buffer.active;
      if (last && live(last.prompt) && last.prompt.line === b.baseY + b.cursorY) return;
      const prompt = this.term.registerMarker(0);
      if (!prompt) return;
      this.blocks.push({ prompt, output: null, end: null, command: null, exitCode: null, startedAt: null, endedAt: null, decorations: [] });
      if (this.blocks.length > MAX_BLOCKS) this.drop(this.blocks.shift()!);
    } else if (kind === 'C' && last && last.startedAt === null) {
      last.output = this.term.registerMarker(0) ?? null;
      last.command = this.pendingCommand;
      last.startedAt = Date.now();
      this.pendingCommand = null;
    } else if (kind === 'D' && last && last.startedAt !== null && last.endedAt === null) {
      last.end = this.term.registerMarker(0) ?? null;
      last.exitCode = arg !== undefined && /^-?\d+$/.test(arg) ? Number(arg) : null;
      last.endedAt = Date.now();
      this.decorate(last);
    }
  }

  private decorate(block: Block): void {
    for (const d of block.decorations) d.dispose();
    block.decorations = [];
    if (!live(block.prompt) || block.command === null) return;
    const ok = block.exitCode === 0;
    const rows = live(block.end) ? Math.max(1, block.end.line - block.prompt.line) : 1;
    const gutter = this.term.registerDecoration({ marker: block.prompt, x: 0, width: 1, height: rows, layer: 'top' });
    gutter?.onRender((el) => {
      // Add, never replace: xterm's own classes carry the z-index that lifts decorations above the WebGL canvas.
      el.classList.add('blk-gutter', ok ? 'ok' : 'fail');
    });
    const badge = this.term.registerDecoration({
      marker: block.prompt,
      x: Math.max(0, this.term.cols - BADGE_CELLS),
      width: BADGE_CELLS,
      layer: 'top',
    });
    badge?.onRender((el) => this.renderBadge(el, block, ok));
    block.decorations = [gutter, badge].filter((d): d is IDecoration => d !== undefined);
  }

  private renderBadge(el: HTMLElement, block: Block, ok: boolean): void {
    if (el.dataset.ready) return;
    el.dataset.ready = '1';
    el.classList.add('blk-badge', ok ? 'ok' : 'fail');
    const took = block.startedAt !== null && block.endedAt !== null ? formatDuration(block.endedAt - block.startedAt) : '';
    const label = document.createElement('span');
    label.className = 'blk-label';
    label.textContent = `${ok ? 'ok' : `exit ${block.exitCode ?? '?'}`}${took ? ` · ${took}` : ''}`;
    const copy = document.createElement('button');
    copy.textContent = 'copy';
    copy.title = 'Copy this command’s output';
    const again = document.createElement('button');
    again.textContent = 'rerun';
    again.title = block.command ?? '';
    for (const b of [copy, again]) b.addEventListener('mousedown', (e) => e.stopPropagation());
    copy.addEventListener('click', () => void navigator.clipboard.writeText(this.outputOf(block)));
    again.addEventListener('click', () => block.command && this.rerun(block.command));
    el.replaceChildren(copy, again, label);
  }

  private outputOf(block: Block): string {
    if (!live(block.output)) return '';
    const stop = live(block.end) ? block.end.line : this.term.buffer.active.length;
    const buf = this.term.buffer.active;
    const lines: string[] = [];
    for (let i = block.output.line; i < stop; i += 1) {
      const line = buf.getLine(i);
      if (!line) break;
      // Wrapped rows continue the previous line rather than start a new one.
      if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += line.translateToString(true);
      else lines.push(line.translateToString(true));
    }
    while (lines.length > 0 && lines.at(-1) === '') lines.pop();
    return lines.join('\n');
  }

  private redecorateAll(): void {
    for (const b of this.blocks) if (b.endedAt !== null) this.decorate(b);
  }

  private drop(block: Block): void {
    for (const d of block.decorations) d.dispose();
    for (const m of [block.prompt, block.output, block.end]) m?.dispose();
  }

  private clear(): void {
    for (const b of this.blocks) this.drop(b);
    this.blocks = [];
    this.pendingCommand = null;
  }
}
