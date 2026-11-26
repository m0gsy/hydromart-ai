import { describe, expect, it } from 'vitest';
import { advise, type AdviceInput } from './advice';

const NOW = new Date('2026-12-15T03:00:00Z'); // 10.00 WIB
const base: AdviceInput = { stage: 'CONTACTED', label: null, createdAt: new Date('2026-12-14T03:00:00Z'), openFollowUps: [], followUpsEver: 1, handedOn: null };
const at = (over: Partial<AdviceInput>) => advise({ ...base, ...over }, NOW);

describe('Saran', () => {
  it('asks a Hot or Warm calon mitra with no open follow-up for one', () => {
    expect(at({ label: 'HOT' })).toEqual(['Jadwalkan tindak lanjut']);
    expect(at({ label: 'WARM' })).toEqual(['Jadwalkan tindak lanjut']);
    expect(at({ label: 'COLD' })).toEqual([]);
    expect(at({ label: null })).toEqual([]);
    expect(at({ label: 'HOT', openFollowUps: [new Date('2026-12-20T03:00:00Z')] })).toEqual([]);
  });

  it('names the day an open follow-up became overdue, the oldest first, in WIB', () => {
    const late = [new Date('2026-12-12T20:00:00Z'), new Date('2026-12-14T03:00:00Z')]; // 13 Dec 03.00 WIB and 14 Dec
    expect(at({ openFollowUps: late })).toEqual(['Tindak lanjut terlambat sejak Minggu, 13 Desember 2026']);
    expect(at({ openFollowUps: [new Date(NOW.getTime() + 1)] })).toEqual([]);
    expect(at({ openFollowUps: [new Date(NOW.getTime())] })).toEqual([]);
    expect(at({ openFollowUps: [new Date(NOW.getTime() - 1)] })).toHaveLength(1);
  });

  it('says "Belum dihubungi" for a NEW calon mitra with no follow-up at all for 2 days', () => {
    const fresh = { stage: 'NEW', followUpsEver: 0 } as const;
    expect(at({ ...fresh, createdAt: new Date(NOW.getTime() - 2 * 86_400_000) })).toEqual(['Belum dihubungi']);
    expect(at({ ...fresh, createdAt: new Date(NOW.getTime() - 2 * 86_400_000 + 1) })).toEqual([]);
    expect(at({ ...fresh, createdAt: new Date(NOW.getTime() - 9 * 86_400_000), followUpsEver: 1 })).toEqual([]);
    expect(at({ stage: 'CONTACTED', followUpsEver: 0, createdAt: new Date(NOW.getTime() - 9 * 86_400_000) })).toEqual([]);
  });

  it('says the 14 days are over from the 14th day after the handover, until NEGOTIATION', () => {
    const p = { stage: 'PRESENTATION' } as const;
    expect(at({ ...p, handedOn: '2026-12-01' })).toEqual(['Masa 14 hari sudah lewat, lanjutkan negosiasi']);
    expect(at({ ...p, handedOn: '2026-12-02' })).toEqual([]); // 13 days: 15 Dec is day 13
    expect(at({ ...p, handedOn: '2026-12-01', label: null })).toHaveLength(1);
    expect(at({ stage: 'NEGOTIATION', handedOn: '2026-12-01' })).toEqual([]);
    expect(at({ ...p, handedOn: null })).toEqual([]);
  });

  it('can say several things, and nothing for a closed calon mitra', () => {
    const all = at({ stage: 'PRESENTATION', label: 'HOT', handedOn: '2026-11-01' });
    expect(all).toEqual(['Jadwalkan tindak lanjut', 'Masa 14 hari sudah lewat, lanjutkan negosiasi']);
    for (const stage of ['WON', 'LOST', 'ONBOARDING'] as const) expect(at({ stage, label: 'HOT', handedOn: '2026-01-01' })).toEqual([]);
  });
});
