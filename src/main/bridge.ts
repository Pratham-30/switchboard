import { MessageChannelMain, type BrowserWindow, type MessagePortMain } from 'electron';
import type { Socket } from 'node:net';
import { encodeFrame, FrameDecoder } from '../shared/frames';
import type { DaemonLink } from './daemon-link';

/** One daemon connection per window; frames pass through as JSON strings, unparsed. */
export class Bridge {
  private socket: Socket | null = null;
  private port: MessagePortMain | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly daemon: DaemonLink,
  ) {
    win.webContents.on('did-finish-load', () => void this.connect());
  }

  async connect(): Promise<void> {
    this.teardown();
    const { port1, port2 } = new MessageChannelMain();
    this.port = port1;
    let socket: Socket;
    try {
      socket = await this.daemon.connect();
    } catch (e) {
      if (!this.win.isDestroyed()) this.win.webContents.send('sb:daemon-error', e instanceof Error ? e.message : String(e));
      return;
    }
    if (this.port !== port1 || this.win.isDestroyed()) {
      socket.destroy();
      return;
    }
    this.socket = socket;
    const decoder = new FrameDecoder((json) => port1.postMessage(json));
    socket.on('data', (chunk: Buffer) => {
      try {
        decoder.push(chunk);
      } catch {
        socket.destroy();
      }
    });
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      port1.postMessage('{"t":"disconnected"}');
    });
    socket.on('error', () => {});
    port1.on('message', (e) => {
      if (typeof e.data === 'string' && this.socket === socket) socket.write(encodeFrame(e.data));
    });
    port1.start();
    this.win.webContents.postMessage('sb:port', null, [port2]);
  }

  dispose(): void {
    this.teardown();
  }

  private teardown(): void {
    const s = this.socket;
    this.socket = null;
    s?.destroy();
    this.port?.close();
    this.port = null;
  }
}
