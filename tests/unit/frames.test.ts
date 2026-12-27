import { describe, expect, it } from 'vitest';
import { encodeFrame, FrameDecoder, MAX_FRAME } from '../../src/shared/frames';

describe('frames', () => {
  it('decodes frames split at every byte boundary', () => {
    const msgs = ['{"t":"a"}', '{"t":"b","data":"héllo 日本 \u{1D11E}"}', '{}'];
    const wire = Buffer.concat(msgs.map(encodeFrame));
    for (let cut = 1; cut < wire.length; cut += 1) {
      const out: string[] = [];
      const d = new FrameDecoder((j) => out.push(j));
      d.push(wire.subarray(0, cut));
      d.push(wire.subarray(cut));
      expect(out).toEqual(msgs);
    }
  });

  it('decodes many frames from one chunk', () => {
    const out: string[] = [];
    const d = new FrameDecoder((j) => out.push(j));
    d.push(Buffer.concat(Array.from({ length: 50 }, (_, i) => encodeFrame(`{"i":${i}}`))));
    expect(out).toHaveLength(50);
    expect(out[49]).toBe('{"i":49}');
  });

  it('rejects an oversized frame', () => {
    const d = new FrameDecoder(() => {});
    const header = Buffer.alloc(4);
    header.writeUInt32BE(MAX_FRAME + 1, 0);
    expect(() => d.push(header)).toThrow(/exceeds/);
  });
});
