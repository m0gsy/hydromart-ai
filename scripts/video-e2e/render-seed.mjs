// AI-18e (CI only): the rows of the render end to end, printed as SQL for psql as the owning role. A VIDEO draft of three
// frames (the opening over a depot clip, a still frame, the closing frame), the approved STPW claim the closing frame names
// (written by one person, approved by another), the READY clip, the kept narration of the subtitles with timings that end
// at 3 s (so the web finds it and calls no vendor), and the waiting render with its snapshot, as "Buat video" writes it.
// The video comes out 3 s of speech plus the 2 s hold: 150 pictures. render-seed.test.mjs holds these rows to the app's
// own rules: the frames parse, the text hash is the one the web looks up, the timeline is 5 s, the job passes the worker.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const SPEECH_SEC = 3;
/** A company fact as the claims CHECK takes it (claims_figure_shape: "STPW " first, no amount, no money word). */
export const STPW = 'STPW 000000000000 (data uji CI)';

/** The storyboard of the post: three frames of one timeline, the first over the clip. */
export const framesOf = (clip) => [
  { n: 1, name: 'Pembuka', startSec: 0, endSec: 1.5, subtitle: 'Selamat datang di depot Hydromart.', motion: ['Garis gelombang masuk dari kiri'], aspect: 'VERTICAL', screen: { headline: 'Depot Hydromart' }, clipId: clip },
  { n: 2, name: 'Isi ulang', startSec: 1.5, endSec: 3.5, subtitle: 'Air diisi di depan Anda.', motion: ['Subtitle tetap di tempat selama frame'], aspect: 'VERTICAL' },
  { n: 3, name: 'Penutup', startSec: 3.5, endSec: 5, subtitle: 'Datang hari ini.', motion: ['Tombol naik dan muncul'], aspect: 'VERTICAL', closing: true },
];

/** What is spoken: the subtitles joined by one space (src/lib/video/timeline.ts narrationText). */
export const textOf = (frames) => frames.map((f) => f.subtitle).join(' ');

/** ElevenLabs' timings for `text` as if spoken evenly over SPEECH_SEC: the last character ends at exactly 3 s. */
export function alignmentOf(text) {
  const characters = Array.from(text);
  const n = characters.length;
  return {
    characters,
    character_start_times_seconds: characters.map((_, i) => (i * SPEECH_SEC) / n),
    character_end_times_seconds: characters.map((_, i) => ((i + 1) * SPEECH_SEC) / n),
  };
}

const lit = (v) => `'${String(v).replaceAll("'", "''")}'`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The SQL, one statement a line. Ids are lower-case UUIDs, days YYYY-MM-DD, sizes whole bytes over 0. */
export function seedSql({ post, clip, audio, claim, writer, approver, day, from, clipBytes, audioBytes, voice, model }) {
  for (const id of [post, clip, audio, claim, writer, approver]) if (!UUID.test(id)) throw new Error(`not a UUID: ${id}`);
  for (const d of [day, from]) if (!DAY.test(d)) throw new Error(`not a day: ${d}`);
  for (const b of [clipBytes, audioBytes]) if (!(Number.isSafeInteger(b) && b > 0)) throw new Error(`not a size: ${b}`);
  if (!/^[A-Za-z0-9]{1,64}$/.test(voice) || !/^[a-z0-9_]{1,64}$/.test(model)) throw new Error('not a voice or a model');
  const frames = framesOf(clip);
  const text = textOf(frames);
  const hash = createHash('sha256').update(text, 'utf8').digest('hex');
  return [
    `INSERT INTO content_items (id, scheduled_on, channel, format, topic, title, body, author, created_by, last_edited_by) VALUES (${lit(post)}, ${lit(day)}, 'TIKTOK', 'VIDEO', 'KABAR_HYDROMART', 'Video render CI', ${lit(text)}, 'PERSON', ${lit(writer)}, ${lit(writer)});`,
    `INSERT INTO video_assets (content_id, duration_sec, aspect, shot_list, frames) VALUES (${lit(post)}, 10, 'VERTICAL', 'Adegan 1: depot.', ${lit(JSON.stringify(frames))}::jsonb);`,
    `INSERT INTO claims (id, text, category, source_kind, source_ref, valid_from, created_by, figure_key) VALUES (${lit(claim)}, ${lit(STPW)}, 'LAINNYA', 'DOKUMEN', 'Dokumen resmi', ${lit(from)}, ${lit(writer)}, 'perusahaan.stpw');`,
    `UPDATE claims SET status = 'APPROVED', approved_by = ${lit(approver)}, approved_at = now() WHERE id = ${lit(claim)};`,
    `INSERT INTO video_clips (id, content_id, ext, declared_bytes, original_name, attested_by, attested_at) VALUES (${lit(clip)}, ${lit(post)}, 'mp4', ${clipBytes}, 'VID_CI.mp4', ${lit(writer)}, now());`,
    `UPDATE video_clips SET status = 'READY', bytes = declared_bytes WHERE id = ${lit(clip)};`,
    `INSERT INTO video_audio (id, content_id, text_hash, model, voice_id, chars, bytes, duration_ms, alignment) VALUES (${lit(audio)}, ${lit(post)}, ${lit(hash)}, ${lit(model)}, ${lit(voice)}, ${Array.from(text).length}, ${audioBytes}, ${SPEECH_SEC * 1000}, ${lit(JSON.stringify(alignmentOf(text)))}::jsonb);`,
    `INSERT INTO video_renders (content_id, aspect, frames, frames_md5, requested_by) SELECT content_id, 'VERTICAL'::"VideoAspect", frames, md5(frames::text), ${lit(writer)}::uuid FROM video_assets WHERE content_id = ${lit(post)};`,
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [post, clip, audio, claim, writer, approver, day, from, clipBytes, audioBytes, voice, model] = process.argv.slice(2);
  console.log(seedSql({ post, clip, audio, claim, writer, approver, day, from, clipBytes: Number(clipBytes), audioBytes: Number(audioBytes), voice, model }));
}
