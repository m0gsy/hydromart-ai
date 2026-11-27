import { describe, expect, it, vi } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { CONTENT_DONE, CONTENT_ERROR } from './labels';
import { createContent, decideContent, markTayang, submitContent, updateContent, type ContentInput } from './service';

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
  status: 'DRAFT',
  createdBy: WRITER.sub,
  claims: [{ claim }],
  ...over,
});

type Row = Record<string, unknown>;
function fakeDb(rows: Row[]) {
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const logs: Row[] = [];
  const created: Row[] = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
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
    const { db } = fakeDb([item(), item({ id: ID(6), status: 'PENDING' })]);
    expect(await updateContent(db, marketing, ID(5), input())).toMatchObject({ ok: true, done: 'SAVED' });
    expect(await updateContent(db, marketing, ID(6), input())).toEqual({ ok: false, error: 'WRONG_STATE' });
  });
});

describe('submitting', () => {
  it('moves a clean draft to PENDING', async () => {
    const { db, byId } = fakeDb([item()]);
    expect(await submitContent(db, marketing, ID(5), NOW)).toMatchObject({ ok: true, done: 'SUBMITTED' });
    expect(byId.get(ID(5))).toMatchObject({ status: 'PENDING', submittedAt: NOW, decidedBy: null });
  });

  it('is refused with no claim, with an unapproved, withdrawn or expired claim, and with a stray number', async () => {
    const run = async (row: Row) => submitContent(fakeDb([row]).db, marketing, ID(5), NOW);
    expect(await run(item({ claims: [] }))).toEqual({ ok: false, error: 'NO_CLAIM' });
    expect(await run(item({}, claimRow({ status: 'DRAFT' })))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await run(item({}, claimRow({ status: 'WITHDRAWN' })))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await run(item({}, claimRow({ validTo: '2026-12-05' })))).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await run(item({ body: 'Buka pukul 09.00.' }))).toEqual({ ok: false, error: 'STRAY_NUMBER' });
    expect(await run(item({ body: 'Pasti untung bersama kami.' }))).toEqual({ ok: false, error: 'BAD_WORDING' });
  });

  it('refuses a post that is not a draft, and a role that may not write', async () => {
    expect(await submitContent(fakeDb([item({ status: 'APPROVED' })]).db, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await submitContent(fakeDb([item()]).db, finance, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });
});

describe('deciding', () => {
  const pending = (over: Record<string, unknown> = {}, claim = claimRow()) => item({ status: 'PENDING', ...over }, claim);

  it('is approved by a manager other than the writer of a person draft', async () => {
    const { db, byId, logs } = fakeDb([pending()]);
    expect(await decideContent(db, WRITER, direksi, ID(5), 'APPROVED', '', NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideContent(db, BOSS, marketing, ID(5), 'APPROVED', '', NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideContent(db, BOSS, direksi, ID(5), 'APPROVED', '', NOW)).toMatchObject({ ok: true, done: 'APPROVED' });
    expect(byId.get(ID(5))).toMatchObject({ status: 'APPROVED', decidedBy: BOSS.sub });
    expect(logs).toEqual([expect.objectContaining({ agentId: 'konten', kind: 'CONTENT_APPROVED' })]);
  });

  it('lets any manager decide an agent draft, which has no person author', async () => {
    const { db } = fakeDb([pending({ createdBy: null })]);
    expect(await decideContent(db, WRITER, direksi, ID(5), 'APPROVED', '', NOW)).toMatchObject({ ok: true, done: 'APPROVED' });
  });

  it('checks everything again on approval: a claim withdrawn after submission blocks it, a rejection still works', async () => {
    const { db } = fakeDb([pending({}, claimRow({ status: 'WITHDRAWN' }))]);
    expect(await decideContent(db, BOSS, direksi, ID(5), 'APPROVED', '', NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await decideContent(db, BOSS, direksi, ID(5), 'REJECTED', '', NOW)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await decideContent(db, BOSS, direksi, ID(5), 'REJECTED', 'Klaim ditarik', NOW)).toMatchObject({ ok: true, done: 'REJECTED' });
  });

  it('decides only what is pending', async () => {
    expect(await decideContent(fakeDb([item()]).db, BOSS, direksi, ID(5), 'APPROVED', '', NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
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
});

describe('the words of the screens', () => {
  it('keep to the house rules', () => {
    for (const text of [...Object.values(CONTENT_ERROR), ...Object.values(CONTENT_DONE)]) expect(scan('labels.txt', text)).toEqual([]);
  });
});
