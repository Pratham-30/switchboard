import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebglAddon } from '@xterm/addon-webgl';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FLOW } from '../../../shared/protocol';
import { Blocks } from './blocks';
import { daemon, type Incoming } from './daemon';

export interface PoolEntry {
  readonly id: string;
  readonly term: Terminal;
  readonly host: HTMLDivElement;
  readonly fit: FitAddon;
  readonly search: SearchAddon;
  readonly blocks: Blocks;
  webgl: WebglAddon | null;
  opened: boolean;
  attached: boolean;
  awaitingSnapshot: boolean;
  /** Fixed-size preview (the Wall): never refit, so a preview can't resize a running program. */
  frozen: boolean;
  unacked: number;
}

const MAX_WEBGL = 8;

/** One xterm per terminal, kept alive across tab switches and re-parented into whichever pane shows it. */
class TerminalPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly webglOrder: string[] = [];
  private live = false;
  private fontSize = 13.5;
  private theme: ITheme = {};
  private optionIsMeta = false;
  private cursor: { style: 'bar' | 'block' | 'underline'; blink: boolean } = { style: 'bar', blink: true };
  private readonly inputListeners = new Set<(id: string, data: string) => void>();
  private route: (id: string) => string[] = (id) => [id];
  private openLink: (uri: string, outside: boolean) => void = (uri) => void window.switchboard.openExternal(uri);
  private scrollMemory: { get(id: string): number; set(id: string, linesUp: number): void } | null = null;

  constructor() {
    daemon.on((m) => this.onMessage(m));
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): PoolEntry | undefined {
    return this.entries.get(id);
  }

  onInput(cb: (id: string, data: string) => void): () => void {
    this.inputListeners.add(cb);
    return () => this.inputListeners.delete(cb);
  }

  /** `size` seeds a new view at the terminal's current size, so a preview attach doesn't resize the program. */
  mount(id: string, parent: HTMLElement, opts: { frozen?: boolean; size?: { cols: number; rows: number } } = {}): PoolEntry {
    const e = this.entries.get(id) ?? this.create(id, opts.size);
    e.frozen = opts.frozen ?? false;
    if (e.host.parentElement !== parent) parent.appendChild(e.host);
    if (!e.opened) {
      e.term.open(e.host);
      e.opened = true;
    } else {
      e.term.refresh(0, e.term.rows - 1);
    }
    if (!e.frozen) {
      this.refit(e);
      this.promoteWebgl(e);
    }
    if (!e.attached && this.live) this.attach(e);
    return e;
  }

  unmount(id: string, parent: HTMLElement): void {
    const e = this.entries.get(id);
    if (e && e.host.parentElement === parent) parent.removeChild(e.host);
  }

  focus(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.promoteWebgl(e);
    e.term.focus();
  }

  refit(e: PoolEntry): void {
    if (!e.opened || e.frozen || !e.host.isConnected) return;
    const dims = e.fit.proposeDimensions();
    if (!dims || dims.cols < 2 || dims.rows < 1 || !Number.isFinite(dims.cols)) return;
    if (dims.cols !== e.term.cols || dims.rows !== e.term.rows) e.term.resize(dims.cols, dims.rows);
  }

  refitAll(): void {
    for (const e of this.entries.values()) this.refit(e);
  }

  /** Detaches and frees a terminal's view; the session keeps running in the daemon. */
  release(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    if (e.attached && this.live) daemon.send({ t: 'detach', id });
    this.dropWebgl(e);
    e.term.dispose();
    e.host.remove();
    this.entries.delete(id);
  }

  setScrollMemory(memory: { get(id: string): number; set(id: string, linesUp: number): void }): void {
    this.scrollMemory = memory;
  }

  /** Where a clicked link goes; Shift held asks for the outside browser. */
  setLinkOpener(open: (uri: string, outside: boolean) => void): void {
    this.openLink = open;
  }

  /** Decides which terminals a keystroke reaches: just its own, or every pane of a broadcasting tab. */
  setRouter(route: (id: string) => string[]): void {
    this.route = route;
  }

  write(id: string, data: string): void {
    for (const target of this.route(id)) daemon.send({ t: 'input', id: target, data });
    for (const l of this.inputListeners) l(id, data);
  }

  setTheme(theme: ITheme): void {
    this.theme = theme;
    for (const e of this.entries.values()) e.term.options.theme = theme;
  }

  setFontSize(px: number): void {
    this.fontSize = px;
    for (const e of this.entries.values()) {
      e.term.options.fontSize = px;
      this.refit(e);
    }
  }

  setCursor(style: 'bar' | 'block' | 'underline', blink: boolean): void {
    this.cursor = { style, blink };
    for (const e of this.entries.values()) {
      e.term.options.cursorStyle = style;
      e.term.options.cursorBlink = blink;
    }
  }

  setOptionIsMeta(on: boolean): void {
    this.optionIsMeta = on;
    for (const e of this.entries.values()) e.term.options.macOptionIsMeta = on;
  }

  private create(id: string, size?: { cols: number; rows: number }): PoolEntry {
    const host = document.createElement('div');
    host.className = 'term-host';
    const term = new Terminal({
      cols: size?.cols ?? 80,
      rows: size?.rows ?? 24,
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
      fontSize: this.fontSize,
      lineHeight: 1.15,
      cursorBlink: this.cursor.blink,
      cursorStyle: this.cursor.style,
      cursorInactiveStyle: 'outline',
      scrollback: 10_000,
      allowProposedApi: true,
      macOptionIsMeta: this.optionIsMeta,
      macOptionClickForcesSelection: true,
      drawBoldTextInBrightColors: true,
      theme: this.theme,
      linkHandler: { activate: (ev, uri) => this.openLink(uri, ev.shiftKey) },
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon((ev, uri) => this.openLink(uri, ev.shiftKey)));
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';

    const e: PoolEntry = {
      id,
      term,
      host,
      fit,
      search,
      blocks: new Blocks(term, (cmd) => daemon.send({ t: 'input', id, data: `${cmd}\r` })),
      webgl: null,
      opened: false,
      attached: false,
      awaitingSnapshot: false,
      frozen: false,
      unacked: 0,
    };
    term.onData((data) => this.write(id, data));
    term.onBinary((data) => this.write(id, data));
    term.onResize(({ cols, rows }) => {
      if (e.attached && this.live) daemon.send({ t: 'resize', id, cols, rows });
    });
    term.attachCustomKeyEventHandler((ev) => this.naturalEditing(id, ev));
    term.onScroll(() => {
      if (e.awaitingSnapshot) return;
      const b = term.buffer.active;
      this.scrollMemory?.set(id, b.baseY - b.viewportY);
    });
    this.entries.set(id, e);
    return e;
  }

  // iTerm's "natural text editing": Cmd/Option arrows and Cmd+Backspace edit the zsh line like a text field.
  private naturalEditing(id: string, ev: KeyboardEvent): boolean {
    if (ev.type !== 'keydown' || ev.ctrlKey || ev.shiftKey) return true;
    let seq: string | null = null;
    if (ev.metaKey && !ev.altKey) {
      if (ev.key === 'ArrowLeft') seq = '\x01';
      else if (ev.key === 'ArrowRight') seq = '\x05';
      else if (ev.key === 'Backspace') seq = '\x15';
    } else if (ev.altKey && !ev.metaKey && !this.optionIsMeta) {
      if (ev.key === 'ArrowLeft') seq = '\x1bb';
      else if (ev.key === 'ArrowRight') seq = '\x1bf';
      else if (ev.key === 'Backspace') seq = '\x17';
    }
    if (seq === null) return true;
    ev.preventDefault();
    this.write(id, seq);
    return false;
  }

  private attach(e: PoolEntry): void {
    e.attached = true;
    e.awaitingSnapshot = true;
    e.unacked = 0;
    daemon.send({ t: 'attach', id: e.id, cols: e.term.cols, rows: e.term.rows });
  }

  private promoteWebgl(e: PoolEntry): void {
    const i = this.webglOrder.indexOf(e.id);
    if (i >= 0) this.webglOrder.splice(i, 1);
    this.webglOrder.push(e.id);
    if (!e.webgl && e.opened) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => this.dropWebgl(e));
        e.term.loadAddon(webgl);
        e.webgl = webgl;
      } catch {
        // DOM renderer it is.
      }
    }
    while (this.webglOrder.length > MAX_WEBGL) {
      const old = this.entries.get(this.webglOrder.shift()!);
      if (old) this.dropWebgl(old);
    }
  }

  private dropWebgl(e: PoolEntry): void {
    const i = this.webglOrder.indexOf(e.id);
    if (i >= 0) this.webglOrder.splice(i, 1);
    e.webgl?.dispose();
    e.webgl = null;
  }

  private ack(e: PoolEntry, chars: number): void {
    e.unacked += chars;
    if (e.unacked >= FLOW.ackChars) {
      daemon.send({ t: 'ack', id: e.id, chars: e.unacked });
      e.unacked = 0;
    }
  }

  private onMessage(m: Incoming): void {
    switch (m.t) {
      case 'welcome':
        this.live = true;
        for (const e of this.entries.values()) {
          e.attached = false;
          if (e.opened && e.host.isConnected) this.attach(e);
        }
        return;
      case 'disconnected':
        this.live = false;
        for (const e of this.entries.values()) e.attached = false;
        return;
      case 'snapshot': {
        const e = this.entries.get(m.id);
        if (!e) return;
        if (m.cols !== e.term.cols || m.rows !== e.term.rows) e.term.resize(m.cols, m.rows);
        // RIS goes through the write queue, so nothing still queued from an earlier attach lands on top.
        e.term.write('\x1bc');
        e.term.write(m.data, () => {
          e.awaitingSnapshot = false;
          e.blocks.restore(m.marks);
          this.refit(e);
          const up = this.scrollMemory?.get(e.id) ?? 0;
          if (up > 0) e.term.scrollToLine(Math.max(0, e.term.buffer.active.baseY - up));
        });
        return;
      }
      case 'data': {
        const e = this.entries.get(m.id);
        if (e) e.term.write(m.data, () => this.ack(e, m.data.length));
        return;
      }
      case 'removed':
        this.release(m.id);
        return;
      case 'error': {
        const e = m.id ? this.entries.get(m.id) : undefined;
        if (e && m.message.startsWith('stalled')) this.attach(e);
        return;
      }
      default:
        return;
    }
  }
}

export const pool = new TerminalPool();
