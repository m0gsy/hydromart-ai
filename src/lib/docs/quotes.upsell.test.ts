import { beforeEach, describe, expect, it, vi } from 'vitest';

const P = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const Q = '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const tx = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
  quoteTemplate: { findFirst: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: typeof tx) => unknown) => work(tx) }));
vi.mock('@/lib/crm/service', () => ({ lockProspect: vi.fn(), history: vi.fn() }));
const upsell = vi.hoisted(() => ({ whyNotEligible: vi.fn() }));
vi.mock('@/lib/upsell/eligible', () => upsell);

import { lockProspect } from '@/lib/crm/service';

import { createQuoteDraft, sendQuote } from './quotes';

const ctx = { db: {} as never, legalEntityIds: [ENTITY], actor: '11111111-1111-4111-8111-111111111111', now: new Date('2026-12-02T03:00:00Z') };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('QUOTES_ENABLED', 'true');
  vi.stubEnv('UPSELL_ENABLED', 'true');
  vi.stubEnv('DOC_LINKS_MODE', 'on');
  vi.stubEnv('DOC_LINK_SECRET', 'k'.repeat(40));
  vi.mocked(lockProspect).mockResolvedValue({ id: P, legalEntityId: ENTITY, stage: 'ONBOARDING' } as never);
  upsell.whyNotEligible.mockResolvedValue(null);
});

describe('UPSELL drafts (AI-28)', () => {
  it('is made only through the partner list, and a QUOTE only through the prospect tab', async () => {
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'UPSELL' })).toEqual({ ok: false, error: 'BAD_KIND' });
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'QUOTE' }, true)).toEqual({ ok: false, error: 'BAD_KIND' });
    expect(tx.quoteTemplate.findFirst).not.toHaveBeenCalled();
  });
  it('is refused with UPSELL_ENABLED blank or the links not ready', async () => {
    vi.stubEnv('UPSELL_ENABLED', '');
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'UPSELL' }, true)).toEqual({ ok: false, error: 'OFF' });
    vi.stubEnv('UPSELL_ENABLED', 'true');
    vi.stubEnv('DOC_LINKS_MODE', '');
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'UPSELL' }, true)).toEqual({ ok: false, error: 'OFF' });
  });
  it('is refused for a partner who is not eligible, before any template is read', async () => {
    upsell.whyNotEligible.mockResolvedValue('HOLD');
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'UPSELL' }, true)).toEqual({ ok: false, error: 'NOT_ELIGIBLE' });
    expect(upsell.whyNotEligible).toHaveBeenCalledWith(tx, P, ctx.now);
    expect(tx.quoteTemplate.findFirst).not.toHaveBeenCalled();
  });
  it('says NO_TEMPLATE while no UPSELL template is approved: nothing to send', async () => {
    tx.quoteTemplate.findFirst.mockResolvedValue(null);
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'UPSELL' }, true)).toEqual({ ok: false, error: 'NO_TEMPLATE' });
    expect(tx.quoteTemplate.findFirst).toHaveBeenCalledWith({ where: { kind: 'UPSELL', status: 'APPROVED' } });
  });
  it('reuses the open UPSELL draft of the partner instead of making another (the prospect lock serialises two clicks)', async () => {
    tx.quote.findFirst.mockResolvedValue({ id: Q });
    expect(await createQuoteDraft(ctx, { prospectId: P, kind: 'UPSELL' }, true)).toEqual({ ok: true, done: 'DRAFTED', id: Q });
    expect(tx.quote.findFirst).toHaveBeenCalledWith({ where: { prospectId: P, kind: 'UPSELL', status: 'DRAFT' }, select: { id: true } });
    expect(tx.quote.create).not.toHaveBeenCalled();
    expect(tx.quoteTemplate.findFirst).not.toHaveBeenCalled();
  });
  it('asks the eligibility again at send, and refuses when a hold or a late bill came since the draft', async () => {
    tx.quote.findUnique.mockImplementation(async (a: { select?: object }) => (a.select ? { prospectId: P } : { id: Q, kind: 'UPSELL', status: 'DRAFT', note: null, template: { status: 'APPROVED', blocks: [] } }));
    upsell.whyNotEligible.mockResolvedValue('BILL_LATE');
    expect(await sendQuote(ctx, Q, 14)).toEqual({ ok: false, error: 'NOT_ELIGIBLE' });
    expect(tx.quote.update).not.toHaveBeenCalled();
  });
});
