// AI-18e: the job the render worker takes (plan section 4, V4). The web builds it (src/lib/video/render.ts renderJob;
// render/fixtures/job.json is one) and posts it with the token. Every path is checked here again against one shape, all in
// the job's own post folder under /data/video, so a job can never name a file anywhere else (plan section 2.3).

export const FPS = 30;
/** The longest video: 600 s (video_assets' CHECK) and the 2 s hold, with room for the tempo's rounding. */
export const MAX_SEC = 610;
const MAX_FRAMES = 60;
/** src/lib/video/timeline.ts MAX_TEMPO, which lets a hair over it through (float noise); so does this. */
const MAX_TEMPO = 1.1 + 1e-6;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const AUDIO = new RegExp(`^(${UUID})/audio/${UUID}\\.mp3$`);
const RENDER_ID = new RegExp(`^${UUID}$`);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const SIZES = ['1080x1920', '1920x1080', '1080x1080'];
const KEYS = ['renderId', 'width', 'height', 'fps', 'token', 'audio', 'tempo', 'lengthSec', 'output', 'frames'].sort().join();
const FRAME_KEYS = ['n', 'startSec', 'endSec', 'clip', 'shots'].sort().join();
/**
 * A frame's shots (src/lib/video/timeline.ts frameShots): 25 of its motion, one where each word starts and one where the
 * last word goes dark. A subtitle holds 96 characters, so 48 words: 74 shots at most (contract.test.mjs builds that frame).
 */
export const MAX_SHOTS = 120;
const MAX_WORD = 99;
/** Two times from the web are the same time (they are 1/30 s steps written as decimals). */
const same = (a, b) => Math.abs(a - b) < 1e-6;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const keysOf = (o) => Object.keys(o).sort().join();

/** Frame k's picture count: whole frames at 30 fps, counted from 0, so the segments add up to the whole video. */
export const frameCount = (startSec, endSec) => Math.round(endSec * FPS) - Math.round(startSec * FPS);

/**
 * Shots of a frame `count` pictures long: [picture, word lit] pairs, the first at picture 0, the pictures rising and inside
 * the frame, the word -1 (none) or one of the subtitle's (the page refuses a word its subtitle does not have).
 */
function shotsFit(shots, count) {
  if (!Array.isArray(shots) || shots.length < 1 || shots.length > MAX_SHOTS) return false;
  let before = -1;
  for (const s of shots) {
    if (!Array.isArray(s) || s.length !== 2) return false;
    const [p, w] = s;
    if (!Number.isInteger(p) || p <= before || p >= count || (before === -1 && p !== 0)) return false;
    if (!Number.isInteger(w) || w < -1 || w > MAX_WORD) return false;
    before = p;
  }
  return true;
}

/**
 * The job, when it is one the worker can make: exactly the contract's keys; its own post folder for the narration, the clips
 * and the MP4 (named after the render); one of the three sizes at 30 fps; frames back to back from 0 to lengthSec, each at
 * least one picture long, with its shots (shotsFit). Null otherwise.
 */
export function parseJob(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || keysOf(v) !== KEYS) return null;
  if (typeof v.renderId !== 'string' || !RENDER_ID.test(v.renderId)) return null;
  if (!isNum(v.width) || !isNum(v.height) || !SIZES.includes(`${v.width}x${v.height}`) || v.fps !== FPS) return null;
  if (typeof v.token !== 'string' || !TOKEN.test(v.token)) return null;
  const post = typeof v.audio === 'string' ? AUDIO.exec(v.audio)?.[1] : undefined;
  if (!post || v.output !== `${post}/renders/${v.renderId}.mp4`) return null;
  if (!isNum(v.tempo) || v.tempo < 1 || v.tempo > MAX_TEMPO) return null;
  if (!isNum(v.lengthSec) || v.lengthSec <= 0 || v.lengthSec > MAX_SEC) return null;
  if (!Array.isArray(v.frames) || v.frames.length < 1 || v.frames.length > MAX_FRAMES) return null;
  const clip = new RegExp(`^${post}/clips/${UUID}\\.(?:mp4|mov)$`);
  let at = 0;
  let n = 0;
  for (const f of v.frames) {
    if (!f || typeof f !== 'object' || Array.isArray(f) || keysOf(f) !== FRAME_KEYS) return null;
    if (!Number.isInteger(f.n) || f.n <= n || f.n > 999) return null;
    if (!isNum(f.startSec) || !isNum(f.endSec) || !same(f.startSec, at) || frameCount(f.startSec, f.endSec) < 1) return null;
    if (f.clip !== null && (typeof f.clip !== 'string' || !clip.test(f.clip))) return null;
    if (!shotsFit(f.shots, frameCount(f.startSec, f.endSec))) return null;
    n = f.n;
    at = f.endSec;
  }
  if (!same(at, v.lengthSec)) return null;
  return { ...v, post };
}
