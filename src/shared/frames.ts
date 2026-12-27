// 4-byte big-endian length, then UTF-8 JSON. Node-only: the renderer gets plain JSON strings from main.
const HEADER = 4;
export const MAX_FRAME = 32 * 1024 * 1024;

export function encodeFrame(json: string): Buffer {
  const body = Buffer.from(json, 'utf8');
  const out = Buffer.allocUnsafe(HEADER + body.length);
  out.writeUInt32BE(body.length, 0);
  body.copy(out, HEADER);
  return out;
}

export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);

  constructor(private readonly onFrame: (json: string) => void) {}

  /** Throws on an oversized frame; drop the connection, the stream can't be resynced. */
  push(chunk: Buffer): void {
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    let off = 0;
    while (this.buf.length - off >= HEADER) {
      const len = this.buf.readUInt32BE(off);
      if (len > MAX_FRAME) throw new Error(`frame of ${len} bytes exceeds the ${MAX_FRAME}-byte limit`);
      if (this.buf.length - off - HEADER < len) break;
      const json = this.buf.toString('utf8', off + HEADER, off + HEADER + len);
      off += HEADER + len;
      this.onFrame(json);
    }
    if (off > 0) this.buf = this.buf.subarray(off);
  }
}
