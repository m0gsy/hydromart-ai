import { describe, expect, it, vi } from 'vitest';

import { SAMPLE_CHECKS, SAMPLE_FRAMES, SAMPLE_INPUT } from '../../app/kit/storyboard-sample';
import { NO_AI_PEOPLE, contentVersion } from '../content/rules';
import { decideContent } from '../content/service';
import { videoTemplateDraft } from './copy';
import { chunkSubtitle, clipIdsOf, framesFromBody, framesText, keepClips, lineCount, MOTION_BODY, MOTION_CLOSE, MOTION_OPEN, parseFrames, SUBTITLE_MAX, templateFrames, withoutClips, type Frame } from './frames';
import { AI_LABEL_CHECK, ruleLabel, ruleLegal, ruleNoAiPeople, ruleNumbers, rulePromise, ruleReadable, ruleSubtitle, ruleWording, videoRuleChecks, videoRuleInput, videoRulesPass, type VideoRuleInput } from './rules';

const frame = (over: Partial<Frame> = {}): Frame => ({ n: 1, name: 'Pembuka', startSec: 0, endSec: 5, subtitle: 'Halo.', motion: [], aspect: 'VERTICAL', ...over });
const base = (over: Partial<VideoRuleInput> = {}): VideoRuleInput => ({ ...SAMPLE_INPUT, stpw: 'STPW terdaftar.', ...over });

describe('parseFrames: the one validator', () => {
  const two = [frame(), frame({ n: 2, startSec: 5, endSec: 10 })];
  it('accepts an ordered, gapless storyboard, and each aspect is its own timeline', () => {
    expect(parseFrames(two, 10)).toHaveLength(2);
    expect(parseFrames(SAMPLE_FRAMES, 20)).toHaveLength(4);
  });
  it.each([
    ['not an array', {}],
    ['empty', []],
    ['n not from 1', [frame({ n: 2 })]],
    ['a gap', [frame(), frame({ n: 2, startSec: 6, endSec: 10 })]],
    ['an overlap', [frame(), frame({ n: 2, startSec: 4, endSec: 10 })]],
    ['starts after 0', [frame({ startSec: 1 })]],
    ['empty span', [frame({ endSec: 0 })]],
    ['past the duration', [frame({ endSec: 11 })]],
    ['finer than a tenth', [frame({ endSec: 5.05 })]],
    ['an empty subtitle', [frame({ subtitle: '' })]],
    ['a subtitle over 2 lines', [frame({ subtitle: 'x'.repeat(SUBTITLE_MAX.VERTICAL + 1) })]],
    ['an unknown aspect', [frame({ aspect: 'TALL' as never })]],
    ['motion that is not text', [frame({ motion: [1 as never] })]],
    ['an on-screen part with an unknown key', [frame({ screen: { title: 'x' } as never })]],
    ['an on-screen headline that is too long', [frame({ screen: { headline: 'x'.repeat(81) } })]],
    ['too many steps', [frame({ screen: { steps: Array.from({ length: 9 }, () => 'a') } })]],
    ['closing that is not true', [frame({ closing: false as never })]],
  ])('refuses %s', (_name, value) => expect(parseFrames(value, 10)).toBeNull());
  it('keeps an optional on-screen part and the closing mark, and reads them as text', () => {
    const f = frame({ screen: { headline: 'Judul', steps: ['Satu'], note: 'Catatan' }, closing: true });
    expect(parseFrames([f], 10)).toEqual([f]);
    expect(framesText([f])).toContain('Catatan');
    expect(ruleWording(base({ frames: [frame({ screen: { headline: 'Raih passive income' } })] })).result).toBe('fail');
  });
  it('counts lines by greedy wrap', () => {
    expect(lineCount('a b c', 44)).toBe(1);
    expect(lineCount(SAMPLE_FRAMES[1]!.subtitle, 44)).toBe(2);
    expect(lineCount('kata '.repeat(30), 44)).toBeGreaterThan(2);
  });
  it('cuts long words into pieces of at most 2 lines', () => {
    const pieces = chunkSubtitle('kata '.repeat(40));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every((p) => lineCount(p, 44) <= 2)).toBe(true);
    expect(pieces.join(' ')).toBe('kata '.repeat(40).trim());
  });
});

describe('the template writes frames', () => {
  const claims = [{ text: 'Depot buka setiap hari pukul 07.00 dan melayani antar galon ke rumah dalam satu jam setelah pesanan.' }, { text: 'Air diperiksa setiap minggu.' }];
  it.each([5, 15, 60, 600])('covers %s seconds with valid, gapless frames that say the narration', (sec) => {
    const d = videoTemplateDraft(claims, sec, true);
    const frames = parseFrames(d.frames, sec)!;
    expect(frames).not.toBeNull();
    expect(frames[0]!.startSec).toBe(0);
    expect(frames.at(-1)!.endSec).toBe(sec);
    expect(frames.map((f) => f.subtitle).join(' ')).toBe(d.body);
    expect(frames[0]!.name).toBe('Pembuka');
    expect(frames[0]!.screen?.headline).toBeTruthy();
    expect(frames.at(-1)!.name).toBe('Penutup');
    expect(frames.at(-1)!.closing).toBe(true);
  });
  it('keeps the old text fields filled', () => {
    const d = videoTemplateDraft(claims, 60, true);
    expect(d.shotList).toContain('Adegan 1');
    expect(d.onScreenText).toBe('Hydromart');
  });
  it('gives nothing rather than invalid frames', () => {
    expect(templateFrames([{ name: 'Isi', text: 'x'.repeat(200), motion: [] }], 10)).toBeNull();
  });
});

describe('the 8 video rules', () => {
  it('reads 5 lolos, 2 cek manual, 1 belum lolos on the PDF sample, in the PDF order', () => {
    expect(SAMPLE_CHECKS.map((c) => c.result)).toEqual(['pass', 'pass', 'pass', 'pass', 'manual', 'pass', 'manual', 'fail']);
    expect(SAMPLE_CHECKS[4]!.text).toBe(AI_LABEL_CHECK);
    expect(SAMPLE_CHECKS[7]!.text).toBe('Nama PT Indowater Air Minum dan nomor STPW di frame penutup: nomor STPW masih kosong');
    expect(videoRulesPass(SAMPLE_CHECKS)).toBe(false);
    expect(videoRulesPass(videoRuleChecks(base()))).toBe(true);
  });
  it('wording: no refused term, passive income or "pasti balik modal" anywhere in the video', () => {
    expect(ruleWording(base()).result).toBe('pass');
    expect(ruleWording(base({ body: 'Raih passive income.' }))).toMatchObject({ result: 'fail', code: 'wording' });
    expect(ruleWording(base({ frames: [frame({ subtitle: 'Pasti balik modal.' })] })).result).toBe('fail');
    expect(ruleWording(base({ onScreenText: 'ikut \u2014 sekarang' })).result).toBe('fail');
  });
  it('promise: no promise of yield or result', () => {
    expect(rulePromise(base()).result).toBe('pass');
    expect(rulePromise(base({ body: 'Dijamin untung.' }))).toMatchObject({ result: 'fail', code: 'promise' });
    expect(rulePromise(base({ frames: [frame({ subtitle: 'Imbal hasil tetap.' })] })).result).toBe('fail');
  });
  it('brief: the no-AI-people line must close the brief, and no testimonial anywhere', () => {
    expect(ruleNoAiPeople(base()).result).toBe('pass');
    expect(ruleNoAiPeople(base({ visualBrief: 'Rekam orang.' }))).toMatchObject({ result: 'fail', code: 'brief' });
    expect(ruleNoAiPeople(base({ visualBrief: null })).result).toBe('fail');
    expect(ruleNoAiPeople(base({ body: 'Testimoni mitra kami.' })).result).toBe('fail');
    expect(ruleNoAiPeople(base({ visualBrief: `Foto. ${NO_AI_PEOPLE}` })).result).toBe('pass');
  });
  it('numbers: figures from approved, valid claims only (claims first)', () => {
    expect(ruleNumbers(base()).result).toBe('pass');
    expect(ruleNumbers(base({ frames: [frame({ subtitle: 'Hanya 99 hari.' })] }))).toMatchObject({ result: 'fail', code: 'numbers' });
    expect(ruleNumbers(base({ cited: [{ ...SAMPLE_INPUT.cited[0]!, status: 'WITHDRAWN' }] }))).toMatchObject({ result: 'fail', code: 'claims' });
    expect(ruleNumbers(base({ scheduledOn: '2025-01-01' }))).toMatchObject({ result: 'fail', code: 'claims' });
  });
  it('label: a check the approver ticks, to switch the platform AI label on at upload (nothing is drawn on the frames)', () => {
    expect(ruleLabel()).toEqual({ result: 'manual', text: AI_LABEL_CHECK });
    expect(AI_LABEL_CHECK).toMatch(/Instagram dan Facebook: label AI; TikTok: konten buatan AI/);
  });
  it('subtitle: at most 2 lines at the aspect', () => {
    expect(ruleSubtitle(base()).result).toBe('pass');
    const long = 'sangat-panjang-sekali-tanpa-spasi-yang-memenuhi-baris '.repeat(2) + 'dan lagi';
    expect(ruleSubtitle(base({ frames: [frame({ subtitle: long })] }))).toMatchObject({ result: 'fail', code: 'subtitle' });
  });
  it('readable: a manual tick, unless the text is already too fast for its time', () => {
    expect(ruleReadable(base()).result).toBe('manual');
    expect(ruleReadable(base({ frames: [frame({ endSec: 0.5, subtitle: 'Kalimat ini jauh terlalu panjang untuk setengah detik.' })] }))).toMatchObject({ result: 'fail', code: 'fits' });
    expect(ruleReadable(base({ body: 'x'.repeat(400) }))).toMatchObject({ result: 'fail', code: 'fits' });
  });
  it('legal: the entity and the STPW number, from the registry', () => {
    expect(ruleLegal(base({ stpw: null }))).toMatchObject({ result: 'fail', code: 'legal' });
    expect(ruleLegal(base()).result).toBe('pass');
  });
  it('is no input at all for a video without valid frames (the old four checks stay)', () => {
    const item = { title: 't', body: 'b', visualBrief: null, scheduledOn: '2026-12-10', topic: 'LAYANAN_DEPOT' };
    const asset = { durationSec: 10, shotList: 's', onScreenText: '', frames: null as unknown };
    expect(videoRuleInput({ ...item, videoAsset: asset }, [], null)).toBeNull();
    expect(videoRuleInput({ ...item, videoAsset: null }, [], null)).toBeNull();
    expect(videoRuleInput({ ...item, videoAsset: { ...asset, frames: [frame()] } }, [], null)).not.toBeNull();
  });
});

describe('approving a video with frames', () => {
  const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const claimRow = { id: ID(7), text: 'Prospektus diserahkan paling lambat 14 hari sebelum perjanjian.', status: 'APPROVED', validFrom: '2026-01-01', validTo: null };
  const row = (): Record<string, unknown> => ({
    id: ID(5), scheduledOn: '2026-12-10', topic: 'PROSES_KEMITRAAN', title: 'Video', body: 'Halo.', visualBrief: `Grafik. ${NO_AI_PEOPLE}`, channel: 'TIKTOK', format: 'VIDEO', status: 'PENDING',
    createdBy: ID(1), submittedBy: ID(1), lastEditedBy: ID(1), submittedAt: new Date('2026-12-01T01:00:00Z'), claims: [{ claim: claimRow }],
    videoAsset: { durationSec: 10, aspect: 'VERTICAL', shotList: 'Adegan 1: grafik.', onScreenText: '', frames: [frame()] },
  });
  const run = async (stpw: string | null, frames: unknown = [frame()]) => {
    const r = row();
    (r.videoAsset as { frames: unknown }).frames = frames;
    const tx = {
      $queryRaw: vi.fn(async () => []),
      contentItem: { findUnique: vi.fn(async () => r), update: vi.fn(async ({ data }: { data: object }) => Object.assign(r, data)) },
      claim: { findFirst: vi.fn(async () => (stpw ? { text: stpw } : null)) },
      agentWorkLog: { create: vi.fn(async () => ({})) },
    };
    const db = { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never;
    const v = contentVersion({ ...r, extraText: `${(r.videoAsset as { shotList: string }).shotList}\n`, durationSec: 10 } as never, [claimRow] as never);
    return { result: await decideContent(db, { sub: ID(2), role: 'DIREKTUR' }, { read: true, manage: true, stop: true, role: 'DIREKTUR' }, ID(5), 'APPROVED', '', v), r };
  };
  it('is refused while a rule fails (no STPW number), and allowed once none does', async () => {
    expect((await run(null)).result).toEqual({ ok: false, error: 'VIDEO_RULES' });
    expect((await run('STPW terdaftar.')).result).toMatchObject({ ok: true, done: 'APPROVED' });
  });
  it('fails closed on frames that cannot be read, even with the STPW present', async () => {
    expect((await run('STPW terdaftar.', [{ n: 5 }])).result).toEqual({ ok: false, error: 'VIDEO_RULES' });
  });
});

describe('AI-18b: a clip on a frame', () => {
  const CLIP = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
  it('keeps a clip id written as the database writes it', () => {
    expect(parseFrames([frame({ clipId: CLIP })], 10)).toEqual([frame({ clipId: CLIP })]);
    expect(parseFrames([frame()], 10)?.[0]).not.toHaveProperty('clipId');
  });
  it.each([
    ['not a string', 7],
    ['not a uuid', 'klip-1'],
    ['upper case (paths are built from it)', CLIP.toUpperCase()],
    ['a path', `../${CLIP}`],
    ['empty', ''],
    ['null', null],
  ])('refuses a clip id that is %s', (_name, clipId) => expect(parseFrames([frame({ clipId: clipId as never })], 10)).toBeNull());
  it('drops every clip id from stored frames and leaves anything else as it is', () => {
    expect(withoutClips([frame({ clipId: CLIP }), frame({ n: 2 })])).toEqual([frame(), frame({ n: 2 })]);
    expect(withoutClips(null)).toBeNull();
    expect(withoutClips([1, null, 'x'])).toEqual([1, null, 'x']);
  });
  it('clipIdsOf names the valid clip ids of any stored shape, nothing else', () => {
    const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    expect(clipIdsOf([frame({ clipId: CLIP }), frame({ n: 2 }), { n: 3, clipId: OTHER }, { clipId: CLIP.toUpperCase() }, { clipId: 7 }, null, 'x', [CLIP]])).toEqual([CLIP, OTHER]);
    expect(clipIdsOf(null)).toEqual([]);
    expect(clipIdsOf({ clipId: CLIP })).toEqual([]);
  });
});

describe('AI-18b: keepClips carries a clip onto the same frame of a rebuilt storyboard', () => {
  const CLIP = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
  const old = [frame({ clipId: CLIP }), frame({ n: 2, name: 'Penutup', startSec: 5, endSec: 10, subtitle: 'Sampai jumpa.', clipId: CLIP })];
  const next = [frame(), frame({ n: 2, name: 'Penutup', startSec: 5, endSec: 10, subtitle: 'Sampai jumpa.' })];
  it('keeps each clip whose frame did not change', () => expect(keepClips(next, old)).toEqual(old));
  it.each([
    ['the name', { name: 'Isi' }],
    ['the start', { startSec: 0.5 }],
    ['the end', { endSec: 4 }],
    ['the aspect', { aspect: 'WIDE' as const }],
    ['the subtitle', { subtitle: 'Halo semua.' }],
  ])('drops the clip of a frame whose %s changed, and keeps the other', (_name, over) => {
    const out = keepClips([frame(over), next[1]!], old);
    expect(out[0]).not.toHaveProperty('clipId');
    expect(out[1]!.clipId).toBe(CLIP);
  });
  it('carries nothing from a frame without a clip, from no old frames, or onto a frame number the old storyboard lacked', () => {
    expect(keepClips(next, [frame(), old[1]!])[0]).not.toHaveProperty('clipId');
    expect(keepClips(next, null)).toEqual(next);
    expect(keepClips([...next, frame({ n: 3, startSec: 10, endSec: 15 })], old)[2]).not.toHaveProperty('clipId');
  });
});

describe('AI-18b: framesFromBody rebuilds the storyboard of an edited script', () => {
  const words = (fs: readonly Frame[]) => fs.map((f) => f.subtitle).join(' ');
  it('one sentence is the closing frame alone, without the on-screen part of the opening', () => {
    const fs = framesFromBody('Jadwalkan konsultasi di depothydromart.id.', 10, 'VERTICAL', { headline: 'Judul lama' })!;
    expect(fs.map((f) => [f.name, f.closing ?? false])).toEqual([['Penutup', true]]);
    expect(fs[0]!.motion).toEqual(MOTION_CLOSE);
    expect(fs[0]!).not.toHaveProperty('screen');
    expect(fs.at(-1)!.endSec).toBe(10);
  });
  it('two sentences are Pembuka and Penutup, and the opening keeps its old on-screen part', () => {
    const fs = framesFromBody('Tahukah Anda? Jadwalkan konsultasi.', 10, 'VERTICAL', { headline: 'Depot air minum isi ulang HYDROMART' })!;
    expect(fs.map((f) => f.name)).toEqual(['Pembuka', 'Penutup']);
    expect(fs[0]!.screen).toEqual({ headline: 'Depot air minum isi ulang HYDROMART' });
    expect(fs[0]!.motion).toEqual(MOTION_OPEN);
    expect(fs[1]!.closing).toBe(true);
  });
  it('more sentences put one Isi per middle sentence, with the template motion notes, and say every word in order', () => {
    const body = 'Tahukah Anda bagaimana depot bekerja? Air diperiksa setiap minggu. Galon dicuci sebelum diisi! Jadwalkan konsultasi.';
    const fs = framesFromBody(body, 20, 'VERTICAL')!;
    expect(fs.map((f) => f.name)).toEqual(['Pembuka', 'Isi', 'Isi', 'Penutup']);
    expect(fs.filter((f) => f.name === 'Isi').map((f) => f.motion)).toEqual([MOTION_BODY, MOTION_BODY]);
    expect(fs[0]!).not.toHaveProperty('screen');
    expect(words(fs)).toBe(body);
    expect(fs.every((f) => !('clipId' in f))).toBe(true);
    expect(parseFrames(fs, 20)).toEqual(fs);
  });
  it('closes a closing sentence longer than one subtitle on its last piece, so the closing frame ends the video', () => {
    const close = 'Mau pesan galon bersih tanpa repot keluar rumah, cukup buka aplikasi Hydromart di ponsel Anda, pilih jumlah galon, lalu tunggu kurir kami mengantarnya sampai depan pintu rumah.';
    for (const fs of [framesFromBody(`Air minum yang aman dimulai dari galon yang bersih. ${close}`, 30, 'VERTICAL')!, framesFromBody(close, 30, 'WIDE')!]) {
      const pieces = fs.filter((f) => f.name === 'Penutup');
      expect(pieces.length).toBeGreaterThan(1);
      expect(fs.at(-1)!.closing).toBe(true);
      expect(fs.at(-1)!.motion).toEqual(MOTION_CLOSE);
      expect(fs.filter((f) => f.closing)).toHaveLength(1);
      expect(pieces.slice(0, -1).every((f) => !('closing' in f) && f.motion.length === 0)).toBe(true);
      expect(parseFrames(fs, 30)).toEqual(fs);
    }
    // A short closing sentence is one piece, as the template's always is: the same frame as before.
    expect(framesFromBody('Tahukah Anda? Jadwalkan konsultasi.', 10, 'VERTICAL')!.at(-1)).toMatchObject({ name: 'Penutup', closing: true, motion: MOTION_CLOSE });
  });
  it('does not cut inside a number like 07.00 and ignores extra spaces and line breaks', () => {
    const fs = framesFromBody('  Depot buka pukul 07.00 setiap hari.\n\nJadwalkan konsultasi.  ', 10, 'VERTICAL')!;
    expect(fs.map((f) => f.name)).toEqual(['Pembuka', 'Penutup']);
    expect(fs[0]!.subtitle).toBe('Depot buka pukul 07.00 setiap hari.');
  });
  it('builds the timeline of the aspect it is given', () => {
    const fs = framesFromBody('Tahukah Anda? Jadwalkan konsultasi.', 12, 'WIDE')!;
    expect(fs.every((f) => f.aspect === 'WIDE')).toBe(true);
    expect(fs.at(-1)!.endSec).toBe(12);
  });
  it('is null for a script with more frames than tenths of its duration, and for no words', () => {
    const long = 'kata '.repeat(1000).trim();
    expect(framesFromBody(long, 5, 'VERTICAL')).toBeNull();
    expect(framesFromBody(long, 60, 'VERTICAL')).not.toBeNull();
    expect(framesFromBody('   ', 10, 'VERTICAL')).toBeNull();
  });
  it('never cuts a subtitle longer than parseFrames allows (two full lines of 4-letter words are 89 characters)', () => {
    const pieces = chunkSubtitle('kata '.repeat(36).trim());
    expect(pieces.every((p) => p.length <= SUBTITLE_MAX.VERTICAL)).toBe(true);
    expect(pieces.join(' ')).toBe('kata '.repeat(36).trim());
    expect(framesFromBody('kata '.repeat(400).trim(), 60, 'VERTICAL')).not.toBeNull();
  });
});
