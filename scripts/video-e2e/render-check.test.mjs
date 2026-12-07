import { describe, expect, it } from 'vitest';

import { topBoxes, yavgOf } from './render-check.mjs';

// AI-18e: the two readings of render-check.mjs that are not ffprobe's own: the order of the MP4's top-level boxes (a
// +faststart file has moov before mdat) and the mean luma line of ffmpeg's signalstats.
const box = (type, body = 0) => {
  const b = Buffer.alloc(8 + body);
  b.writeUInt32BE(8 + body, 0);
  b.write(type, 4, 'latin1');
  return b;
};
const boxesOf = (file) => topBoxes((at, length) => Buffer.concat([file.subarray(at, at + length), Buffer.alloc(length)]).subarray(0, length), file.length);

describe('topBoxes', () => {
  it('lists the top-level boxes in order, whatever their size field says', () => {
    expect(boxesOf(Buffer.concat([box('ftyp', 16), box('moov', 40), box('mdat', 100)]))).toEqual(['ftyp', 'moov', 'mdat']);
    expect(boxesOf(Buffer.concat([box('ftyp', 16), box('mdat', 100), box('moov', 40)]))).toEqual(['ftyp', 'mdat', 'moov']);
    // A 64-bit size (size field 1) and a box that runs to the end (size field 0).
    const large = Buffer.alloc(16 + 24);
    large.writeUInt32BE(1, 0);
    large.write('mdat', 4, 'latin1');
    large.writeBigUInt64BE(40n, 8);
    const last = box('free', 12);
    last.writeUInt32BE(0, 0);
    expect(boxesOf(Buffer.concat([box('moov', 8), large, last]))).toEqual(['moov', 'mdat', 'free']);
  });

  it('refuses a box shorter than its own header, which would loop for ever', () => {
    const bad = box('ftyp', 8);
    bad.writeUInt32BE(4, 0);
    expect(() => boxesOf(bad)).toThrow(/a box of 4 bytes/);
  });
});

describe('yavgOf', () => {
  it('reads the mean luma signalstats printed, and nothing when it printed none', () => {
    expect(yavgOf('[Parsed_metadata_1 @ 0x7f] frame:0 pts:30\n[Parsed_metadata_1 @ 0x7f] lavfi.signalstats.YAVG=117.25\n')).toBe(117.25);
    expect(yavgOf('Output file is empty, nothing was encoded')).toBeNull();
  });
});
