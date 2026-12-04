import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ gate: 'READY' as string, access: { kind: 'ok', manage: true } as Record<string, unknown> }));
vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({ sub: 'akun-1', role: 'DIREKTUR', token: 'jwt' }) }));
vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => m.access }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/read/load', () => ({ readerFor: () => ({ reader: {} }), Run: class {} }));
vi.mock('@/lib/ringkasan/reads', () => ({ readHolds: vi.fn() }));
vi.mock('./kt-gate', () => ({ ktGateNow: async () => m.gate }));
vi.mock('./brief', async (orig) => ({
  ...(await orig<typeof import('./brief')>()),
  loadBrief: async () => ({ body: { v: 1, day: '2026-11-18', composedAt: '2026-11-18T00:00:00.000Z', decide: [], agents: [], off: [], cost: { day: '2026-11-17', yesterdayIdr: 310_000, monthAvgIdr: null }, crm: {} }, composedAt: new Date('2026-11-18T00:00:00Z'), stale: false, kinds: [], entities: [{ id: 'e1', name: 'PT Satu' }], manage: true, unreadable: false }),
}));
const run = vi.hoisted(() => vi.fn(async () => ({ ok: true as const, text: 'Biaya kemarin Rp310.000.', costMicroIdr: 1n })));
vi.mock('@/lib/assist/run', () => ({ runKepalaTim: run }));

import { askKepalaTimAction } from './kepala-tim-action';

const ask = (key: string) => {
  const form = new FormData();
  form.set('tanya', key);
  return askKepalaTimAction(null, form);
};

describe('asking the Kepala Tim is a POST that checks everything again', () => {
  beforeEach(() => {
    run.mockClear();
    m.gate = 'READY';
    m.access = { kind: 'ok', manage: true };
  });
  it('records the signed-in account, not its role, as the actor of the answer', async () => {
    expect(await ask('biaya')).toMatchObject({ chip: 'Dijawab Kepala Tim', text: 'Biaya kemarin Rp310.000.' });
    expect(run).toHaveBeenCalledWith({}, expect.objectContaining({ actor: { id: 'akun-1', role: 'DIREKTUR' }, entityIds: ['e1'], intent: 'biaya' }));
  });
  it('asks nothing when the gate is closed, access is gone, the question is not one of the chips, or the numbers cannot answer', async () => {
    m.gate = 'OFF';
    expect(await ask('biaya')).toMatchObject({ chip: 'Tidak dijawab' });
    m.gate = 'NO_CAP';
    expect(await ask('biaya')).toMatchObject({ chip: 'Tidak dijawab' });
    m.gate = 'READY';
    m.access = { kind: 'none' };
    expect(await ask('biaya')).toMatchObject({ chip: 'Tidak dijawab' });
    m.access = { kind: 'ok', manage: true };
    expect(await ask('apa saja')).toBeNull();
    expect(await ask('mitra')).toMatchObject({ chip: 'Data belum cukup' });
    expect(await ask('lead')).toMatchObject({ chip: 'Data belum cukup' }); // no lead figure in this body
    expect(run).not.toHaveBeenCalled();
  });
  it('answers with the app\'s own sentence when the model is not reached', async () => {
    run.mockResolvedValueOnce({ ok: false } as never);
    expect(await ask('biaya')).toMatchObject({ chip: 'Dijawab tanpa AI', text: 'Biaya tim agen kemarin Rp310.000.' });
  });
});
