// AI-18e: the ffmpeg argument lists of a render (plan sections 2.2 and 4, V4). Pure: paths in, argument arrays out.
// One H.264 segment per frame, every one with the same parameters (30 fps, no B-frames, a closed GOP of 30, one track
// timescale), so the concat demuxer joins them with -c copy; then the narration is muxed in. Every file ffmpeg writes is
// capped at the room the web keeps for one MP4 under the quota, since the web takes the size the worker reports.
import { FPS } from './contract.mjs';

/** The most one file may hold (src/lib/video/render.ts RENDER_HEADROOM_BYTES): over it the video comes out short and fails. */
export const MAX_BYTES = 300 * 1024 ** 2;
/** A depot clip grows from 100 % to 106 % over its frame (Tahap 1, owner 8 Dec 2026). */
export const CLIP_ZOOM = 0.06;
const FADE_IN_SEC = 0.3;
const FADE_OUT_SEC = 0.5;
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
/**
 * Every decoder, the filter graph and x264 run as many threads as the worker has CPUs (cpus 2.0). ffmpeg would otherwise
 * start them by the cores of the box, each holding pictures in memory: 904 MiB rather than 445 for a 1080 segment on 16
 * cores, so the memory CI measures (scripts/video-e2e/graph-check.mjs) would not be the VPS's. Two CPUs are no faster.
 */
const THREADS = ['-threads', '2'];
const GRAPH_THREADS = ['-filter_complex_threads', '2'];
/** The same for every segment: what lets -c copy join them. */
const ENCODE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', `${FPS}`, '-bf', '0', '-g', `${FPS}`, '-keyint_min', `${FPS}`, '-sc_threshold', '0', '-video_track_timescale', '15360', ...THREADS];
const HOLD = 'tpad=stop_mode=clone:stop=-1';
/**
 * What a file from outside may make ffmpeg open: the file itself, read by the one demuxer its kind needs, never one ffmpeg
 * guesses from its bytes (a playlist or a concat list in a clip's clothes would open other files or the network).
 */
const LOCAL = ['-protocol_whitelist', 'file'];
const MOV = ['-f', 'mov', ...LOCAL];

/** A time for a filter, without float noise (5 rather than 5.000000000000001). */
const sec = (v) => `${Math.round(v * 1e6) / 1e6}`;

/** The `t` (ms) the page draws picture `p` of a frame at: the motion's own clock, on the video's pictures. */
export const pictureMs = (p) => Math.round((p * 1000) / FPS);

/** A path ffconcat can list (the paths are built from UUIDs and fixed names: no quote can be in one). */
const listable = (files) => {
  if (files.some((f) => f.includes("'") || f.includes('\n'))) throw new Error('a path that cannot be listed');
  return files;
};

/** The concat list of the segments, in order. */
export const concatList = (files) => `ffconcat version 1.0\n${listable(files).map((f) => `file '${f}'\n`).join('')}`;

/**
 * The concat list of one frame's shots (Tahap 1): shot i shows from its picture `pictures[i]` until the next one's, the last
 * until the frame's `count` pictures end. The durations are whole pictures, so the kit layer changes on the video's own
 * pictures.
 */
export function shotList(files, pictures, count) {
  if (files.length !== pictures.length || files.length === 0) throw new Error('a shot list needs one picture per shot');
  return `ffconcat version 1.0\n${listable(files)
    .map((f, i) => `file '${f}'\nduration ${sec(((pictures[i + 1] ?? count) - pictures[i]) / FPS)}\n`)
    .join('')}`;
}

/**
 * The clip seen through a window that shrinks about its centre to 1 / (1 + CLIP_ZOOM) of the frame over pictures 0 to `n`
 * (`in`, the picture's number), stretched back over the whole frame: a zoom sampled between pixels.
 */
const zoomWindow = (n) => {
  const d = `(1-1/(1+${CLIP_ZOOM}*in/${n}))/2`;
  const [left, top, right, bottom] = [`W*${d}`, `H*${d}`, `W-W*${d}`, `H-H*${d}`];
  return `perspective=x0=${left}:y0=${top}:x1=${right}:y1=${top}:x2=${left}:y2=${bottom}:x3=${right}:y3=${bottom}:interpolation=linear:eval=frame`;
};

/**
 * One frame's segment: `count` pictures of `width` x `height`. The kit layer is `shots`, the frame's shot list (shotList), its
 * last picture held. With `clip`, the clip fills the frame (scaled to cover, centred, cut), from its first second, without
 * its sound, its last picture held when it is shorter, growing from 100 % to 106 % about its centre over the frame (the
 * perspective filter samples between pixels, so the zoom never steps a whole pixel at a time), and the kit layer (shot
 * without a background) on top: the clip's stream number `stream`, the one checkClip measured, so the picture decoded is the
 * picture measured whatever stream ffmpeg would pick itself. The first segment fades in from black, the last one fades out.
 */
export function segmentArgs({ width, height, count, first, last, shots, clip, stream, out }) {
  if (clip && !(Number.isInteger(stream) && stream >= 0)) throw new Error('a clip without the number of its video stream');
  const kitInput = [...THREADS, '-f', 'concat', '-safe', '0', ...LOCAL, '-i', shots];
  const kitAt = clip ? 1 : 0;
  const kit = `[${kitAt}:v]fps=${FPS},${HOLD},scale=${width}:${height},setsar=1`;
  const finish = ['format=yuv420p', ...(first ? [`fade=t=in:st=0:d=${FADE_IN_SEC}`] : []), ...(last ? [`fade=t=out:st=${sec(Math.max(0, count / FPS - FADE_OUT_SEC))}:d=${FADE_OUT_SEC}`] : [])].join(',');
  const graph = clip
    ? `[0:${stream}]setpts=PTS-STARTPTS,fps=${FPS},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,${HOLD},${zoomWindow(Math.max(1, count - 1))}[base];${kit}[kit];[base][kit]overlay=0:0:format=auto,${finish}[v]`
    : `${kit},${finish}[v]`;
  return [...QUIET, ...GRAPH_THREADS, ...(clip ? [...MOV, ...THREADS, '-i', clip] : []), ...kitInput, '-filter_complex', graph, '-map', '[v]', '-an', ...ENCODE, '-frames:v', `${count}`, '-fs', `${MAX_BYTES}`, '-f', 'mp4', out];
}

/**
 * The video: the segments joined without encoding again, and the narration sped up by `tempo` when it is over 1, padded with
 * silence and cut at `lengthSec`, fading out with the picture. AAC 128 kb/s at 44.1 kHz, the index before the data
 * (+faststart) so a phone plays it while it loads.
 */
export function finalArgs({ list, audio, tempo, lengthSec, out }) {
  const sound = [...(tempo > 1 ? [`atempo=${sec(tempo)}`] : []), 'apad', `atrim=end=${sec(lengthSec)}`, `afade=t=out:st=${sec(lengthSec - FADE_OUT_SEC)}:d=${FADE_OUT_SEC}`].join(',');
  return [...QUIET, '-f', 'concat', '-safe', '0', ...LOCAL, '-i', list, '-f', 'mp3', ...LOCAL, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', sound, '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart', '-fs', `${MAX_BYTES}`, '-f', 'mp4', out];
}

/**
 * What ffprobe says about an MP4 or a MOV (a clip, or the video made), as JSON: its container and its streams. A picture's
 * size is the size its decoder allocates (+ignorecrop): an H.264 or HEVC stream that codes 8K and crops itself to 720p says
 * 8192x4320, not the 1280x720 ffprobe gives otherwise, whatever its container says (a coding's padding under 16 px stays
 * hidden). ffprobe reads the start of a stream only: a clip that grows past it later, or a codec that crops itself without
 * heeding +ignorecrop, meets the worker's memory limit instead, which kills ffmpeg (not the worker) and fails the job.
 */
export const probeArgs = (file) => ['-v', 'error', '-flags2', '+ignorecrop', ...MOV, '-print_format', 'json', '-show_format', '-show_streams', file];
