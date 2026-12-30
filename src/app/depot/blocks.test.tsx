// @vitest-environment jsdom
// AI-AK6a2: the depot page's added blocks against a fake read API (handed to the reader, no global fetch) and a fake
// database. A block is an async server component, so each is awaited on its own.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Run, readerFor } from '@/lib/read/load';
import { envelope, fakeApi, D1, G, NOW, P, SCOPE, T, type Route } from '@/lib/read/test-api';

const db = vi.hoisted(() => ({ hold: null as null | { status: string; changedAt: Date } }));
vi.mock('@/lib/db', () => ({ prisma: { depotHoldState: { findUnique: async () => db.hold }, financeFlag: { findMany: async () => [], count: async () => 0 } } }));
vi.mock('@/lib/approvals/inbox', () => ({ loadInbox: async () => [] }));
vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => ({ kind: 'none' }) }));
vi.mock('@/lib/crm/access', () => ({ crmAccess: async () => ({ kind: 'none' }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { DayStatusBlock, GalonCard, HeaderBlock, KasCard, OmzetCard, OnlineCard, ProfitCard, SentenceBlock, TrendBlock } from './blocks';

const ORIGIN = 'https://web.example.test';
const session = { sub: 'staff', role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt' };
const range = (q: URLSearchParams): [string, string] => [q.get('from') as string, q.get('to') as string];
const eachDay = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};
const scope = (over: object = {}) => ({ depotId: D1, code: 'D09', label: 'Depot Mustika Jaya', ownershipType: 'WARALABA', lat: -6.2, lng: 107, headName: 'Budi Santoso', ...over });

let calls: ReturnType<typeof fakeApi>['calls'] = [];
let routes: Record<string, Route> = {};
let n = 0;
const base = (): Record<string, Route> => ({
  [SCOPE]: (q) => ({ body: envelope({ metricId: 'meta.scope', unit: 'depot', value: 1, depots: [scope()] as never, period: { unit: 'day', from: q.get('date')!, to: q.get('date')! } }) }),
  [T]: (q) => ({ body: envelope({ metricId: q.get('metric')!, period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' }, value: { target: 1, actual: 0, pct: null, byDepot: [{ depotId: D1, target: 30_000_000, actual: 0, pct: null }] } }) }),
  [G]: (q) => ({ body: envelope({ metricId: 'G-01', period: { unit: 'day', from: q.get('date')!, to: q.get('date')! }, value: { total: 66, byDepot: [{ depotId: D1, code: 'D09', value: 66 }] } }) }),
  [P]: (q) => {
    const metric = q.get('metric')!;
    if (q.get('bucket') === 'day') {
      const [from, to] = range(q);
      const days = eachDay(from, to).map((date) => {
        // 8 Nov is a gap; the last two days fall to 62% and 49% of the Rp1 jt day target.
        if (date === '2026-11-08') return { date, status: 'belum_ada', reason: 'sumber tidak terbaca' };
        const omzet = date === '2026-11-17' ? 490_000 : date === '2026-11-16' ? 620_000 : 1_000_000;
        const value = metric === 'P-01' ? omzet : metric === 'U-04' ? { expectedIdr: 100_000, shortfallIdr: date === '2026-11-12' ? 20_000 : 0 } : { cashIdr: 50_000, shiftVariance: { shortfallIdr: 0 } };
        return { date, total: 0, byDepot: [{ depotId: D1, code: 'D09', value }] };
      });
      return { body: envelope({ metricId: metric, period: { unit: 'day', from, to }, value: { days } }) };
    }
    if (metric === 'D-01') {
      const date = q.get('date')!;
      const row = { depotId: D1, code: 'D09', dailyClosed: date !== '2026-11-17', firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: '07:10' };
      return { body: envelope({ metricId: 'D-01', unit: 'depot-hari', value: { byDepot: [row] } }) };
    }
    if (metric === 'P-08') return { body: envelope({ metricId: 'P-08', value: { total: {}, byDepot: [{ depotId: D1, value: { app: { orders: 5, revenueIdr: 150_000 }, counter: { orders: 12, revenueIdr: 290_000 } } }] } }) };
    if (metric === 'L-07') return { body: envelope({ metricId: 'L-07', period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' }, status: 'ditahan', value: null, reason: 'Gaji bulan ini belum selesai: laba bersih ditahan sampai penggajian selesai.' }) };
    // a single day of U-04 / U-05 / P-01 split
    const date = q.get('date')!;
    if (metric === 'P-04' || (metric === 'P-01' && date === '2026-11-18')) {
      const v = metric === 'P-04' ? 17 : 110_000;
      return { body: envelope({ metricId: metric, period: { unit: 'day', from: date, to: date }, value: { total: v, byDepot: [{ depotId: D1, code: 'D09', value: v }] } }) };
    }
    const one = metric === 'U-04' ? { expectedIdr: 100_000, shortfallIdr: 0 } : metric === 'U-05' ? { cashIdr: 50_000, shiftVariance: { shortfallIdr: 0 } } : 490_000;
    return { body: envelope({ metricId: metric, period: { unit: 'day', from: date, to: date }, value: { total: 0, byDepot: [{ depotId: D1, code: 'D09', value: one }] } }) };
  },
});

function make(over: { sub?: string; role?: string } = {}) {
  const api = fakeApi({ ...base(), ...routes });
  calls = api.calls;
  // A new person each time: the reader remembers last-good answers per person.
  const s = { ...session, sub: over.sub ?? `staff-${(n += 1)}`, role: over.role ?? session.role };
  return { run: new Run(readerFor(s, api.impl).reader, Date.now(), s.role, '/'), s };
}
async function text(node: Promise<React.ReactNode> | React.ReactNode): Promise<string> {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

beforeAll(() => {
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = ORIGIN;
  process.env.HYDROMART_API_URL = 'https://api.example.test';
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW); // Wednesday 18 Nov, 09.30 WIB
  db.hold = null;
  routes = {};
});
afterEach(() => vi.useRealTimers());

describe('HeaderBlock: type and head', () => {
  it('writes code, type and the head, with the button into HYDROMART', async () => {
    const { run } = make();
    const out = await text(HeaderBlock({ run, id: D1, webOrigin: ORIGIN }));
    expect(out).toContain('Depot Mustika Jaya');
    expect(out).toContain('D09. Waralaba. Kepala depot: Budi Santoso.');
    expect(out).toContain('Lihat depot di HYDROMART');
    expect(document.querySelector('a')?.getAttribute('href')).toBe(`${ORIGIN}/hq/depots/detail?id=${D1}`);
  });
  it('sends a depot head to the depot list, a page the role may open', async () => {
    await text(HeaderBlock({ run: make({ role: 'KEPALA_DEPOT' }).run, id: D1, webOrigin: ORIGIN }));
    expect(document.querySelector('a')?.getAttribute('href')).toBe(`${ORIGIN}/dashboard/depots`);
  });
  it('shows no button at all to a role HYDROMART would refuse (FINANCE)', async () => {
    const out = await text(HeaderBlock({ run: make({ role: 'FINANCE' }).run, id: D1, webOrigin: ORIGIN }));
    expect(out).not.toContain('Lihat depot di HYDROMART');
    expect(document.querySelector('a')).toBeNull();
  });
  it('says no head is recorded, and shows no chip for an unknown type', async () => {
    routes[SCOPE] = (q) => ({ body: envelope({ metricId: 'meta.scope', unit: 'depot', value: 1, depots: [scope({ headName: null, ownershipType: 'ANEH' })] as never, period: { unit: 'day', from: q.get('date')!, to: q.get('date')! } }) });
    const out = await text(HeaderBlock({ run: make().run, id: D1, webOrigin: ORIGIN }));
    expect(out).toContain('D09. Kepala depot belum tercatat.');
    expect(out).not.toContain('Waralaba');
  });
});

describe('DayStatusBlock: D-01', () => {
  it('warns "0 transaksi" at 09.30 for a depot that usually opens at 07.10 and has no order today, and says yesterday is not closed', async () => {
    const out = await text(DayStatusBlock({ run: make().run, id: D1 }));
    expect(out).toContain('0 transaksi hari ini');
    expect(out).toContain('Belum tutup hari 17 Nov');
    expect(out).toContain('Biasanya transaksi pertama sekitar 07.10.');
    expect(out).not.toContain('Pesanan terakhir masuk');
    expect(calls.filter((c) => c.query.get('metric') === 'D-01').map((c) => c.query.get('date'))).toEqual(['2026-11-18', '2026-11-17']);
  });
  it('shows the last order and no warning once the depot has sold today', async () => {
    routes[P] = (q) => {
      const row = { depotId: D1, code: 'D09', dailyClosed: true, firstOrderAt: '2026-11-18T00:20:00.000Z', lastOrderAt: '2026-11-18T02:12:00.000Z', usualFirstOrderTime: '07:10' };
      return q.get('metric') === 'D-01' ? { body: envelope({ metricId: 'D-01', value: { byDepot: [row] } }) } : { status: 404 };
    };
    const out = await text(DayStatusBlock({ run: make().run, id: D1 }));
    expect(out).toContain('Pesanan terakhir masuk 09.12 WIB');
    expect(out).not.toContain('0 transaksi');
    expect(out).not.toContain('Belum tutup');
  });
  it('does not warn from a remembered (stale) answer: it says the status could not be read', async () => {
    await text(DayStatusBlock({ run: make({ sub: 'same' }).run, id: D1 }));
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('metric') === 'D-01' ? { status: 503, body: {} } : was(q));
    const out = await text(DayStatusBlock({ run: make({ sub: 'same' }).run, id: D1 }));
    expect(out).toContain('Status hari depot belum bisa dibaca');
    expect(out).not.toContain('0 transaksi');
    expect(out).not.toContain('Belum tutup');
  });
  it('says the depot is not listed, not that the read failed, when a fresh answer has no row for it', async () => {
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('metric') === 'D-01' ? { body: envelope({ metricId: 'D-01', value: { byDepot: [] } }) } : was(q));
    const out = await text(DayStatusBlock({ run: make().run, id: D1 }));
    expect(out).toContain('Depot ini tidak ada di status hari HYDROMART.');
    expect(out).not.toContain('belum terbaca');
    expect(out).not.toContain('0 transaksi');
  });
  it('keeps the reason of a held answer and raises no warning', async () => {
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('metric') === 'D-01' ? { body: envelope({ metricId: 'D-01', status: 'ditahan', value: null, reason: 'Ditahan demi privasi.' }) } : was(q));
    const out = await text(DayStatusBlock({ run: make().run, id: D1 }));
    expect(out).toContain('Ditahan demi privasi.');
    expect(out).not.toContain('belum bisa dibaca');
    expect(out).not.toContain('0 transaksi');
  });
  it('says the status could not be read instead of guessing', async () => {
    routes[P] = () => ({ status: 503, body: {} });
    const out = await text(DayStatusBlock({ run: make().run, id: D1 }));
    expect(out).toContain('Status hari depot belum bisa dibaca');
    expect(out).not.toContain('0 transaksi');
  });
});

describe('TrendBlock: omzet 14 hari', () => {
  it('asks the 14 complete days in one call and shows the last value, a gap day as a gap', async () => {
    const out = await text(TrendBlock({ run: make().run, id: D1 }));
    expect(calls.filter((c) => c.query.get('bucket') === 'day').map((c) => [c.query.get('metric'), c.query.get('from'), c.query.get('to'), c.query.get('split')])).toEqual([['P-01', '2026-11-04', '2026-11-17', 'depot']]);
    expect(out).toContain('Bagaimana omzet 14 hari terakhir?');
    expect(out).toContain('49%, 17 Nov');
    expect(out).toContain('Penjualan harian D09, 4 s.d. 17 Nov, persen target harian Rp1,00 jt.');
    expect(out).toContain('1 hari tanpa data, bukan nol.');
  });
  it('is an empty state, not a flat line, when the depot has no target', async () => {
    routes[T] = (q) => ({ body: envelope({ metricId: q.get('metric')!, value: { target: null, actual: 0, pct: null, byDepot: [{ depotId: D1, target: null, actual: 0, pct: null }] } }) });
    const out = await text(TrendBlock({ run: make().run, id: D1 }));
    expect(out).toContain('Target depot ini belum tersedia');
    expect(out).not.toContain('49%');
  });
  it('is a state when the bucketed answer is held back', async () => {
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('bucket') ? { body: envelope({ metricId: 'P-01', status: 'ditahan', value: null, reason: 'Ditahan demi privasi.' }) } : was(q));
    const out = await text(TrendBlock({ run: make().run, id: D1 }));
    expect(out).toContain('Ditahan demi privasi.');
  });
});

describe('KasCard: week ago and 30 days', () => {
  it('shows last week, the 30-day difference with its events and the unread day', async () => {
    const k = make();
    const out = await text(KasCard({ run: k.run, session: k.s as never, id: D1 }));
    expect(out).toContain('Selasa lalu, 10 Nov');
    expect(out).toContain('tanpa selisih');
    expect(out).toContain('Selisih 30 hari');
    expect(out).toContain('Rp20.000');
    expect(out).toContain('1 kejadian, 1 hari tanpa data');
    expect(calls.filter((c) => c.query.get('bucket') === 'day').map((c) => [c.query.get('metric'), c.query.get('from'), c.query.get('to')])).toEqual([
      ['U-04', '2026-10-19', '2026-11-17'],
      ['U-05', '2026-10-19', '2026-11-17'],
    ]);
  });
  it('keeps the day figure and says "belum terbaca" when the 30 days cannot be read', async () => {
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('bucket') ? { status: 503, body: {} } : was(q));
    const k = make();
    const out = await text(KasCard({ run: k.run, session: k.s as never, id: D1 }));
    expect(out).toContain('Rp150.000');
    expect(out).toContain('Selisih 30 hari');
    expect(out).toContain('belum terbaca');
  });
});

describe('OnlineCard and ProfitCard: the answer as it is', () => {
  it('shows the app orders and the counter orders (P-08 split)', async () => {
    const out = await text(OnlineCard({ run: make().run, id: D1 }));
    expect(out).toContain('5 pesanan');
    expect(out).toContain('Rp150.000');
    expect(out).toContain('12 pesanan');
    expect(calls.find((c) => c.query.get('metric') === 'P-08')?.query.get('split')).toBe('depot');
  });
  it('shows the reason of a held profit and no number', async () => {
    const out = await text(ProfitCard({ run: make().run, id: D1 }));
    expect(out).toContain('Gaji bulan ini belum selesai');
    expect(out).not.toMatch(/Rp\d/);
    expect(calls.find((c) => c.query.get('metric') === 'L-07')?.query.get('period')).toBe('month');
  });
  it('shows a profit that is answered, and the reason inside a depot row that is not', async () => {
    const was = base()[P] as Route;
    const l07 = (value: unknown): Route => (q) => (q.get('metric') === 'L-07' ? { body: envelope({ metricId: 'L-07', period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' }, value: { total: 0, byDepot: [{ depotId: D1, value }] } }) } : was(q));
    routes[P] = l07(2_500_000);
    expect(await text(ProfitCard({ run: make().run, id: D1 }))).toContain('Rp2,50 jt');
    routes[P] = l07({ status: 'belum_ada', reason: 'Satu slip gaji belum disetujui.' });
    const out = await text(ProfitCard({ run: make().run, id: D1 }));
    expect(out).toContain('Satu slip gaji belum disetujui.');
    expect(out).not.toMatch(/Rp\d/);
  });
});

describe('the header sentence and the day-card chips', () => {
  it("adds today's transactions and omzet to yesterday's sentence", async () => {
    const out = await text(SentenceBlock({ run: make().run, id: D1 }));
    expect(out).toBe('Omzet kemarin Rp0,49 jt, 49% dari target. Hari ini s.d. 09.30: 17 transaksi, Rp0,11 jt.');
  });
  it("leaves today's part out when one of its answers is not ok", async () => {
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('metric') === 'P-04' ? { body: envelope({ metricId: 'P-04', status: 'belum_ada', value: null, reason: 'x' }) } : was(q));
    const out = await text(SentenceBlock({ run: make().run, id: D1 }));
    expect(out).toBe('Omzet kemarin Rp0,49 jt, 49% dari target.');
  });
  it('puts "Lengkap" on omzet and galon when yesterday is closed, with the 7-day line from the 14-day answer', async () => {
    const was = base()[P] as Route;
    routes[P] = (q) => (q.get('metric') === 'D-01' ? { body: envelope({ metricId: 'D-01', value: { byDepot: [{ depotId: D1, code: 'D09', dailyClosed: true, firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: null }] } }) } : was(q));
    const k = make();
    const o = await text(OmzetCard({ run: k.run, id: D1 }));
    expect(o).toContain('Lengkap');
    expect(o).toContain('7 hari terakhir, garis tipis = tren');
    expect(calls.filter((c) => c.query.get('bucket') === 'day')).toHaveLength(1);
    expect(await text(GalonCard({ run: make().run, id: D1 }))).toContain('Lengkap');
  });
  it('says "Belum lengkap" on omzet, galon and kas while yesterday is not closed, and kas is never "Lengkap"', async () => {
    const k = make();
    expect(await text(OmzetCard({ run: k.run, id: D1 }))).toContain('Belum lengkap');
    expect(await text(GalonCard({ run: make().run, id: D1 }))).toContain('Belum lengkap');
    const kk = make();
    const kas = await text(KasCard({ run: kk.run, session: kk.s as never, id: D1 }));
    expect(kas).toContain('Belum lengkap');
    expect(kas).not.toContain('Lengkap');
  });
  it('claims no chip when the close flag is not known', async () => {
    routes[P] = (q) => (q.get('metric') === 'D-01' ? { status: 503, body: {} } : (base()[P] as Route)(q));
    const out = await text(OmzetCard({ run: make().run, id: D1 }));
    expect(out).not.toContain('lengkap');
    expect(out).not.toContain('Lengkap');
  });
});
