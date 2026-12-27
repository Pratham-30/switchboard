import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type CreateOptions,
  type DaemonMessage,
  type SessionMeta,
} from '../../../shared/protocol';

export type Incoming = DaemonMessage | { t: 'disconnected' };
type Listener = (m: Incoming) => void;

class DaemonClient {
  private port: MessagePort | null = null;
  private readonly listeners = new Set<Listener>();
  private reqSeq = 0;
  private readonly pending = new Map<number, { resolve: (s: SessionMeta) => void; reject: (e: Error) => void }>();

  constructor() {
    // Registered at module load, before the preload forwards the port on DOMContentLoaded.
    window.addEventListener('message', (e) => {
      if (e.source === window && e.data === 'sb:port' && e.ports[0]) this.bind(e.ports[0]);
    });
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  send(msg: ClientMessage): void {
    this.port?.postMessage(JSON.stringify(msg));
  }

  create(opts: CreateOptions): Promise<SessionMeta> {
    const req = ++this.reqSeq;
    return new Promise((resolve, reject) => {
      this.pending.set(req, { resolve, reject });
      this.send({ t: 'create', req, opts });
    });
  }

  reopen(id: string): Promise<SessionMeta> {
    const req = ++this.reqSeq;
    return new Promise((resolve, reject) => {
      this.pending.set(req, { resolve, reject });
      this.send({ t: 'reopen', req, id });
    });
  }

  private bind(port: MessagePort): void {
    this.port?.close();
    this.port = port;
    port.onmessage = (e) => this.dispatch(JSON.parse(e.data as string) as Incoming);
    this.send({ t: 'hello', protocol: PROTOCOL_VERSION, role: 'window' });
  }

  private dispatch(m: Incoming): void {
    if (m.t === 'created') {
      this.pending.get(m.req)?.resolve(m.session);
      this.pending.delete(m.req);
    } else if (m.t === 'error' && m.req !== undefined) {
      this.pending.get(m.req)?.reject(new Error(m.message));
      this.pending.delete(m.req);
    } else if (m.t === 'disconnected') {
      for (const p of this.pending.values()) p.reject(new Error('disconnected from the daemon'));
      this.pending.clear();
    }
    for (const l of this.listeners) l(m);
  }
}

export const daemon = new DaemonClient();
