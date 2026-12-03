import { describe, expect, it } from 'vitest';

import { envelope } from '@/lib/read/test-api';

import { depotLab, depotStock, heatOf, holdsOf, LAB_RETEST_TITLE, labOf, labSummary, labTable, stockOf, stoppedOf, tutupTable } from './stock-model';

const ans = (metricId: string, value: unknown, over = {}) => envelope({ metricId, value, ...over });
const item = (item: string, onHand: number) => ({ item, onHand, available: onHand });
const S01 = ans('S-01', { byDepot: [{ depotId: 'a', items: [item('TUTUP', 180), item('GALON', 48)] }, { depotId: 'b', items: [item('TUTUP', 1450)] }, { depotId: 'c', items: [item('TUTUP', 300)] }, { depotId: 'd', items: [item('TUTUP', 50)] }] });
const S07 = ans('S-07', {
  byDepot: [
    { depotId: 'a', items: [{ item: 'TUTUP', onHand: 180, dailyUse: 128.6, coverDays: 1.4 }, { item: 'GALON', onHand: 48, dailyUse: null, coverDays: null, reason: 'tidak berlaku' }] },
    { depotId: 'b', items: [{ item: 'TUTUP', onHand: 1450, dailyUse: 230, coverDays: 6.3 }] },
    { depotId: 'c', items: [{ item: 'TUTUP', onHand: 300, dailyUse: 0, coverDays: null, reason: 'belum ada pemakaian' }] },
    { depotId: 'd', items: [{ item: 'TUTUP', onHand: 50, dailyUse: 60, coverDays: 0.8 }] },
  ],
});
const DEPOTS = ['a', 'b', 'c', 'd'].map((depotId) => ({ depotId, name: `Depot ${depotId}` }));

describe('stock', () => {
  it('shows every depot under 2 days plus the lowest to make 3, folds the rest, and keeps the API reason when there is no cover', () => {
    const { rows, others } = tutupTable(DEPOTS, stockOf(S01, S07));
    expect(rows.map((r) => r.depotId)).toEqual(['d', 'a', 'b']);
    expect(rows.map((r) => r.low)).toEqual([true, true, false]);
    expect(others).toBe(1);
    const all = tutupTable(DEPOTS, stockOf(S01, S07), 4).rows;
    expect(all.at(-1)).toMatchObject({ depotId: 'c', coverDays: null, reason: 'belum ada pemakaian', low: false });
  });

  it('keeps stock when S-07 is unread, with no cover and no reason (never a made-up 0)', () => {
    const items = stockOf(S01, null).get('a');
    expect(items?.[0]).toMatchObject({ item: 'TUTUP', onHand: 180, coverDays: null, reason: null });
  });

  it('writes the depot stock table with "tidak berlaku" for the deposit gallons', () => {
    expect(depotStock(stockOf(S01, S07).get('a'))).toEqual([
      { item: 'Tutup galon', stock: '180 pcs', cover: '1,4 hari', low: true },
      { item: 'Galon deposit di gudang', stock: '48 galon', cover: 'tidak berlaku', low: false },
    ]);
  });

  it('an answer that is not ok has no depots', () => {
    expect(stockOf(ans('S-01', null, { status: 'belum_ada' }), null).size).toBe(0);
  });
});

const test = (kind: string, takenOn: string | null, result: 'PASS' | 'FAIL' | null, dueOn: string | null) => ({ kind, latest: takenOn ? { takenOn, resultOn: takenOn, result, labName: 'Lab A' } : null, dueOn });
const Q01 = ans('Q-01', {
  byDepot: [
    { depotId: 'a', tests: [test('FISIK_MIKRO', '2026-10-24', 'PASS', '2026-11-23'), test('ECOLI', '2026-11-16', 'FAIL', '2026-11-24'), test('KIMIA', '2026-09-24', 'PASS', '2027-03-23'), test('LENGKAP', null, null, null)] },
    { depotId: 'b', tests: [test('FISIK_MIKRO', '2026-10-24', 'PASS', '2026-11-24'), test('ECOLI', '2026-10-24', 'PASS', '2027-01-22'), test('KIMIA', '2026-10-24', 'PASS', '2027-04-22'), test('LENGKAP', null, null, null)] },
    { depotId: 'c', tests: [test('FISIK_MIKRO', '2026-11-10', 'PASS', '2026-12-10'), test('ECOLI', '2026-11-10', 'PASS', '2027-02-08'), test('KIMIA', '2026-11-10', 'PASS', '2027-05-09'), test('LENGKAP', null, null, null)] },
    { depotId: 'd', tests: [test('FISIK_MIKRO', null, null, '2026-12-20')] },
  ],
});

describe('lab', () => {
  const lab = labOf(Q01) as NonNullable<ReturnType<typeof labOf>>;
  const sums = ['a', 'b', 'c', 'd'].map((id) => labSummary(id, `Depot ${id}`, lab.get(id) ?? []));

  it('lists a failure, a hold and a test due in 7 days, and counts the others with their next month', () => {
    const t = labTable(sums, new Set(), new Set(['a']), '2026-11-18');
    expect(t.rows.map((r) => [r.name, r.last, r.next])).toEqual([
      ['Depot a', 'Gagal 16 Nov (coliform)', 'Uji ulang: jalur cepat menunggu persetujuan'],
      ['Depot b', 'Lolos 24 Okt', 'Jatuh tempo 24 Nov, 6 hari lagi'],
    ]);
    expect(t.others).toEqual({ count: 1, next: 'Des 2026' });
    expect(t.untested).toBe(1);
  });

  it('a failure without an open decision says the retest is not asked yet; a hold alone is a row too', () => {
    const t = labTable(sums, new Set(['c']), new Set(), '2026-11-18');
    expect(t.rows.find((r) => r.name === 'Depot a')?.next).toBe('Jatuh tempo 23 Nov, 5 hari lagi');
    expect(t.rows.find((r) => r.name === 'Depot c')?.last).toBe('Lolos 10 Nov');
  });

  it('a later passed LENGKAP answers an earlier failed kind', () => {
    const s = labSummary('x', 'X', [test('ECOLI', '2026-11-01', 'FAIL', null), test('LENGKAP', '2026-11-05', 'PASS', null)].map((t) => ({ kind: t.kind, takenOn: t.latest?.takenOn ?? null, result: t.latest?.result ?? null, labName: null, dueOn: t.dueOn })));
    expect(s.failed).toBeNull();
  });

  it('writes the depot table newest first with the failure in the PDF words, and kinds never tested last', () => {
    const rows = depotLab(lab.get('a') ?? []);
    expect(rows[0]).toMatchObject({ date: '16 Nov', result: 'Gagal: coliform terdeteksi', fail: true, lab: 'Lab A' });
    expect(rows.at(-1)).toMatchObject({ result: 'Belum diuji', date: 'Belum pernah' });
  });
});

describe('hold, heat and stopped customers', () => {
  it('reads only active holds', () => {
    const q = ans('Q-02', { byDepot: [{ depotId: 'a', hold: { active: true, startedAt: '2026-11-16T07:20:00.000Z', reasonCode: 'LAB_FAIL', note: null } }, { depotId: 'b', hold: { active: false } }] });
    expect([...(holdsOf(q) as Map<string, unknown>).keys()]).toEqual(['a']);
    expect(holdsOf(ans('Q-02', null, { status: 'belum_ada' }))).toBeNull();
  });

  it('cuts the grid to 06.00-21.00, averages over the weeks, and treats null as unreadable (never zeros)', () => {
    const row = Array.from({ length: 24 }, (_, h) => h * 4);
    const grid = Array.from({ length: 7 }, () => row);
    const heat = heatOf(ans('P-13', { heatGallons: grid }), 4) as number[][];
    expect(heat).toHaveLength(7);
    expect(heat[0]).toHaveLength(16);
    expect(heat[0]?.[0]).toBe(6);
    expect(heatOf(ans('P-13', { heatGallons: null }), 4)).toBeNull();
    expect(heatOf(ans('P-13', { heatGallons: [[1]] }), 4)).toBeNull();
  });

  it('reads the rows of C-11 as labels and rates; an empty list is a real zero, a held answer is null', () => {
    const value = { since: '2026-11-16', sinceReason: 'hold', people: 3, gallonsPerWeekLost: 29, rows: [{ label: 'Pelanggan rutin 01', ordersPerWeekBefore: 1.5, gallonsPerWeekBefore: 12, gallonsPerWeekSince: 0, lastOrderOn: '2026-11-14' }] };
    expect(stoppedOf(ans('C-11', value))).toMatchObject({ reason: 'hold', people: 3, rows: [{ label: 'Pelanggan rutin 01', before: 12 }] });
    expect(stoppedOf(ans('C-11', { ...value, rows: [], people: 0 }))?.rows).toEqual([]);
    expect(stoppedOf(ans('C-11', null, { status: 'ditahan' }))).toBeNull();
  });
});

describe('tutup cover that is unread', () => {
  it('counts an unread cover (no S-07 line, or S-07 down) apart: never "aman", never amber', () => {
    const noCover = stockOf(S01, ans('S-07', { byDepot: [S07.value && (S07.value as { byDepot: unknown[] }).byDepot[1]] }));
    const t = tutupTable(DEPOTS, noCover);
    expect(t.unread).toBe(3);
    expect(t.rows.map((r) => r.depotId)).toEqual(['b']);
    expect(t.others).toBe(0);
    expect(tutupTable(DEPOTS, stockOf(S01, null))).toMatchObject({ rows: [], others: 0, unread: 4 });
  });

  it('"belum ada pemakaian" and 2 days or more are safe and fold into "aman"', () => {
    const t = tutupTable(DEPOTS, stockOf(S01, S07), 1);
    expect(t).toMatchObject({ others: 2, unread: 0 });
    expect(t.rows.map((r) => r.depotId)).toEqual(['d', 'a']);
  });
});

describe('the lab retest decision', () => {
  it('matches the title of the PDF page 7 item and not an ordinary lab reminder', () => {
    expect(LAB_RETEST_TITLE.test('Setujui uji lab ulang lebih cepat untuk Depot Mustika Jaya?')).toBe(true);
    expect(LAB_RETEST_TITLE.test('Persetujuan selisih COD di D01')).toBe(false);
    expect(LAB_RETEST_TITLE.test('Uji lab air jatuh tempo')).toBe(false);
  });
});
