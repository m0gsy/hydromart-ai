import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { framesFromBody } from '@/lib/video/frames';
import { CONTENT_DONE, CONTENT_ERROR } from './labels';
import { contentVersion, ctaLine } from './rules';
import { approveByChecks, createContent, decideContent, markTayang, submitContent, takeBackContent, updateContent, type ContentInput } from './service';

const ver = (row: Row) => contentVersion(row as never, (row.claims as { claim: never }[]).map((c) => c.claim));
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WRITER = { sub: ID(1), role: 'MARKETING' };
const BOSS = { sub: ID(2), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const NOW = new Date('2026-12-02T03:00:00Z');

const input = (over: Partial<ContentInput> = {}): ContentInput => ({
  scheduledOn: '2026-12-10',
  channel: 'INSTAGRAM',
  format: 'POSTINGAN',
  topic: 'LAYANAN_DEPOT',
  title: 'Jam buka',
  body: 'Buka pukul 07.00.',
  visualBrief: 'Foto depot.',
  claimIds: [ID(7)],
  ...over,
});
const claimRow = (over: Record<string, unknown> = {}) => ({ id: ID(7), text: 'Depot buka pukul 07.00 setiap hari.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null, ...over });
const item = (over: Record<string, unknown> = {}, claim = claimRow()) => ({
  id: ID(5),
  scheduledOn: '2026-12-10',
  topic: 'LAYANAN_DEPOT',
  title: 'Jam buka',
  body: 'Buka pukul 07.00.',
  visualBrief: '',
  channel: 'INSTAGRAM',
  status: 'DRAFT',
  createdBy: WRITER.sub,
  submittedBy: WRITER.sub,
  lastEditedBy: WRITER.sub,
  submittedAt: null,
  claims: [{ claim }],
  ...over,
});

type Row = Record<string, unknown>;
/** AI-20b: the locations that are active and verified, and the publications approval queued. */
const gbp = { usable: [] as string[], queued: [] as Row[] };
function fakeDb(rows: Row[]) {
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const logs: Row[] = [];
  const created: Row[] = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
    videoRender: { count: vi.fn(async () => 0) },
    contentItem: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        created.push(data);
        return { id: ID(9), ...data };
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => byId.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(byId.get(where.id)!, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const row = byId.get(where.id as string);
        if (!row || row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    contentClaim: { deleteMany: vi.fn(async () => ({ count: 0 })), createMany: vi.fn(async () => ({ count: 1 })) },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
    gbpLocation: { count: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((l) => gbp.usable.includes(l)).length) },
    gbpPublication: { createMany: vi.fn(async ({ data }: { data: Row[] }) => gbp.queued.push(...data)) },
  };
  return { db: { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, byId, logs, created };
}

describe('creating and editing a post', () => {
  it('saves a person draft with the no-AI-people line on its brief, for writers only', async () => {
    const { db, created } = fakeDb([]);
    expect(await createContent(db, WRITER, finance, input())).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await createContent(db, WRITER, marketing, input({ scheduledOn: '2026-13-01' }))).toEqual({ ok: false, error: 'BAD_DAY' });
    expect(await createContent(db, WRITER, marketing, input({ channel: 'RADIO' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createContent(db, WRITER, marketing, input({ title: '' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createContent(db, WRITER, marketing, input({ claimIds: ['x'] }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createContent(db, WRITER, marketing, input())).toMatchObject({ ok: true, done: 'CREATED' });
    expect(created[0]).toMatchObject({ author: 'PERSON', createdBy: WRITER.sub });
    expect(String(created[0]!.visualBrief)).toMatch(/tanpa orang, depot, atau testimoni buatan AI\.$/);
  });

  it('edits only a draft or a rejected post', async () => {
    const { db, byId } = fakeDb([item(), item({ id: ID(6), status: 'PENDING' })]);
    expect(await updateContent(db, BOSS, marketing, ID(5), input())).toMatchObject({ ok: true, done: 'SAVED' });
    expect(byId.get(ID(5))).toMatchObject({ lastEditedBy: BOSS.sub });
    expect(await updateContent(db, WRITER, marketing, ID(6), input())).toEqual({ ok: false, error: 'WRONG_STATE' });
  });
});

describe('submitting', () => {
  it('moves a clean draft to PENDING', async () => {
    const { db, byId } = fakeDb([item()]);
    expect(await submitContent(db, BOSS, marketing, ID(5), NOW)).toMatchObject({ ok: true, done: 'SUBMITTED' });
    expect(byId.get(ID(5))).toMatchObject({ status: 'PENDING', submittedAt: NOW, submittedBy: BOSS.sub, decidedBy: null });
  });

  it('is refused with no claim, with an unapproved, withdrawn or expired claim, and with a stray number', async () => {
    const run = async (row: Row) => submitContent(fakeDb([row]).db, WRITER, marketing, ID(5), NOW);
    expect(await run(item({ claims: [] }))).toEqual({ ok: false, error: 'NO_CLAIM' });
    expect(await run(item({}, claimRow({ status: 'DRAFT' })))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await run(item({}, claimRow({ status: 'WITHDRAWN' })))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await run(item({}, claimRow({ validTo: '2026-12-05' })))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await run(item({ body: 'Buka pukul 09.00.' }))).toEqual({ ok: false, error: 'STRAY_NUMBER' });
    expect(await run(item({ body: 'Pasti untung bersama kami.' }))).toEqual({ ok: false, error: 'BAD_WORDING' });
  });

  it('refuses a post that is not a draft, and a role that may not write', async () => {
    expect(await submitContent(fakeDb([item({ status: 'APPROVED' })]).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await submitContent(fakeDb([item()]).db, WRITER, finance, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });

  describe('AI-18d: a video needs its made video while VIDEO_RENDER_ENABLED is on', () => {
    const BODY = 'Buka pukul 07.00.';
    const vertical = framesFromBody(BODY, 30, 'VERTICAL')!;
    const video = (frames: unknown = vertical) => item({ format: 'VIDEO', channel: 'TIKTOK', videoAsset: { durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan 1: depot.', onScreenText: '', frames } });
    /** The aspects whose newest made video is of the frames as they are now (rendersCurrent's query). */
    const submitWith = async (row: Row, current: string[], active = 0) => {
      const fake = fakeDb([row]);
      const raw = (fake.db as unknown as { $queryRaw: ReturnType<typeof vi.fn> }).$queryRaw;
      raw.mockImplementation(async (sql: TemplateStringsArray) => (sql.join('?').includes('video_renders') ? current.map((aspect) => ({ aspect })) : []));
      const count = (fake.db as unknown as { videoRender: { count: ReturnType<typeof vi.fn> } }).videoRender.count;
      count.mockResolvedValue(active);
      const result = await submitContent(fake.db, WRITER, marketing, ID(5), NOW);
      return { result, asked: raw.mock.calls.some(([sql]) => (sql as TemplateStringsArray).join('?').includes('video_renders')), counted: count.mock.calls };
    };
    beforeEach(() => {
      vi.stubEnv('VIDEO_ENABLED', 'true');
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    });
    afterEach(() => vi.unstubAllEnvs());

    it('is refused until every aspect timeline has its newest made video of the current frames', async () => {
      expect(await submitWith(video(), [])).toMatchObject({ result: { ok: false, error: 'NO_RENDER' }, asked: true });
      expect((await submitWith(video(), ['VERTICAL'])).result).toMatchObject({ ok: true, done: 'SUBMITTED' });
      // A 16:9 cut follows the 9:16 frames, numbered on (parseFrames numbers the whole list).
      const both = [...vertical, ...framesFromBody(BODY, 30, 'WIDE')!.map((f, i) => ({ ...f, n: vertical.length + i + 1 }))];
      expect((await submitWith(video(both), ['VERTICAL'])).result).toEqual({ ok: false, error: 'NO_RENDER' });
      expect((await submitWith(video(both), ['VERTICAL', 'WIDE'])).result).toMatchObject({ ok: true, done: 'SUBMITTED' });
      expect(CONTENT_ERROR.NO_RENDER).toBe('Buat video dulu dari naskah dan klip terbaru.');
    });

    it('is refused while a video of the post still waits or is being made, before the made videos are read (owner, 7 Dec)', async () => {
      const waiting = await submitWith(video(), ['VERTICAL'], 1);
      expect(waiting).toMatchObject({ result: { ok: false, error: 'RENDER_PENDING' }, asked: false });
      expect(waiting.counted).toEqual([[{ where: { contentId: ID(5), status: { in: ['QUEUED', 'RUNNING'] } } }]]);
      expect((await submitWith(video(), ['VERTICAL'], 0)).result).toMatchObject({ ok: true, done: 'SUBMITTED' });
      expect(CONTENT_ERROR.RENDER_PENDING).toBe('Tunggu video selesai dibuat.');
    });

    it('keeps the old flow with VIDEO_RENDER_ENABLED blank, and for frames that cannot be read (no video can be made of them)', async () => {
      vi.stubEnv('VIDEO_RENDER_ENABLED', '');
      expect(await submitWith(video(), [], 1)).toMatchObject({ result: { ok: true, done: 'SUBMITTED' }, asked: false, counted: [] });
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      expect(await submitWith(video(null), [])).toMatchObject({ result: { ok: true, done: 'SUBMITTED' }, asked: false });
      expect(await submitWith(video([{ n: 1 }]), [])).toMatchObject({ result: { ok: true, done: 'SUBMITTED' }, asked: false });
    });
  });
});

describe('approving by the checks', () => {
  const draft = (over: Record<string, unknown> = {}, claim = claimRow()) =>
    item({ author: 'AGENT_TEMPLATE', format: 'POSTINGAN', createdBy: null, submittedBy: null, lastEditedBy: null, decidedBy: null, decidedAt: null, ...over }, claim);
  /** A fake that honours the filter the function passes: plain value, in, gte, not. */
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([k, w]) => {
      if (w === null || typeof w !== 'object') return row[k] === w;
      const f = w as { in?: unknown[]; gte?: string; not?: unknown };
      return f.in ? f.in.includes(row[k]) : f.gte !== undefined ? String(row[k]) >= f.gte : row[k] !== f.not;
    });
  const dbFor = (rows: Row[]) => {
    const f = fakeDb(rows);
    const contentItem = (f.db as unknown as { contentItem: Record<string, unknown> }).contentItem;
    contentItem.findMany = vi.fn(async ({ where }: { where: Row }) => rows.filter((r) => matches(r, where)));
    contentItem.findFirst = vi.fn(async ({ where }: { where: Row }) => rows.find((r) => matches(r, where)) ?? null);
    return f;
  };

  it('approves a passing agent draft with no decider and one log line, and a second run changes nothing', async () => {
    const { db, byId, logs } = dbFor([draft()]);
    expect(await approveByChecks(db, NOW)).toBe(1);
    expect(byId.get(ID(5))).toMatchObject({ status: 'APPROVED', decidedBy: null, decidedAt: NOW });
    expect(logs).toEqual([expect.objectContaining({ agentId: 'konten', kind: 'CONTENT_AUTO_APPROVED', summary: `content=${ID(5)}`, outcome: 'DONE' })]);
    expect(await approveByChecks(db, NOW)).toBe(0);
    expect(logs).toHaveLength(1);
  });

  it.each([
    ['a number not in its claims', draft({ body: 'Buka pukul 09.00.' })],
    ['a claim not valid on the day', draft({}, claimRow({ validTo: '2026-12-09' }))],
    ['a withdrawn claim', draft({}, claimRow({ status: 'WITHDRAWN' }))],
    ['a draft a person edited', draft({ lastEditedBy: WRITER.sub })],
    ['a person\'s own draft', draft({ author: 'PERSON', createdBy: WRITER.sub })],
    ['a past day', draft({ scheduledOn: '2026-12-01' })],
    ['a video', draft({ format: 'VIDEO' })],
    ['a Google Business post', draft({ channel: 'GOOGLE_BUSINESS' })],
  ])('leaves %s alone', async (_n, row) => {
    const { db, byId, logs } = dbFor([row]);
    expect(await approveByChecks(db, NOW)).toBe(0);
    expect(byId.get(ID(5))).toMatchObject({ status: 'DRAFT', decidedAt: null });
    expect(logs).toEqual([]);
  });

  it('lets a person who may decide take the approval back, and then leaves the post to people', async () => {
    const { db, byId, logs } = dbFor([draft()]);
    await approveByChecks(db, NOW);
    expect(await takeBackContent(db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: true, done: 'TAKEN_BACK', id: ID(5) });
    expect(byId.get(ID(5))).toMatchObject({ status: 'DRAFT', decidedAt: null, decidedBy: null, lastEditedBy: BOSS.sub });
    expect(logs.at(-1)).toMatchObject({ agentId: 'konten', kind: 'CONTENT_TAKEN_BACK', summary: `content=${ID(5)}`, outcome: 'DONE' });
    expect(await approveByChecks(db, NOW)).toBe(0);
  });

  it.each([
    ['a post a person approved', draft({ status: 'APPROVED', decidedBy: BOSS.sub, decidedAt: NOW })],
    ['a posted post', draft({ status: 'TAYANG', decidedAt: NOW })],
    ['a draft', draft()],
    ['a pending post', draft({ status: 'PENDING' })],
  ])('takes nothing back from %s', async (_n, row) => {
    const { db, logs } = dbFor([row]);
    const before = row.status;
    expect(await takeBackContent(db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(row.status).toBe(before);
    expect(logs).toEqual([]);
  });

  it('takes nothing back for someone who may not decide', async () => {
    const row = draft({ status: 'APPROVED', decidedAt: NOW });
    const { db } = dbFor([row]);
    expect(await takeBackContent(db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(row.status).toBe('APPROVED');
  });

  it('counts the day in WIB: a draft dated yesterday there is past', async () => {
    const { db } = dbFor([draft({ scheduledOn: '2026-12-10' })]);
    expect(await approveByChecks(db, new Date('2026-12-10T17:30:00Z'))).toBe(0);
  });
});

describe('deciding', () => {
  const pending = (over: Record<string, unknown> = {}, claim = claimRow()) => item({ status: 'PENDING', submittedAt: new Date('2026-12-01T01:00:00Z'), ...over }, claim);
  const approve = (row: Row, who = BOSS, access = direksi, version = ver(row)) => decideContent(fakeDb([row]).db, who, access, ID(5), 'APPROVED', '', version, NOW);

  it('is approved by a manager other than who wrote, submitted or last edited it', async () => {
    const { db, byId, logs } = fakeDb([pending()]);
    const v = ver(byId.get(ID(5))!);
    expect(await decideContent(db, WRITER, direksi, ID(5), 'APPROVED', '', v, NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideContent(db, BOSS, marketing, ID(5), 'APPROVED', '', v, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideContent(db, BOSS, direksi, ID(5), 'APPROVED', '', v, NOW)).toMatchObject({ ok: true, done: 'APPROVED' });
    expect(byId.get(ID(5))).toMatchObject({ status: 'APPROVED', decidedBy: BOSS.sub });
    expect(logs).toEqual([expect.objectContaining({ agentId: 'konten', kind: 'CONTENT_APPROVED' })]);
  });

  it('refuses the submitter and the last editor, an agent draft included', async () => {
    const agent = { createdBy: null, author: 'AGENT_TEMPLATE' };
    expect(await approve(pending({ ...agent, submittedBy: BOSS.sub, lastEditedBy: WRITER.sub }))).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await approve(pending({ ...agent, submittedBy: WRITER.sub, lastEditedBy: BOSS.sub }))).toEqual({ ok: false, error: 'SAME_PERSON' });
  });

  it('lets any other manager decide an agent draft', async () => {
    expect(await approve(pending({ createdBy: null, submittedBy: ID(3), lastEditedBy: ID(3) }), WRITER)).toMatchObject({ ok: true, done: 'APPROVED' });
  });

  it('refuses an approval of a post that changed after the approver opened it, or of a claim it cites that did', async () => {
    const row = pending();
    const seen = ver(row);
    (row as { body: string }).body = 'Buka pukul 07.00 saja.';
    expect(await approve(row, BOSS, direksi, seen)).toEqual({ ok: false, error: 'STALE' });
    const other = pending();
    const before = ver(other);
    (other.claims as { claim: { status: string } }[])[0]!.claim.status = 'WITHDRAWN';
    expect(await approve(other, BOSS, direksi, before)).toEqual({ ok: false, error: 'STALE' });
    expect(await approve(pending(), BOSS, direksi, '')).toEqual({ ok: false, error: 'STALE' });
  });

  it('checks everything again on approval: a withdrawn claim blocks it, a rejection still works', async () => {
    const row = pending({}, claimRow({ status: 'WITHDRAWN' }));
    const { db } = fakeDb([row]);
    expect(await decideContent(db, BOSS, direksi, ID(5), 'APPROVED', '', ver(row), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await decideContent(db, BOSS, direksi, ID(5), 'REJECTED', '', '', NOW)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await decideContent(db, BOSS, direksi, ID(5), 'REJECTED', 'Klaim ditarik', '', NOW)).toMatchObject({ ok: true, done: 'REJECTED' });
  });

  it('decides only what is pending', async () => {
    expect(await approve(item())).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('counts the visual brief as words: a banned phrase or a stray number in it blocks the approval', async () => {
    expect(await approve(pending({ visualBrief: 'Foto, pasti untung 99 persen.' }))).toEqual({ ok: false, error: 'BAD_WORDING' });
    expect(await approve(pending({ visualBrief: 'Foto 99 galon. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.' }))).toEqual({ ok: false, error: 'STRAY_NUMBER' });
    expect(await approve(pending({ visualBrief: 'Foto depot. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.' }))).toMatchObject({ ok: true });
  });
});

describe('marking a post tayang', () => {
  it('only from APPROVED, with a real day and an https link', async () => {
    const { db, byId } = fakeDb([item({ status: 'APPROVED' }), item({ id: ID(6), status: 'PENDING' })]);
    expect(await markTayang(db, marketing, ID(6), '2026-12-10', '')).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await markTayang(db, marketing, ID(5), '2026-12-32', '')).toEqual({ ok: false, error: 'BAD_DAY' });
    expect(await markTayang(db, marketing, ID(5), '2026-12-10', 'http://x.id/p')).toEqual({ ok: false, error: 'BAD_URL' });
    expect(await markTayang(db, finance, ID(5), '2026-12-10', '')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await markTayang(db, marketing, ID(5), '2026-12-10', 'https://instagram.com/p/x')).toMatchObject({ ok: true, done: 'TAYANG' });
    expect(byId.get(ID(5))).toMatchObject({ status: 'TAYANG', tayangOn: '2026-12-10', tayangUrl: 'https://instagram.com/p/x' });
  });

  it('a VIDEO legal check exempts only the company-fact shape (a company key AND LAINNYA); NOT_CLEARED when the query finds a claim', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const video = item({ status: 'APPROVED', channel: 'TIKTOK', format: 'VIDEO' });
    const base = fakeDb([video]).db as unknown as { $transaction: (fn: (t: unknown) => unknown) => unknown };
    const sql: string[] = [];
    const $queryRaw = vi.fn(async (s: TemplateStringsArray) => {
      sql.push(s.join('?'));
      return s.join('?').includes('claim_legal_state') ? [{ id: ID(7) }] : [];
    });
    const db = { ...base, $queryRaw, $transaction: (fn: (t: unknown) => unknown) => base.$transaction((t) => fn({ ...(t as object), $queryRaw })) } as never;
    expect(await markTayang(db, marketing, ID(5), '2026-12-10', 'https://www.tiktok.com/@h/video/1')).toEqual({ ok: false, error: 'NOT_CLEARED' });
    const legal = sql.find((q) => q.includes('claim_legal_state')) ?? '';
    expect(legal).toContain("NOT (c.figure_key IN ('perusahaan.stpw', 'perusahaan.alamat') AND c.category = 'LAINNYA')");
    vi.unstubAllEnvs();
  });

  it('rechecks every cited claim on the day it went live: withdrawn, expired or not yet valid blocks it', async () => {
    const at = (claim: Row) => markTayang(fakeDb([item({ status: 'APPROVED' }, claim as never)]).db, marketing, ID(5), '2026-12-10', '');
    expect(await at(claimRow({ status: 'WITHDRAWN' }))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await at(claimRow({ validTo: '2026-12-09' }))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await at(claimRow({ validFrom: '2026-12-11' }))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await at(claimRow())).toMatchObject({ ok: true });
  });
});

describe('a Google Business post (AI-20b)', () => {
  const BODY = `Depot buka pukul 07.00 setiap hari. ${ctaLine(true)}`;
  const google = (over: Record<string, unknown> = {}) => item({ status: 'PENDING', channel: 'GOOGLE_BUSINESS', body: BODY, submittedAt: new Date('2026-12-01T01:00:00Z'), ...over });
  const approve = (row: Row, places: string[]) => decideContent(fakeDb([row]).db, BOSS, direksi, ID(5), 'APPROVED', '', ver(row), NOW, places);
  beforeEach(() => {
    vi.stubEnv('GBP_ENABLED', 'true');
    gbp.usable = [ID(8), ID(9)];
    gbp.queued = [];
  });
  afterEach(() => vi.unstubAllEnvs());

  it('queues one publication per ticked active, verified location on approval', async () => {
    expect(await approve(google(), [ID(8), ID(9), ID(8)])).toMatchObject({ ok: true, done: 'APPROVED' });
    expect(gbp.queued).toEqual([{ contentItemId: ID(5), locationId: ID(8) }, { contentItemId: ID(5), locationId: ID(9) }]);
  });

  it('needs at least one location and refuses an inactive, unverified or unknown one, queuing nothing', async () => {
    expect(await approve(google(), [])).toEqual({ ok: false, error: 'NO_LOCATION' });
    expect(await approve(google(), [ID(8), ID(3)])).toEqual({ ok: false, error: 'NO_LOCATION' });
    expect(gbp.queued).toEqual([]);
  });

  it('refuses text that breaks the Google rules at approval and at submit', async () => {
    expect(await approve(google({ body: 'Depot buka pukul 07.00 setiap hari.' }), [ID(8)])).toEqual({ ok: false, error: 'GBP_RULES' });
    expect(await submitContent(fakeDb([google({ status: 'DRAFT', body: 'Depot buka pukul 07.00 setiap hari.' })]).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'GBP_RULES' });
    expect(await submitContent(fakeDb([google({ status: 'DRAFT' })]).db, WRITER, marketing, ID(5), NOW)).toMatchObject({ ok: true, done: 'SUBMITTED' });
  });

  it('still runs the unchanged content checks: a stray number blocks it', async () => {
    expect(await approve(google({ body: `Depot buka pukul 09.00. ${ctaLine(true)}` }), [ID(8)])).toEqual({ ok: false, error: 'STRAY_NUMBER' });
  });

  it('does not queue anything for another channel, and the channel is refused while GBP_ENABLED is blank', async () => {
    const row = item({ status: 'PENDING', submittedAt: new Date('2026-12-01T01:00:00Z') });
    expect(await approve(row, [ID(8)])).toMatchObject({ ok: true });
    expect(gbp.queued).toEqual([]);
    vi.stubEnv('GBP_ENABLED', '');
    expect(await createContent(fakeDb([]).db, WRITER, marketing, input({ channel: 'GOOGLE_BUSINESS' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createContent(fakeDb([]).db, WRITER, marketing, input({ channel: 'INSTAGRAM' }))).toMatchObject({ ok: true });
  });

  it('goes live by the job only: no hand-marked "sudah tayang"', async () => {
    expect(await markTayang(fakeDb([google({ status: 'APPROVED' })]).db, marketing, ID(5), '2026-12-10', '')).toEqual({ ok: false, error: 'WRONG_STATE' });
  });
});

describe('the words of the screens', () => {
  it('keep to the house rules', () => {
    for (const text of [...Object.values(CONTENT_ERROR), ...Object.values(CONTENT_DONE)]) expect(scan('labels.txt', text)).toEqual([]);
  });
});
