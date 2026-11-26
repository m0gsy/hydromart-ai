import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import type { WeeklyNumbers } from '@/lib/crm/weekly';
import { scan } from '../../scripts/repo-rules.mjs';

vi.mock('@/lib/llm/call', () => ({ askLlm: vi.fn() }));
import { askLlm } from '@/lib/llm/call';
import { narrate, slotsOf, templateNarrative } from './sales-weekly';

const numbers = (over: Partial<WeeklyNumbers> = {}): WeeklyNumbers => ({
  weekStart: '2026-11-23',
  weekEnd: '2026-11-29',
  newLeads: 12,
  newBySource: { FORM_WARALABA: 12 },
  moves: { consultation: 4, presentation: 2, won: 1, lost: 3 },
  open: { NEW: 5 },
  followUps: { overdue: 6, openWithout: 2 },
  labels: { HOT: 1 },
  byPic: [{ pic: '00000000-0000-4000-8000-000000000001', count: 9 }],
  cost: { totalIdr: 600_000, perLeadIdr: 50_000 },
  trend: [
    { weekStart: '2026-11-02', leads: 3, costIdr: null },
    { weekStart: '2026-11-09', leads: 5, costIdr: null },
    { weekStart: '2026-11-16', leads: 8, costIdr: null },
    { weekStart: '2026-11-23', leads: 12, costIdr: 600_000 },
  ],
  quality: { withSource: 100, withPic: 100, withFollowUp: 50, complete: 40 },
  ...over,
});

describe('the weekly Sales report sentence', () => {
  it('has a slot for every number it cites, with the previous week taken from the trend', () => {
    const s = slotsOf(numbers());
    expect(s.calon_mitra_baru?.value).toBe(12);
    expect(s.calon_mitra_baru_sebelumnya?.value).toBe(8);
    expect(s.biaya_per_calon_mitra).toMatchObject({ value: 50_000, kind: 'rupiah' });
  });

  it('has no cost slot when no cost was entered, and the template says so instead of 0', () => {
    const n = numbers({ cost: { totalIdr: null, perLeadIdr: null } });
    expect(slotsOf(n).biaya_per_calon_mitra).toBeUndefined();
    expect(templateNarrative(n)).toContain('belum bisa dihitung');
    expect(templateNarrative(n)).not.toContain('Rp0');
  });

  it('fills the template with the numbers of the week and obeys the house rules', () => {
    const text = templateNarrative(numbers());
    expect(text).toContain('12 calon mitra baru (pekan sebelumnya 8)');
    expect(text).toContain('Biaya per calon mitra Rp50.000.');
    expect(scan('narrative.txt', text)).toEqual([]);
  });
});

describe('narrate', () => {
  const db = {} as PrismaClient;
  beforeEach(() => vi.mocked(askLlm).mockReset());

  it('uses the LLM text when it answers, sending only slots and no calon mitra text', async () => {
    vi.mocked(askLlm).mockResolvedValue({ ok: true, text: ' Ada 12 calon mitra baru. ', usedPercent: 1, warn: false } as never);
    expect(await narrate(db, 'a', numbers())).toEqual({ text: 'Ada 12 calon mitra baru.', source: 'LLM' });
    const request = vi.mocked(askLlm).mock.calls[0]![1];
    expect(request).toMatchObject({ purpose: 'agent:sales-weekly', personalData: false, trail: { actorRole: 'SYSTEM' } });
    expect(Object.keys(request.numbers ?? {})).toContain('calon_mitra_baru');
  });

  it.each(['SWITCHED_OFF', 'CAPPED', 'NOT_CONFIGURED', 'STRAY_NUMBER'] as const)('falls back to the template on %s', async (reason) => {
    vi.mocked(askLlm).mockResolvedValue({ ok: false, reason } as never);
    expect(await narrate(db, 'a', numbers())).toEqual({ text: templateNarrative(numbers()), source: 'TEMPLATE' });
  });

  it('falls back when the text breaks a house rule, or when the call throws', async () => {
    vi.mocked(askLlm).mockResolvedValueOnce({ ok: true, text: `Pekan ini ${String.fromCharCode(0x2014)} bagus`, usedPercent: 1, warn: false } as never);
    expect((await narrate(db, 'a', numbers())).source).toBe('TEMPLATE');
    vi.mocked(askLlm).mockRejectedValueOnce(new Error('guard'));
    expect((await narrate(db, 'a', numbers())).source).toBe('TEMPLATE');
  });
});
