// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { reviewVersion } from '@/lib/gbp/reply';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const LOC = '33333333-3333-4333-8333-333333333333';
const UPDATED = new Date('2026-12-09T01:00:00Z');

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'DIREKTUR', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
vi.mock('@/lib/agents/registry', () => ({ keyReady: vi.fn(async () => false) }));
const db = vi.hoisted(() => ({ gbpReview: { findMany: vi.fn() }, gbpState: { findUnique: vi.fn(async () => ({ paused: false })) } }));
vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/gbp/stats', () => ({
  locationStats: vi.fn(async () => [{ id: LOC, title: 'Depot Utama', avg30: 4.5, avg90: 4.2, stars: [1, 0, 0, 1, 3], unanswered: 2, oldestUnansweredAt: new Date('2026-12-08T01:00:00Z'), medianReplySeconds: 7200 }]),
}));
vi.mock('./actions', () => ({
  draftReplyAction: vi.fn(), editReplyAction: vi.fn(), submitReplyAction: vi.fn(), approveReplyAction: vi.fn(), rejectReplyAction: vi.fn(), retryReplyAction: vi.fn(),
}));

import ReputasiPage from './page';

const DIREKSI = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
const review = (reply: Record<string, unknown> | null, over: Record<string, unknown> = {}) => ({ id: 'r1', locationId: LOC, rating: 1, comment: 'Airnya terlambat', createdOn: new Date('2026-12-09T01:00:00Z'), googleUpdatedAt: UPDATED, repliedExternally: false, reply, ...over });
const pending = (by: string) => ({ id: 'p1', status: 'PENDING', author: 'AGENT_TEMPLATE', body: 'Mohon maaf atas pengalaman Anda.', submittedBy: by, lastEditedBy: null, reviewVersion: reviewVersion('Airnya terlambat', UPDATED), errorCode: null });

async function show() {
  document.body.innerHTML = renderToStaticMarkup(<>{await ReputasiPage({})}</>);
  return document.body.textContent ?? '';
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('GBP_ENABLED', 'true');
  vi.stubEnv('GBP_CLIENT_ID', 'a');
  vi.stubEnv('GBP_CLIENT_SECRET', 'b');
  vi.stubEnv('GBP_REFRESH_TOKEN', 'c');
  vi.stubEnv('GBP_ACCOUNT_ID', '1');
  access.mockResolvedValue(DIREKSI);
});

describe('/reputasi', () => {
  it('is a 404 while GBP_ENABLED is blank', async () => {
    vi.stubEnv('GBP_ENABLED', '');
    await expect(ReputasiPage({})).rejects.toThrow('NOT_FOUND');
  });

  it('shows the location numbers, the template note and the second person the Setujui button', async () => {
    db.gbpReview.findMany.mockResolvedValue([review(pending(OTHER))]);
    const text = await show();
    expect(text).toContain('Depot Utama');
    expect(text).toContain('4,5 (30 hari)');
    expect(text).toContain('3 / 1 / 0 / 0 / 1');
    expect(text).toContain('Belum dibalas: 2');
    expect(text).toContain('Median waktu balas: 2 jam');
    expect(text).toContain('Draf balasan memakai templat sampai HQ mengisi kunci LLM.');
    expect(text).toContain('Setujui');
    expect(text).toContain('Tolak');
  });

  it('shows the submitter no approval button, and says when the review changed', async () => {
    db.gbpReview.findMany.mockResolvedValue([review(pending(ME))]);
    expect(await show()).toContain('orang lain yang menyetujuinya');
    expect(document.body.textContent).not.toContain('Setujui');
    db.gbpReview.findMany.mockResolvedValue([review({ ...pending(OTHER), status: 'DRAFT' }, { comment: 'Sekarang lain' })]);
    expect(await show()).toContain('Ulasan berubah');
  });

  it('flags a reply posted for a review text the approver never saw, and offers "Buat draf" for a review with no reply', async () => {
    db.gbpReview.findMany.mockResolvedValue([review({ ...pending(OTHER), status: 'POSTED', reviewVersion: reviewVersion('Teks lama', UPDATED) }), review(null, { id: 'r2' })]);
    const text = await show();
    expect(text).toContain('Ulasan berubah setelah balasan terkirim: periksa');
    expect(text).toContain('Buat draf');
  });

  it('reads the reviews of each location on its own, 100 at most', async () => {
    db.gbpReview.findMany.mockClear();
    db.gbpReview.findMany.mockResolvedValue([]);
    await show();
    expect(db.gbpReview.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { locationId: LOC }, take: 100 }));
  });

  it('says when the reply on Google was changed outside the system', async () => {
    db.gbpReview.findMany.mockResolvedValue([review({ ...pending(OTHER), status: 'FAILED', errorCode: 'EDITED_ON_GOOGLE' })]);
    const text = await show();
    expect(text).toContain('Balasan di Google diubah di luar sistem: periksa sebelum mengganti');
    expect(text).toContain('Saya sudah membaca balasan di Google dan ingin menggantinya');
  });
});
