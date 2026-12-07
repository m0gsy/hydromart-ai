// AI-18e (CI only): the MP4 the render end to end made, checked as a phone gets it. Runs in the render image, which has
// ffprobe and ffmpeg: one H.264 High picture stream of the size at 30 fps with every picture counted, one AAC stream at
// 44.1 kHz, the length within one frame, the index (moov) before the data (mdat) so a phone plays it while it loads, the
// size the database holds, and a picture at 1 s that is not black. Exits 1 at the first difference.
// Usage: node render-check.mjs <file> <width> <height> <pictures> <seconds> <bytes>
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The types of the file's top-level boxes, in order; `read(offset, length)` gives its bytes. */
export function topBoxes(read, size) {
  const out = [];
  let at = 0;
  while (at + 8 <= size && out.length < 64) {
    const h = read(at, 16);
    let len = h.readUInt32BE(0);
    if (len === 1) len = Number(h.readBigUInt64BE(8));
    else if (len === 0) len = size - at;
    if (len < 8) throw new Error(`a box of ${len} bytes at ${at}`);
    out.push(h.toString('latin1', 4, 8));
    at += len;
  }
  return out;
}

/** The mean luma ffmpeg's signalstats printed, or null. */
export const yavgOf = (log) => {
  const m = /lavfi\.signalstats\.YAVG=([0-9.]+)/.exec(log);
  return m ? Number(m[1]) : null;
};

function check([file, width, height, pictures, seconds, bytes]) {
  const wrong = [];
  const want = (ok, why) => void (ok || wrong.push(why));
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,codec_name,profile,width,height,r_frame_rate,nb_read_frames,sample_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' }),
  );
  const video = probe.streams.filter((s) => s.codec_type === 'video');
  const audio = probe.streams.filter((s) => s.codec_type === 'audio');
  want(video.length === 1 && audio.length === 1, `one picture and one sound stream, not ${video.length} and ${audio.length}`);
  const [v = {}] = video;
  const [a = {}] = audio;
  want(v.codec_name === 'h264' && v.profile === 'High', `H.264 High, not ${v.codec_name} ${v.profile}`);
  want(v.width === Number(width) && v.height === Number(height), `${width}x${height}, not ${v.width}x${v.height}`);
  want(v.r_frame_rate === '30/1', `30 fps, not ${v.r_frame_rate}`);
  want(Number(v.nb_read_frames) === Number(pictures), `${pictures} pictures, not ${v.nb_read_frames}`);
  want(a.codec_name === 'aac' && a.sample_rate === '44100', `AAC at 44100 Hz, not ${a.codec_name} at ${a.sample_rate}`);
  const duration = Number(probe.format?.duration);
  want(Math.abs(duration - Number(seconds)) <= 0.04, `${seconds} s within 0.04, not ${duration}`);
  const size = statSync(file).size;
  want(size === Number(bytes), `${bytes} bytes as the database says, not ${size}`);
  const fd = openSync(file, 'r');
  let boxes;
  try {
    boxes = topBoxes((at, length) => {
      const b = Buffer.alloc(length);
      readSync(fd, b, 0, length, at);
      return b;
    }, size);
  } finally {
    closeSync(fd);
  }
  want(boxes.includes('moov') && boxes.indexOf('moov') < boxes.indexOf('mdat'), `the index before the data, not ${boxes.join(' ')}`);
  const shot = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-'], { encoding: 'utf8' });
  const yavg = yavgOf(`${shot.stdout}${shot.stderr}`);
  want(yavg !== null && yavg > 16, `a picture at 1 s that is not black, mean luma ${yavg}`);
  return { wrong, seen: { codec: `${v.codec_name} ${v.profile}`, size: `${v.width}x${v.height}`, rate: v.r_frame_rate, pictures: v.nb_read_frames, audio: `${a.codec_name} ${a.sample_rate}`, duration, bytes: size, boxes, yavg } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { wrong, seen } = check(process.argv.slice(2));
  console.log(JSON.stringify(seen));
  if (wrong.length > 0) {
    for (const why of wrong) console.error(`render check: wants ${why}`);
    process.exit(1);
  }
}
