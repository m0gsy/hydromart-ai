import { describe, expect, it } from 'vitest';

import { checkSlots } from '@/lib/llm/numbers';

import { buildFacts, fill, type FactsCtx, plain, supervisorInputs, supervisorTiles } from './deterministic';
import { type Intent, INTENTS } from './plan';
import { loadSnapshot } from './read';
import { D1, D2, D3, KEUANGAN_METRICS, NOW, type Metrics, runFor, SDM_METRICS, SUPERVISOR_METRICS } from './test-fixtures';

const intent = (key: string): Intent => INTENTS.find((i) => i.key === key)!;

async function facts(key: string, metrics: Metrics, over: Partial<FactsCtx> = {}) {
  const i = intent(key);
  const { run } = runFor(metrics, 'HEAD_OFFICE');
  const snap = await loadSnapshot(run, i.assistant);
  return buildFacts(i, { snap, now: NOW, role: 'HEAD_OFFICE', ...over });
}

describe('Supervisor', () => {
  it('ranks the depots from what was read: the hold, the overdue pile and the never-visited depot', async () => {
    const f = await facts('priority', SUPERVISOR_METRICS, { holds: new Map([[D2, true]]) });
    expect(f.rank?.map((r) => r.depotId)).toEqual([D2, D1, D3]);
    // Galaxy: 2 overdue = 24, 2 open not late 6, 21 days = 14, 2 findings = 6, target 20 behind pace (share 17/30 ~ 58%, pct 20) = 10, shortfall 8.
    expect(f.rank?.find((r) => r.depotId === D1)?.points).toBe(24 + 6 + 14 + 6 + 10 + 8);
    expect(plain(f)).toContain('Depot Galaxy: 2 tindak lanjut lewat tenggat');
    expect(plain(f)).toContain('belum pernah dikunjungi');
  });

  it('the slots hold every number of the sentences, and the model sentences hold no digit outside a placeholder', async () => {
    const f = await facts('priority', SUPERVISOR_METRICS, { holds: new Map() });
    expect(() => checkSlots(f.slots)).not.toThrow();
    for (const line of f.llm) expect(line.replace(/\{\{[^}]+\}\}/g, '')).not.toMatch(/\d/);
  });

  it('the tiles count visits, follow-ups, overdue and depots not visited in 14 days', async () => {
    const { run } = runFor(SUPERVISOR_METRICS, 'SUPERVISOR');
    const snap = await loadSnapshot(run, 'supervisor');
    expect(supervisorTiles({ snap, now: NOW, role: 'SUPERVISOR' })).toEqual({ visitsMonth: 5, open: 5, overdue: 2, notVisited: 2 });
  });

  it('a missing input is unknown, not quiet: no visits group reads as "belum tersedia" in the list', async () => {
    const f = await facts('priority', { ...SUPERVISOR_METRICS, 'V-02': undefined, 'V-03': undefined });
    expect(plain(f)).toContain('Data kunjungan belum tersedia.');
    expect(f.llm.join(' ')).toContain('Data kunjungan: belum bisa dijawab');
  });

  it('answers the overdue and stale questions from the same read', async () => {
    expect(plain(await facts('overdue', SUPERVISOR_METRICS))).toBe('Tindak lanjut yang lewat tenggat: 2, dari 5 yang terbuka. Terbanyak: Depot Galaxy, 2.');
    expect(plain(await facts('stale', SUPERVISOR_METRICS))).toBe('Depot Kemang: belum pernah dikunjungi. Depot Galaxy: 21 hari sejak kunjungan terakhir.');
  });

  it('the target question focuses a depot the reader may read, else the furthest behind', async () => {
    const focused = await facts('target', SUPERVISOR_METRICS, { focus: D2 });
    expect(plain(focused)).toMatch(/Depot Bintara bulan ini 60%/);
    const network = await facts('target', SUPERVISOR_METRICS);
    expect(plain(network)).toMatch(/^Depot Galaxy: capaian 20%/);
  });

  it('inputs carry the hold state as unknown when no event was seen', async () => {
    const { run } = runFor(SUPERVISOR_METRICS);
    const snap = await loadSnapshot(run, 'supervisor');
    expect(supervisorInputs({ snap, now: NOW, role: 'X', holds: new Map([[D1, false]]) }).map((d) => d.hold)).toEqual([false, null, null]);
  });
});

describe('Keuangan', () => {
  it('COD: every figure, the biggest shortfall depot, and no zero for what was not read', async () => {
    const f = await facts('cash-cod', KEUANGAN_METRICS);
    expect(plain(f)).toBe('Kas COD bulan ini sampai hari ini: tertagih Rp20.000.000, disetor Rp18.000.000, belum disetor Rp1.500.000, kekurangan setoran Rp500.000, kelebihan setoran Rp0. Kekurangan terbesar ada di Depot Galaxy: Rp400.000.');
  });

  it('waiting 8+ days', async () => {
    expect(plain(await facts('waiting-8', KEUANGAN_METRICS))).toBe('Pembayaran yang menunggu delapan hari atau lebih: 3 transaksi senilai Rp2.500.000.');
  });

  it('net profit held back says so with HD reason and carries no number', async () => {
    const f = await facts('profit-last', { ...KEUANGAN_METRICS, 'L-07@2026-10': { metricId: 'L-07', status: 'belum_ada', value: null, reason: 'Gaji bulan ini belum selesai digaji, atau data gaji tidak terbaca.' } });
    expect(plain(f)).toContain('Laba bersih bulan lalu: Gaji bulan ini belum selesai digaji');
    expect(Object.keys(f.slots)).not.toContain('net_profit');
    expect(f.llm.join(' ')).toContain('Laba bersih bulan lalu: belum bisa dijawab');
    expect(f.llm.join(' ')).not.toContain('Gaji');
  });

  it('profit of a settled month gives profit, margin and gross profit', async () => {
    expect(plain(await facts('profit-last', KEUANGAN_METRICS))).toBe('Laba bersih bulan lalu Rp9.000.000. Margin bersih bulan lalu 10,5%. Laba kotor bulan lalu Rp28.000.000.');
  });

  it('turnover of the month: the net omzet and the refunds it is net of', async () => {
    expect(plain(await facts('omzet', KEUANGAN_METRICS))).toBe('Omzet bersih bulan ini sampai hari ini Rp90.000.000, sudah dikurangi refund sebesar Rp1.000.000.');
  });

  it('the open flags: counts for the model, depot and period for the person, and none for a role that may not see them', async () => {
    const flags = [{ rule: 'REPEATED_SHORTFALL', depotId: D1, period: '2026-W46' }, { rule: 'REPEATED_SHORTFALL', depotId: D2, period: '2026-W46' }];
    const f = await facts('flags', KEUANGAN_METRICS, { flags });
    expect(plain(f)).toContain('Ada 2 tanda');
    expect(plain(f)).toContain('Rincian: Selisih kas berulang, Depot Galaxy, periode 2026-W46');
    expect(f.llm.join(' ')).not.toContain('2026');
    const denied = await facts('flags', KEUANGAN_METRICS, { role: 'HR', flags });
    expect(plain(denied)).toContain('hanya terlihat oleh peran keuangan dan pimpinan');
    expect(plain(await facts('flags', KEUANGAN_METRICS, { flags: [] }))).toBe('Tidak ada tanda kejanggalan kas yang masih terbuka.');
  });

  it('the glossary has no data and no figure', async () => {
    const f = await facts('glossary', KEUANGAN_METRICS);
    expect(f.slots).toEqual({});
    expect(intent('glossary').fixed).toContain('bukan laba');
  });
});

describe('SDM', () => {
  it('attendance: up or down is decided by the app from the two rates', async () => {
    expect(plain(await facts('attendance', SDM_METRICS))).toBe('Tingkat kehadiran bulan terakhir yang sudah tutup 96%, naik 1,6% dari bulan sebelumnya yang 94,4%.');
    const down = await facts('attendance', { ...SDM_METRICS, 'H-02@2026-10': { ...(SDM_METRICS['H-02@2026-10'] as object), value: { rate: { status: 'ok', value: 90 } } } });
    expect(plain(down)).toContain('turun 4,4%');
  });

  it('a group of fewer than 3 shows "kurang dari 3" and never a count', async () => {
    const held = { metricId: 'H-02', value: { present: null, late: null, absent: 3, leave: 4, pending: 0, scheduledDays: null, flags: { present: 'x', late: 'x' }, rate: { status: 'ditahan', reason: 'Karyawan di balik tingkat hadir kurang dari 3.' } } };
    const f = await facts('late', { ...SDM_METRICS, 'H-02@2026-10': held });
    expect(plain(f)).toContain('ditahan: kurang dari 3 karyawan');
    expect(f.slots).toEqual({});
    const rate = await facts('attendance', { ...SDM_METRICS, 'H-02@2026-10': held });
    expect(plain(rate)).toContain('kurang dari 3');
    expect(Object.keys(rate.slots)).toEqual([]);
    const none = await facts('headcount', { ...SDM_METRICS, 'H-01': { metricId: 'H-01', value: { total: null, totalFlag: 'x', byDepot: [] } } });
    expect(plain(none)).toContain('ditahan: kurang dari 3 karyawan');
  });

  it('turnover: not available until HD has it, then the percent', async () => {
    expect(plain(await facts('turnover', SDM_METRICS))).toBe('Turnover bulan lalu: Turnover belum dihitung di mana pun.');
    expect(plain(await facts('turnover', { ...SDM_METRICS, 'H-07': { metricId: 'H-07', value: { rate: 2.5 } } }))).toBe('Turnover bulan lalu 2,5%.');
  });

  it('headcount and late days', async () => {
    expect(plain(await facts('headcount', SDM_METRICS))).toBe('Karyawan aktif saat ini: 42.');
    expect(plain(await facts('late', SDM_METRICS))).toBe('Hari terlambat pada bulan terakhir yang sudah tutup: 30 hari.');
  });
});

describe('what the model is given', () => {
  const sets: [string, Metrics][] = [['supervisor', SUPERVISOR_METRICS], ['keuangan', KEUANGAN_METRICS], ['sdm', SDM_METRICS]];

  it('has a digit nowhere but in a placeholder, for every intent, in every state, and every slot passes the label check', async () => {
    const held = { metricId: 'H-02', value: { present: null, late: null, absent: 3, leave: 4, pending: 0, scheduledDays: null, rate: { status: 'ditahan', reason: 'Karyawan di balik tingkat hadir kurang dari 3.' } } };
    const variants: Metrics[] = [{}, { 'H-02@2026-10': held, 'H-01': { metricId: 'H-01', value: { total: null } } }];
    for (const [assistant, base] of sets) {
      for (const variant of variants) {
        for (const i of INTENTS.filter((x) => x.assistant === assistant)) {
          const f = await facts(i.key, { ...base, ...variant }, { holds: new Map([[D1, true]]), flags: [{ rule: 'REPEATED_SHORTFALL', depotId: D1, period: '2026-W46' }] });
          for (const line of f.llm) expect(line.replace(/\{\{[^}]+\}\}/g, ''), `${i.key}: ${line}`).not.toMatch(/\d/);
          expect(() => checkSlots(f.slots), i.key).not.toThrow();
        }
      }
    }
  });
});

describe('fill', () => {
  it('fills only the placeholders it has a slot for', () => {
    expect(fill('{{a}} dan {{b}}', { a: { value: 1500, kind: 'rupiah', label: 'x' } })).toBe('Rp1.500 dan {{b}}');
  });
});
