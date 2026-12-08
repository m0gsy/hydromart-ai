import { describe, expect, it } from 'vitest';

import { meanVolumeOf, parseLit, statOf, topBoxes, verdict, yavgOf } from './render-check.mjs';

// AI-18e: the readings of render-check.mjs that are not ffprobe's own (the order of the MP4's top-level boxes, as a
// +faststart file has moov before mdat; the mean luma line of ffmpeg's signalstats; the mean volume of its volumedetect),
// and the verdict on all of them.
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

describe('statOf and parseLit', () => {
  it('reads the signalstats value asked for, and the times and sides of the lit word', () => {
    const log = '[Parsed_metadata_2 @ 0x7f] lavfi.signalstats.UAVG=131.5\n';
    expect(statOf(log, 'UAVG')).toBe(131.5);
    expect(statOf(log, 'YAVG')).toBeNull();
    expect(parseLit('1.45:left,1.95:right')).toEqual([
      [1.45, 'left'],
      [1.95, 'right'],
    ]);
    expect(parseLit('2:left')).toEqual([[2, 'left']]);
    for (const bad of ['', '1.45', 'x:left', '1.45:up', '1.45:left,']) expect(parseLit(bad), bad).toBeNull();
  });
});

describe('meanVolumeOf', () => {
  it('reads the mean volume volumedetect printed, silence as -Infinity, and nothing when it printed none', () => {
    const log = ['[Parsed_volumedetect_0 @ 0x7f] n_samples: 441000', '[Parsed_volumedetect_0 @ 0x7f] mean_volume: -23.4 dB', '[Parsed_volumedetect_0 @ 0x7f] max_volume: -18.1 dB', ''].join(String.fromCharCode(10));
    expect(meanVolumeOf(log)).toBe(-23.4);
    expect(meanVolumeOf('[Parsed_volumedetect_0 @ 0x7f] mean_volume: -inf dB')).toBe(Number.NEGATIVE_INFINITY);
    expect(meanVolumeOf('Stream map 0:a:0 matches no streams.')).toBeNull();
  });
});

describe('verdict', () => {
  const WANT = { width: 1080, height: 1920, pictures: 150, seconds: 5, bytes: 98_765 };
  const GOOD = { streams: '1 video, 1 audio', codec: 'h264 High', size: '1080x1920', rate: '30/1', pictures: 150, pictureSec: 5, audio: 'aac 44100', duration: 5.023, bytes: 98_765, boxes: ['ftyp', 'moov', 'mdat'], luma: { 1: 120.5, 4: 201 }, meanVolume: -23.4 };

  it('finds nothing wrong with the video the job wants', () => {
    expect(verdict(GOOD, WANT)).toEqual([]);
    expect(verdict({ ...GOOD, pictureSec: 5.033, duration: 4.965 }, WANT)).toEqual([]);
  });

  it('names each difference', () => {
    const one = (over) => verdict({ ...GOOD, ...over }, WANT);
    expect(one({ streams: '1 video, 0 audio' })).toEqual(['one picture and one sound stream, not 1 video, 0 audio']);
    expect(one({ codec: 'h264 Main' })).toEqual(['H.264 High, not h264 Main']);
    expect(one({ size: '1920x1080' })).toEqual(['1080x1920, not 1920x1080']);
    expect(one({ rate: '25/1' })).toEqual(['30 fps, not 25/1']);
    expect(one({ pictures: 149 })).toEqual(['150 pictures, not 149']);
    expect(one({ pictureSec: 3 })).toEqual(['a picture of 5 s within one frame, not 3']);
    expect(one({ pictureSec: Number.NaN })).toHaveLength(1);
    expect(one({ audio: 'mp3 44100' })).toEqual(['AAC at 44100 Hz, not mp3 44100']);
    expect(one({ duration: 5.05 })).toEqual(['5 s within 0.04, not 5.05']);
    expect(one({ bytes: 1 })).toEqual(['98765 bytes as the database says, not 1']);
    expect(one({ boxes: ['ftyp', 'mdat', 'moov'] })).toEqual(['the index before the data, not ftyp mdat moov']);
    expect(one({ boxes: ['ftyp', 'moov'] })).toHaveLength(1);
    expect(one({ luma: { 1: 120, 4: 16 } })).toEqual(['a picture at 4 s that is not black, mean luma 16']);
    expect(one({ luma: { 1: null, 4: 200 } })).toEqual(['a picture at 1 s that is not black, mean luma null']);
    expect(one({ meanVolume: Number.NEGATIVE_INFINITY })).toEqual(['sound that is not silence, mean volume -Infinity dB']);
    expect(one({ meanVolume: null })).toHaveLength(1);
  });

  it('wants the lit word on the side it was said on, by half a step of blue at least', () => {
    const lit = (seen) => verdict({ ...GOOD, lit: seen }, { ...WANT, lit: [[1.45, 'left'], [1.95, 'right']] });
    expect(lit({ 1.45: 1.7, 1.95: -1.6 })).toEqual([]);
    expect(lit({ 1.45: 0.5, 1.95: -0.5 })).toEqual([]);
    expect(lit({ 1.45: 0.1, 1.95: -1.6 })).toEqual(['the word lit on the left at 1.45 s, blue left minus right 0.1']);
    expect(lit({ 1.45: 1.7, 1.95: 1.6 })).toEqual(['the word lit on the right at 1.95 s, blue left minus right 1.6']);
    expect(lit({ 1.45: null })).toHaveLength(2);
    expect(verdict(GOOD, WANT)).toEqual([]);
  });
});
