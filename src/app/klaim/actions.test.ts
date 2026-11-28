import { describe, expect, it, vi } from 'vitest';

const act = vi.hoisted(() => vi.fn<(...a: unknown[]) => Promise<undefined>>(async () => undefined));
vi.mock('./act', async (orig) => ({ ...(await orig<typeof import('./act')>()), act }));
const recordLegalReview = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'REVIEWED', id: 'r' })));
vi.mock('@/lib/claims/service', () => ({ recordLegalReview }));
vi.mock('@/lib/db', () => ({ prisma: {} }));

import { recordReviewAction } from './actions';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('recordReviewAction', () => {
  it('builds one item per filled hasil-<id> select with its note, and skips the empty ones', async () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ peninjau: ' Sari ', lembaga: '', dokumen: 'Pendapat 1', hash: 'AB'.repeat(32), tinjauan: '2026-12-01', berlakuSampai: '', lingkup: 'Keuangan', [`hasil-${A}`]: 'CLEARED', [`catatan-${A}`]: 'ok', [`hasil-${B}`]: '' })) f.set(k, v);
    await recordReviewAction(f);
    const run = act.mock.calls[0]![3] as (who: unknown, access: unknown) => Promise<unknown>;
    await run({ sub: 'u', role: 'DIREKTUR' }, { manage: true });
    expect(recordLegalReview).toHaveBeenCalledWith({}, { sub: 'u', role: 'DIREKTUR' }, { manage: true }, {
      reviewerName: 'Sari', reviewerOrg: '', docRef: 'Pendapat 1', docSha256: 'ab'.repeat(32), reviewedOn: '2026-12-01', validUntil: null, scopeNote: 'Keuangan',
      items: [{ claimId: A, outcome: 'CLEARED', note: 'ok' }],
    });
  });
});
