// AI-18e (CI only): the MP4 the render end to end made, checked as a phone gets it. Runs in the render image, which has
// ffprobe and ffmpeg: one H.264 High picture stream of the size at 30 fps with every picture counted and the picture as
// long as the video, one AAC stream at 44.1 kHz, the file within 0.04 s of the length, the index (moov) before the data
// (mdat) so a phone plays it while it loads, the size the database holds, a picture at 1 s (the clip under the opening
// frame) and at 4 s (the closing frame) that is not black, and sound that is not silence. Names every difference, then
// exits 1.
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

/** The mean volume ffmpeg's volumedetect printed, in dB (-Infinity for pure silence), or null. */
export const meanVolumeOf = (log) => {
  const m = /mean_volume: (-?[0-9.]+|-inf) dB/.exec(log);
  if (!m) return null;
  return m[1] === '-inf' ? Number.NEGATIVE_INFINITY : Number(m[1]);
};

/** What differs between what was read off the file (`seen`) and what the job wants, one line each; empty when nothing does. */
export function verdict(seen, want) {
  const wrong = [];
  const need = (ok, why) => void (ok || wrong.push(why));
  need(seen.streams === '1 video, 1 audio', `one picture and one sound stream, not ${seen.streams}`);
  need(seen.codec === 'h264 High', `H.264 High, not ${seen.codec}`);
  need(seen.size === `${want.width}x${want.height}`, `${want.width}x${want.height}, not ${seen.size}`);
  need(seen.rate === '30/1', `30 fps, not ${seen.rate}`);
  need(seen.pictures === want.pictures, `${want.pictures} pictures, not ${seen.pictures}`);
  need(Math.abs(seen.pictureSec - want.seconds) <= 1 / 30 + 1e-6, `a picture of ${want.seconds} s within one frame, not ${seen.pictureSec}`);
  need(seen.audio === 'aac 44100', `AAC at 44100 Hz, not ${seen.audio}`);
  need(Math.abs(seen.duration - want.seconds) <= 0.04, `${want.seconds} s within 0.04, not ${seen.duration}`);
  need(seen.bytes === want.bytes, `${want.bytes} bytes as the database says, not ${seen.bytes}`);
  need(seen.boxes.includes('moov') && seen.boxes.includes('mdat') && seen.boxes.indexOf('moov') < seen.boxes.indexOf('mdat'), `the index before the data, not ${seen.boxes.join(' ')}`);
  for (const [at, yavg] of Object.entries(seen.luma)) need(yavg !== null && yavg > 16, `a picture at ${at} s that is not black, mean luma ${yavg}`);
  need(seen.meanVolume !== null && seen.meanVolume > -60, `sound that is not silence, mean volume ${seen.meanVolume} dB`);
  return wrong;
}

/** The mean luma of the picture at `at` s, or of the part of it `crop` (an ffmpeg crop) cuts out; null when there is none. */
export const lumaAt = (file, at, crop = null) => {
  const vf = [...(crop ? [`crop=${crop}`] : []), 'signalstats', 'metadata=mode=print:key=lavfi.signalstats.YAVG'].join(',');
  const shot = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', `${at}`, '-i', file, '-frames:v', '1', '-vf', vf, '-f', 'null', '-'], { encoding: 'utf8' });
  return yavgOf(`${shot.stdout}${shot.stderr}`);
};

/** Everything verdict() looks at, read off the file with ffprobe, ffmpeg and its own bytes; the luma of the pictures at `times`. */
export function read(file, times = [1, 4]) {
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,codec_name,profile,width,height,r_frame_rate,nb_read_frames,sample_rate,duration:format=duration', '-of', 'json', file], { encoding: 'utf8' }),
  );
  const video = probe.streams.filter((s) => s.codec_type === 'video');
  const audio = probe.streams.filter((s) => s.codec_type === 'audio');
  const [v = {}] = video;
  const [a = {}] = audio;
  const size = statSync(file).size;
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
  const volume = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return {
    streams: `${video.length} video, ${audio.length} audio`,
    codec: `${v.codec_name} ${v.profile}`,
    size: `${v.width}x${v.height}`,
    rate: v.r_frame_rate,
    pictures: Number(v.nb_read_frames),
    pictureSec: Number(v.duration),
    audio: `${a.codec_name} ${a.sample_rate}`,
    duration: Number(probe.format?.duration),
    bytes: size,
    boxes,
    luma: Object.fromEntries(times.map((at) => [at, lumaAt(file, at)])),
    meanVolume: meanVolumeOf(`${volume.stdout}${volume.stderr}`),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, width, height, pictures, seconds, bytes] = process.argv.slice(2);
  const seen = read(file);
  console.log(JSON.stringify({ ...seen, meanVolume: `${seen.meanVolume}` }));
  const wrong = verdict(seen, { width: Number(width), height: Number(height), pictures: Number(pictures), seconds: Number(seconds), bytes: Number(bytes) });
  for (const why of wrong) console.error(`render check: wants ${why}`);
  if (wrong.length > 0) process.exitCode = 1;
}
