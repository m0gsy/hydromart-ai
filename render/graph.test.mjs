import { describe, expect, it } from 'vitest';

import { concatList, finalArgs, MAX_BYTES, pictureMs, probeArgs, segmentArgs, shotList } from './graph.mjs';

// AI-18e: the ffmpeg argument lists, word for word: a clip frame (the clip covering the frame and growing, the kit on top), a
// kit frame from its shot list (Tahap 1), and the join with the narration at tempo 1.05 and at 1. Every segment carries the same encoder
// parameters, which is what lets the concat demuxer join them with -c copy. Every decoder, the filter graph and x264 run two
// threads, the worker's CPUs, whatever the cores of the box.
const W = 1080;
const H = 1920;
const T2 = ['-threads', '2'];
const ENCODE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30', '-bf', '0', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-video_track_timescale', '15360', ...T2];
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
const SEG = [...QUIET, '-filter_complex_threads', '2'];
/** A file from outside is read as a file, by the demuxer its kind needs. */
const LOCAL = ['-protocol_whitelist', 'file'];

/** The shot list of a frame, read by the concat demuxer as a file. */
const KIT = (list) => [...T2, '-f', 'concat', '-safe', '0', ...LOCAL, '-i', list];
/** The clip's window over a frame of `count` pictures: 100 % to 106 % about its centre (perspective, between pixels). */
const zoom = (count) => {
  const d = `(1-1/(1+0.06*in/${count - 1}))/2`;
  return `perspective=x0=W*${d}:y0=H*${d}:x1=W-W*${d}:y1=H*${d}:x2=W*${d}:y2=H-H*${d}:x3=W-W*${d}:y3=H-H*${d}:interpolation=linear:eval=frame`;
};

describe('segmentArgs', () => {
  it('lays the kit shots over a clip that covers the frame, held when short and growing to 106 %, fading in on the first frame', () => {
    expect(segmentArgs({ width: W, height: H, count: 45, first: true, last: false, shots: '/w/f000.txt', clip: '/v/c.mov', stream: 0, out: '/w/seg-000.mp4' })).toEqual([
      ...SEG,
      '-f', 'mov', ...LOCAL, ...T2, '-i', '/v/c.mov',
      ...KIT('/w/f000.txt'),
      '-filter_complex',
      `[0:0]setpts=PTS-STARTPTS,fps=30,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,tpad=stop_mode=clone:stop=-1,${zoom(45)}[base];` +
        '[1:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1080:1920,setsar=1[kit];' +
        '[base][kit]overlay=0:0:format=auto,format=yuv420p,fade=t=in:st=0:d=0.3[v]',
      '-map', '[v]', '-an', ...ENCODE, '-frames:v', '45', '-fs', `${MAX_BYTES}`, '-f', 'mp4', '/w/seg-000.mp4',
    ]);
  });

  it('reads the clip stream by its number, fading out when it is the last frame', () => {
    expect(segmentArgs({ width: W, height: H, count: 90, first: false, last: true, shots: '/w/f003.txt', clip: '/v/c.mp4', stream: 2, out: '/w/seg-003.mp4' })).toEqual([
      ...SEG,
      '-f', 'mov', ...LOCAL, ...T2, '-i', '/v/c.mp4',
      ...KIT('/w/f003.txt'),
      '-filter_complex',
      `[0:2]setpts=PTS-STARTPTS,fps=30,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,tpad=stop_mode=clone:stop=-1,${zoom(90)}[base];` +
        '[1:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1080:1920,setsar=1[kit];' +
        '[base][kit]overlay=0:0:format=auto,format=yuv420p,fade=t=out:st=2.5:d=0.5[v]',
      '-map', '[v]', '-an', ...ENCODE, '-frames:v', '90', '-fs', `${MAX_BYTES}`, '-f', 'mp4', '/w/seg-003.mp4',
    ]);
  });

  it('plays a kit frame from its shot list, holding the last shot, with no fade between first and last', () => {
    expect(segmentArgs({ width: W, height: H, count: 51, first: false, last: false, shots: '/w/f001.txt', clip: null, out: '/w/seg-001.mp4' })).toEqual([
      ...SEG,
      ...KIT('/w/f001.txt'),
      '-filter_complex', '[0:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1080:1920,setsar=1,format=yuv420p[v]',
      '-map', '[v]', '-an', ...ENCODE, '-frames:v', '51', '-fs', `${MAX_BYTES}`, '-f', 'mp4', '/w/seg-001.mp4',
    ]);
    // 16:9, the last frame: fading out over the last half second of the video.
    const args = segmentArgs({ width: 1920, height: 1080, count: 54, first: false, last: true, shots: '/w/f002.txt', clip: null, out: '/w/seg-002.mp4' });
    expect(args[args.indexOf('-filter_complex') + 1]).toBe('[0:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1920:1080,setsar=1,format=yuv420p,fade=t=out:st=1.3:d=0.5[v]');
  });

  it('cuts a frame shorter than its shots at its own length: the shots past it are never shown', () => {
    // An opening frame of 0.4 s gets 12 pictures of the 25 its motion has; by design its motion is cut, not sped up, so the
    // frame keeps its time on the narration.
    const args = segmentArgs({ width: W, height: H, count: 12, first: true, last: false, shots: '/w/f000.txt', clip: null, out: '/w/seg-000.mp4' });
    expect(args.slice(args.indexOf('-frames:v'), args.indexOf('-frames:v') + 2)).toEqual(['-frames:v', '12']);
  });

  it('fades both ways in a video of one frame, never from before its start', () => {
    const graph = (count) => {
      const args = segmentArgs({ width: W, height: H, count, first: true, last: true, shots: '/w/f.txt', clip: null, out: '/w/s.mp4' });
      return args[args.indexOf('-filter_complex') + 1];
    };
    expect(graph(60)).toBe('[0:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1080:1920,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.3,fade=t=out:st=1.5:d=0.5[v]');
    expect(graph(10)).toContain('fade=t=out:st=0:d=0.5');
    // One picture, shorter than either fade: both start at 0, and ffmpeg's fade simply does not finish.
    expect(graph(1)).toBe('[0:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1080:1920,setsar=1,format=yuv420p,fade=t=in:st=0:d=0.3,fade=t=out:st=0:d=0.5[v]');
  });

  it('lays the kit over a clip in a video of that one frame: both inputs at two threads, both fades, a one-picture zoom never divides by 0', () => {
    expect(segmentArgs({ width: 1080, height: 1080, count: 60, first: true, last: true, shots: '/w/f000.txt', clip: '/v/c.mp4', stream: 1, out: '/w/seg-000.mp4' })).toEqual([
      ...SEG,
      '-f', 'mov', ...LOCAL, ...T2, '-i', '/v/c.mp4',
      ...KIT('/w/f000.txt'),
      '-filter_complex',
      `[0:1]setpts=PTS-STARTPTS,fps=30,scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1,tpad=stop_mode=clone:stop=-1,${zoom(60)}[base];` +
        '[1:v]fps=30,tpad=stop_mode=clone:stop=-1,scale=1080:1080,setsar=1[kit];' +
        '[base][kit]overlay=0:0:format=auto,format=yuv420p,fade=t=in:st=0:d=0.3,fade=t=out:st=1.5:d=0.5[v]',
      '-map', '[v]', '-an', ...ENCODE, '-frames:v', '60', '-fs', `${MAX_BYTES}`, '-f', 'mp4', '/w/seg-000.mp4',
    ]);
    const one = segmentArgs({ width: W, height: H, count: 1, first: true, last: true, shots: '/w/f.txt', clip: '/v/c.mp4', stream: 0, out: '/w/s.mp4' });
    expect(one[one.indexOf('-filter_complex') + 1]).toContain(zoom(2));
  });

  it('refuses a clip without the number of the stream checkClip measured: it is never left to ffmpeg to pick', () => {
    for (const stream of [undefined, null, -1, 1.5, '0', Number.NaN]) {
      expect(() => segmentArgs({ width: W, height: H, count: 30, first: false, last: false, shots: '/w/f.txt', clip: '/v/c.mp4', stream, out: '/w/s.mp4' }), `${stream}`).toThrow(
        'a clip without the number of its video stream',
      );
    }
  });
});

describe('finalArgs', () => {
  it('joins the segments without encoding again and lays the narration under them, sped up, padded, cut and faded', () => {
    expect(finalArgs({ list: '/w/list.txt', audio: '/v/a.mp3', tempo: 1.05, lengthSec: 5, out: '/w/r.mp4.tmp' })).toEqual([
      ...QUIET,
      '-f', 'concat', '-safe', '0', ...LOCAL, '-i', '/w/list.txt',
      '-f', 'mp3', ...LOCAL, '-i', '/v/a.mp3',
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy',
      '-af', 'atempo=1.05,apad,atrim=end=5,afade=t=out:st=4.5:d=0.5',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
      '-movflags', '+faststart', '-fs', `${MAX_BYTES}`, '-f', 'mp4', '/w/r.mp4.tmp',
    ]);
  });

  it('leaves the narration at its own speed at tempo 1, and writes times without float noise', () => {
    const af = (tempo, lengthSec) => {
      const args = finalArgs({ list: 'l', audio: 'a', tempo, lengthSec, out: 'o' });
      return args[args.indexOf('-af') + 1];
    };
    expect(af(1, 5)).toBe('apad,atrim=end=5,afade=t=out:st=4.5:d=0.5');
    expect(af(1.0999999999999999, 0.1 + 0.2 + 4.7)).toBe('atempo=1.1,apad,atrim=end=5,afade=t=out:st=4.5:d=0.5');
  });
});

describe('the rest', () => {
  it('lists the segments in order and refuses a path that could break the list', () => {
    expect(concatList(['/w/seg-000.mp4', '/w/seg-001.mp4'])).toBe("ffconcat version 1.0\nfile '/w/seg-000.mp4'\nfile '/w/seg-001.mp4'\n");
    expect(() => concatList(["/w/it's.mp4"])).toThrow();
    expect(() => concatList(['/w/a\n.mp4'])).toThrow();
  });

  it('draws picture p at its ms on the motion clock: 24 pictures to 800 ms, as the page counts its motion', () => {
    expect([0, 1, 2, 3, 23, 24, 25, 299].map(pictureMs)).toEqual([0, 33, 67, 100, 767, 800, 833, 9967]);
  });

  it("lists a frame's shots, each shown in whole pictures until the next, the last to the frame's end", () => {
    expect(shotList(['/w/f001-000.png', '/w/f001-001.png', '/w/f001-002.png'], [0, 8, 14], 51)).toBe(
      "ffconcat version 1.0\nfile '/w/f001-000.png'\nduration 0.266667\nfile '/w/f001-001.png'\nduration 0.2\nfile '/w/f001-002.png'\nduration 1.233333\n",
    );
    expect(shotList(['/w/f.png'], [0], 1)).toBe("ffconcat version 1.0\nfile '/w/f.png'\nduration 0.033333\n");
    expect(() => shotList(['/w/a.png'], [0, 1], 5)).toThrow();
    expect(() => shotList([], [], 5)).toThrow();
    expect(() => shotList(["/w/it's.png"], [0], 5)).toThrow();
  });

  it('asks ffprobe, reading an MP4 or a MOV as a file and nothing else, for the container and the streams as JSON, sizes uncropped', () => {
    expect(probeArgs('/w/x.mp4.tmp')).toEqual(['-v', 'error', '-flags2', '+ignorecrop', '-f', 'mov', ...LOCAL, '-print_format', 'json', '-show_format', '-show_streams', '/w/x.mp4.tmp']);
  });
});
