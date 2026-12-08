import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { checksPass, contentChecks, narrationFits, withVideo, type CitedClaim } from '../content/rules';
import { createContent, markTayang, submitContent, type ContentInput } from '../content/service';
import { renderEnabled, retryOnCodeClash, videoEnabled, videoLinks, videoUrlOk } from './config';
import { HOOK, videoTemplateDraft } from './copy';
import { framesFromBody } from './frames';
import { createVideoDraft } from './service';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WRITER = { sub: ID(1), role: 'MARKETING' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const NOW = new Date('2026-12-02T03:00:00Z');
const claim = (over: Partial<CitedClaim> = {}): CitedClaim => ({ id: ID(7), text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null, ...over });
const asset = (over: Record<string, unknown> = {}) => ({ durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan 1: depot dari luar.\nAdegan 2: papan jam buka.', onScreenText: 'Hydromart', trackingCode: 'v-abc123', ...over });
const post = (over: Partial<ContentInput> = {}): ContentInput => ({
  scheduledOn: '2026-12-10',
  channel: 'TIKTOK',
  format: 'VIDEO',
  topic: 'LAYANAN_DEPOT',
  title: 'Video depot',
  body: 'Depot buka setiap hari pukul 07.00.',
  visualBrief: 'Rekam di depot.',
  claimIds: [ID(7)],
  video: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan 1: depot dari luar.', onScreenText: 'Hydromart' },
  ...over,
});

afterEach(() => vi.unstubAllEnvs());

describe('the switch and the links', () => {
  it.each([
    ['', false],
    ['false', false],
    ['0', false],
    ['true', true],
    ['1', true],
    [' TRUE ', true],
  ])('VIDEO_ENABLED=%j is %s', (value, on) => {
    expect(videoEnabled({ VIDEO_ENABLED: value })).toBe(on);
  });
  it('is off when the variable is absent', () => expect(videoEnabled({})).toBe(false));
  it.each([
    ['true', 'true', true],
    ['1', ' TRUE ', true],
    ['true', '', false],
    ['true', 'false', false],
    ['true', undefined, false],
    ['', 'true', false],
    [undefined, '1', false],
  ])('VIDEO_ENABLED=%j and VIDEO_RENDER_ENABLED=%j make videos in the app: %s', (video, render, on) => {
    expect(renderEnabled({ VIDEO_ENABLED: video, VIDEO_RENDER_ENABLED: render })).toBe(on);
  });

  it('accepts an https address on a known site only', () => {
    for (const ok of ['https://www.youtube.com/shorts/abc', 'https://youtu.be/abc', 'https://www.tiktok.com/@hm/video/1', 'https://instagram.com/reel/x', 'https://www.facebook.com/x']) expect(videoUrlOk(ok)).toBe(true);
    for (const bad of ['http://youtube.com/x', 'https://youtube.com.contoh.id/x', 'https://notyoutube.com/x', 'https://contoh.id/youtube.com', 'youtube.com/x', '']) expect(videoUrlOk(bad)).toBe(false);
  });

  it('builds the form link and the WhatsApp link with the code, and none when the setting is missing', () => {
    expect(videoLinks('v-abc123', { AI_WEB_URL: 'https://ai.contoh.id/', WA3_PUBLIC_E164: '+6281200000000' })).toEqual({
      form: 'https://ai.contoh.id/daftar-mitra?src=v-abc123',
      whatsapp: 'https://wa.me/6281200000000?text=Halo%2C+saya+tertarik+jadi+calon+mitra+Hydromart.+Kode%3A+v-abc123',
    });
    expect(videoLinks('v-abc123', {})).toEqual({ form: null, whatsapp: null });
  });
});

describe('the video checks of a post', () => {
  const base = { title: 'Video depot', body: 'Depot buka setiap hari pukul 07.00.', scheduledOn: '2026-12-10', topic: 'LAYANAN_DEPOT', visualBrief: '' };
  it('passes a script whose shot list digits are scene numbers or from the cited claim', () => {
    const c = contentChecks(withVideo(base, asset({ shotList: 'Adegan 1: papan pukul 07.00.\nAdegan 2: depot.' })), [claim()]);
    expect(c).toEqual({ claims: true, wording: true, numbers: true, fits: true });
    expect(checksPass(c)).toBe(true);
  });
  it('refuses a figure in the shot list or the on-screen text that no cited claim holds', () => {
    expect(contentChecks(withVideo(base, asset({ shotList: 'Adegan 1: tulis 99 depot.' })), [claim()]).numbers).toBe(false);
    expect(contentChecks(withVideo(base, asset({ onScreenText: 'Sejak 2020' })), [claim()]).numbers).toBe(false);
    expect(contentChecks(withVideo(base, asset({ shotList: 'Adegan 1: tulis pasti untung.' })), [claim()]).wording).toBe(false);
  });
  it('refuses a narration longer than 15 characters a second, and adds no check to an ordinary post', () => {
    expect(narrationFits('a'.repeat(150), 10)).toBe(true);
    expect(narrationFits('a'.repeat(151), 10)).toBe(false);
    const c = contentChecks(withVideo({ ...base, body: 'x'.repeat(80) }, asset({ durationSec: 5 })), [claim()]);
    expect(c.fits).toBe(false);
    expect(checksPass(c)).toBe(false);
    expect(contentChecks(base, [claim()])).toEqual({ claims: true, wording: true, numbers: true });
  });
});

describe('the template script', () => {
  const claims = [{ text: 'Depot buka setiap hari pukul 07.00.' }, { text: 'Air diperiksa setiap minggu.' }];
  it('is the hook, the claims verbatim, the call to action; and it passes its own checks', () => {
    const d = videoTemplateDraft(claims, 60, true);
    expect(d.body).toBe(`${HOOK} Depot buka setiap hari pukul 07.00. Air diperiksa setiap minggu. Ingin jadi calon mitra Hydromart? Isi formulir di halaman /daftar-mitra.`);
    expect(videoTemplateDraft(claims, 60, true)).toEqual(d);
    const c = contentChecks(withVideo({ title: d.title, body: d.body, scheduledOn: '2026-12-10', topic: 'LAYANAN_DEPOT', visualBrief: d.visualBrief }, d), claims.map((x, i) => claim({ id: ID(i), text: x.text })));
    expect(checksPass(c)).toBe(true);
  });
  it('drops claims from the end when the duration is short, keeping the hook and the call to action', () => {
    const d = videoTemplateDraft(claims, 10, false);
    expect(d.body.length).toBeLessThanOrEqual(10 * 15);
    expect(d.body.startsWith(HOOK)).toBe(true);
    expect(d.body.endsWith('Hubungi tim kemitraan Hydromart.')).toBe(true);
    expect(d.body).not.toContain('Air diperiksa');
  });
  it('keeps its file clean for the repository gate', () => {
    expect(scan('video/copy.ts', HOOK)).toEqual([]);
  });
});

type Row = Record<string, unknown>;
function fakeDb(row: Row | null, uncleared: { id: string }[] = []) {
  const updates: Row[] = [];
  const created: Row[] = [];
  const tx = {
    $queryRaw: vi.fn(async () => uncleared),
    contentItem: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        created.push(data);
        return { id: ID(9) };
      }),
      findUnique: vi.fn(async () => row),
      update: vi.fn(async ({ data }: { data: Row }) => {
        updates.push(data);
        return data;
      }),
    },
    claim: { findMany: vi.fn(async () => [claim()]) },
  };
  return { db: { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, created, updates, tx };
}
const item = (over: Row = {}) => ({
  id: ID(5),
  scheduledOn: '2026-12-10',
  topic: 'LAYANAN_DEPOT',
  title: 'Video depot',
  body: 'Depot buka setiap hari pukul 07.00.',
  visualBrief: '',
  channel: 'TIKTOK',
  format: 'VIDEO',
  status: 'DRAFT',
  createdBy: WRITER.sub,
  submittedAt: null,
  claims: [{ claim: claim() }],
  videoAsset: asset(),
  ...over,
});

describe('creating a video post', () => {
  it('is refused while VIDEO_ENABLED is blank, for the format and for the YouTube channel', async () => {
    const { db, created } = fakeDb(null);
    expect(await createContent(db, WRITER, marketing, post())).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createContent(db, WRITER, marketing, post({ format: 'POSTINGAN', channel: 'YOUTUBE' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(created).toEqual([]);
  });

  it('saves the draft with its asset when on, and refuses bad details', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const { db, created } = fakeDb(null);
    expect(await createContent(db, WRITER, finance, post())).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await createContent(db, WRITER, marketing, post({ video: undefined }))).toEqual({ ok: false, error: 'BAD_VIDEO' });
    const v = post().video!;
    for (const bad of [{ durationSec: 4 }, { durationSec: 601 }, { durationSec: 12.5 }, { aspect: 'PORTRAIT' }, { shotList: '' }, { shotList: 'Lihat https://contoh.id' }, { onScreenText: 'ikuti @hm' }, { onScreenText: 'telepon 08123456789' }]) {
      expect(await createContent(db, WRITER, marketing, post({ video: { ...v, ...bad } }))).toEqual({ ok: false, error: 'BAD_VIDEO' });
    }
    expect(await createContent(db, WRITER, marketing, post())).toMatchObject({ ok: true, done: 'CREATED' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ format: 'VIDEO', videoAsset: { create: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan 1: depot dari luar.', onScreenText: 'Hydromart' } } });
  });

  it('gives a video written by a person its storyboard from its words, and none when they do not fit (owner, 8 Dec)', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const { db, created } = fakeDb(null);
    const body = 'Air diisi di depan Anda. Galon dicuci dulu. Pesan lewat aplikasi.';
    expect(await createContent(db, WRITER, marketing, post({ body, video: { ...post().video!, aspect: 'WIDE' } }))).toMatchObject({ ok: true });
    const frames = (created[0]!.videoAsset as { create: { frames?: { name: string; aspect: string }[] } }).create.frames;
    expect(frames).toEqual(framesFromBody(body, 30, 'WIDE'));
    expect(frames!.map((f) => [f.name, f.aspect])).toEqual([['Pembuka', 'WIDE'], ['Isi', 'WIDE'], ['Penutup', 'WIDE']]);
    // More sentences than a storyboard holds: the asset is saved without frames, and "Buat video" says why.
    expect(await createContent(db, WRITER, marketing, post({ body: 'Ya. '.repeat(61).trim() }))).toMatchObject({ ok: true });
    expect((created[1]!.videoAsset as { create: object }).create).not.toHaveProperty('frames');
  });

  it('does not write an asset for an ordinary post', async () => {
    const { db, created } = fakeDb(null);
    expect(await createContent(db, WRITER, marketing, post({ format: 'POSTINGAN', channel: 'INSTAGRAM', video: undefined }))).toMatchObject({ ok: true });
    expect(created[0]).not.toHaveProperty('videoAsset');
  });
});

describe('submitting a video post', () => {
  it('needs its asset, a narration that fits, and figures from the claims', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const run = (row: Row) => submitContent(fakeDb(row).db, WRITER, marketing, ID(5), NOW);
    expect(await run(item({ videoAsset: null }))).toEqual({ ok: false, error: 'BAD_VIDEO' });
    expect(await run(item({ body: `Depot buka setiap hari pukul 07.00. ${'Air selalu bersih. '.repeat(4)}`, videoAsset: asset({ durationSec: 5 }) }))).toEqual({ ok: false, error: 'TOO_LONG' });
    expect(await run(item({ videoAsset: asset({ shotList: 'Adegan 1: tulis 99 depot.' }) }))).toEqual({ ok: false, error: 'STRAY_NUMBER' });
    expect(await run(item())).toMatchObject({ ok: true, done: 'SUBMITTED' });
  });
});

describe('marking a video uploaded', () => {
  beforeEach(() => vi.stubEnv('VIDEO_ENABLED', 'true'));
  const approved = () => item({ status: 'APPROVED' });
  it('needs a public address on a known site', async () => {
    expect(await markTayang(fakeDb(approved()).db, marketing, ID(5), '2026-12-10', '')).toEqual({ ok: false, error: 'BAD_URL' });
    expect(await markTayang(fakeDb(approved()).db, marketing, ID(5), '2026-12-10', 'https://contoh.id/v')).toEqual({ ok: false, error: 'BAD_URL' });
  });
  it('is refused while a legal-required claim is not cleared, and goes through when none is left', async () => {
    const url = 'https://www.tiktok.com/@hm/video/1';
    expect(await markTayang(fakeDb(approved(), [{ id: ID(7) }]).db, marketing, ID(5), '2026-12-10', url)).toEqual({ ok: false, error: 'NOT_CLEARED' });
    const ok = fakeDb(approved());
    expect(await markTayang(ok.db, marketing, ID(5), '2026-12-10', url)).toMatchObject({ ok: true, done: 'TAYANG' });
    expect(ok.updates[0]).toMatchObject({ status: 'TAYANG', tayangOn: '2026-12-10', tayangUrl: url });
  });
  it('keeps an ordinary post as it was: no address needed, no clearance asked', async () => {
    const plain = fakeDb(item({ status: 'APPROVED', format: 'POSTINGAN', videoAsset: null }), [{ id: ID(7) }]);
    expect(await markTayang(plain.db, marketing, ID(5), '2026-12-10', '')).toMatchObject({ ok: true });
    expect(plain.tx.$queryRaw).toHaveBeenCalledTimes(1); // only the row lock
  });
});

describe('the video draft button', () => {
  const input = { scheduledOn: '2026-12-10', channel: 'TIKTOK', topic: 'LAYANAN_DEPOT', durationSec: 30, claimIds: [ID(7)], formOpen: true };
  it('is off while VIDEO_ENABLED is blank, and for a role that may not write', async () => {
    expect(await createVideoDraft(fakeDb(null).db, WRITER, marketing, input)).toEqual({ ok: false, error: 'BAD_FIELDS' });
    vi.stubEnv('VIDEO_ENABLED', '1');
    expect(await createVideoDraft(fakeDb(null).db, WRITER, finance, input)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });
  it('saves a template draft with its asset, the presser counted as editor, and refuses what is not a valid claim', async () => {
    vi.stubEnv('VIDEO_ENABLED', '1');
    const ok = fakeDb(null);
    expect(await createVideoDraft(ok.db, WRITER, marketing, input)).toMatchObject({ ok: true, done: 'CREATED' });
    expect(ok.created[0]).toMatchObject({ format: 'VIDEO', author: 'AGENT_TEMPLATE', lastEditedBy: WRITER.sub, videoAsset: { create: { durationSec: 30, aspect: 'VERTICAL' } } });
    expect(String(ok.created[0]!.body)).toContain('Depot buka setiap hari pukul 07.00.');
    expect(await createVideoDraft(ok.db, WRITER, marketing, { ...input, claimIds: [] })).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVideoDraft(ok.db, WRITER, marketing, { ...input, claimIds: [ID(7), ID(8)] })).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await createVideoDraft(ok.db, WRITER, marketing, { ...input, scheduledOn: '2027-01-01' })).toMatchObject({ ok: true });
  });
});

describe('the switch holds every step of a video post', () => {
  it('refuses submit and mark-uploaded on a VIDEO or YouTube item while VIDEO_ENABLED is blank', async () => {
    expect(await submitContent(fakeDb(item()).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await submitContent(fakeDb(item({ format: 'POSTINGAN', channel: 'YOUTUBE' })).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await markTayang(fakeDb(item({ status: 'APPROVED' })).db, marketing, ID(5), '2026-12-10', 'https://www.tiktok.com/@hm/video/1')).toEqual({ ok: false, error: 'BAD_FIELDS' });
  });
});

describe('a tracking code clash', () => {
  const clash = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
  it('runs the write once more on a unique violation, and not on any other error', async () => {
    const run = vi.fn().mockRejectedValueOnce(clash()).mockResolvedValueOnce('ok');
    expect(await retryOnCodeClash(run)).toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
    const other = vi.fn().mockRejectedValue(new Error('down'));
    await expect(retryOnCodeClash(other)).rejects.toThrow('down');
    expect(other).toHaveBeenCalledTimes(1);
    const twice = vi.fn().mockRejectedValue(clash());
    await expect(retryOnCodeClash(twice)).rejects.toThrow();
    expect(twice).toHaveBeenCalledTimes(2);
  });
  it('creating a video post survives one clash', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const f = fakeDb(null);
    const create = vi.fn().mockRejectedValueOnce(clash()).mockResolvedValueOnce({ id: ID(9) });
    const db = { ...(f.db as object), contentItem: { create } } as never;
    expect(await createContent(db, WRITER, marketing, post())).toMatchObject({ ok: true, done: 'CREATED', id: ID(9) });
    expect(create).toHaveBeenCalledTimes(2);
  });
});
