// @vitest-environment jsdom
// AK-4a: the Ringkasan and Depot blocks against a fake read API and a fake database. A block is an async server
// component, so each is awaited on its own (a Suspense with an async child renders its fallback in static markup).
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { envelope, fakeApi, healthyRoutes, split, APPROVALS, C, D1, D2, D3, D4, DEPOTS, NOW, P, SCOPE, T, type Route } from '@/lib/read/test-api';
import type { InboxItem } from '@/lib/approvals/inbox';
import { Run, readerFor } from '@/lib/read/load';

const db = vi.hoisted(() => ({
  down: false,
  items: [] as unknown[],
  flags: [] as unknown[],
  flagCount: null as number | null,
  notes: [] as unknown[],
  hold: null as null | { status: string; changedAt: Date },
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    financeFlag: {
      findMany: async () => (db.down ? Promise.reject(new Error('db down')) : db.flags),
      count: async () => (db.down ? Promise.reject(new Error('db down')) : db.flagCount ?? db.flags.length),
    },
    chartNote: { findMany: async () => (db.down ? Promise.reject(new Error('db down')) : db.notes) },
    depotHoldState: { findUnique: async () => (db.down ? Promise.reject(new Error('db down')) : db.hold) },
  },
}));
vi.mock('@/lib/approvals/inbox', () => ({ loadInbox: async () => (db.down ? Promise.reject(new Error('db down')) : db.items) }));
vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => ({ kind: 'ok', read: true, manage: true, stop: false, role: 'HEAD_OFFICE' }) }));
vi.mock('@/lib/crm/access', () => ({ crmAccess: async () => ({ kind: 'full', settings: false, legalEntities: [] }) }));
vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({ sub: 'x', role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt-of-the-person' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/app/asisten/actions', () => ({ askAction: async () => null }));

import { DepotBody } from '../depot/[id]/depot-body';
import { RingkasanBody } from '../ringkasan-body';
import * as dep from './depot-blocks';
import * as dp from '../depot/blocks';
import * as ring from './blocks';
import { targetOf, worseOf } from '@/lib/ringkasan/reads';
import { AskView } from './views';

const session = { sub: 'staff', role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt-of-the-person' };
const ORIGIN = 'https://web.example.test';

// 17 Nov: each depot's omzet; every depot has a monthly target of Rp30 jt (30 days: Rp1,00 jt a day), Kemang none.
const YEST = { [D1]: 800_000, [D2]: 1_300_000, [D4]: 1_000_000 };
const BASE = { [D1]: 700_000, [D2]: 700_000, [D3]: 700_000, [D4]: 700_000 };
const TARGETS: Record<string, number | null> = { [D1]: 30_000_000, [D2]: 30_000_000, [D3]: null, [D4]: 30_000_000 };
const cod = (expected: number, short: number) => ({ collectedIdr: expected, depositedIdr: expected - short, undepositedIdr: 0, expectedIdr: expected, shortfallIdr: short, surplusIdr: 0 });
const till = (cash: number, short: number) => ({ cashIdr: cash, shiftVariance: { shifts: 1, shortfallIdr: short, surplusIdr: 0 } });

let calls: ReturnType<typeof fakeApi>['calls'] = [];
const money: Route = (q) => {
  const metric = q.get('metric') as string;
  const date = q.get('date') as string;
  const rows = date === '2026-11-17' ? YEST : BASE;
  if (metric === 'D-01') {
    // 17 Nov: Kemang (D4) has not closed. 18 Nov 09.30: Jatiasih (D3) has no order yet, though it usually opens at 07.10.
    const byDepot = DEPOTS.map((d) => ({ depotId: d.depotId, code: d.code, dailyClosed: date === '2026-11-18' ? false : d.depotId !== D4, firstOrderAt: date === '2026-11-18' && d.depotId === D3 ? null : `${date}T00:10:00.000Z`, lastOrderAt: date === '2026-11-18' && d.depotId === D3 ? null : `${date}T02:28:00.000Z`, usualFirstOrderTime: '07:10' }));
    return { body: envelope({ metricId: 'D-01', unit: 'depot-hari', period: { unit: 'day', from: date, to: date }, value: { byDepot } }) };
  }
  if ((metric === 'P-01' || metric === 'P-04') && q.get('bucket')) {
    const from = q.get('from') as string;
    const to = q.get('to') as string;
    const days = [];
    for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      const r = d === '2026-11-17' ? YEST : BASE;
      days.push({ date: d, total: Object.values(r).reduce((a, b) => a + b, 0), byDepot: Object.entries(r).map(([depotId, value]) => ({ depotId, value })) });
    }
    return { body: envelope({ metricId: metric, unit: 'Rp', period: { unit: 'range', from, to }, value: { days } }) };
  }
  if ((metric === 'P-01' || metric === 'P-04') && q.get('untilTime')) {
    return { body: envelope({ metricId: metric, period: { unit: 'day', from: date, to: date }, value: metric === 'P-01' ? 1_580_000 : 241 }) };
  }
  if (metric === 'P-01' || metric === 'P-04') {
    const scaled = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, metric === 'P-04' ? v / 10_000 : v]));
    if (q.get('split')) return { body: split(metric, date, scaled) };
    const today = date === '2026-11-18';
    return { body: envelope({ metricId: metric, period: { unit: 'day', from: date, to: date }, value: today ? (metric === 'P-01' ? 1_660_000 : 252) : Object.values(scaled).reduce((a, b) => a + b, 0) }) };
  }
  // U-04 and U-05
  const one = (id: string) => (metric === 'U-04' ? cod(id === D1 ? 400_000 : 100_000, id === D1 ? 100_000 : 0) : till(id === D1 ? 200_000 : 0, id === D1 ? 50_000 : 0));
  if (q.get('split')) {
    const byDepot = DEPOTS.map((d) => ({ depotId: d.depotId, code: d.code, value: one(d.depotId) }));
    return { body: envelope({ metricId: metric, period: { unit: 'day', from: date, to: date }, value: { total: one(D1), byDepot } }) };
  }
  return { body: envelope({ metricId: metric, period: { unit: 'day', from: date, to: date }, value: one(D1) }) };
};
const gallons: Route = (q) => ({ body: split('G-01', q.get('date') as string, Object.fromEntries(Object.entries(q.get('date') === '2026-11-17' ? YEST : q.get('date') === '2025-11-17' ? { [D1]: 400_000, [D2]: 900_000 } : BASE).map(([k, v]) => [k, v / 1000]))) });
const targets: Route = (q) => {
  const metric = q.get('metric') as string;
  const period = { unit: 'month', from: '2026-11-01', to: '2026-11-30' };
  if (metric === 'T-04') return { body: envelope({ metricId: metric, period, unit: 'orang', value: { target: 25, actual: 21, pct: 84 } }) };
  const scale = metric === 'T-01' ? 1 : metric === 'T-02' ? 1 / 1000 : 1 / 10_000;
  const byDepot = Object.entries(TARGETS).map(([depotId, t]) => ({ depotId, target: t === null ? null : t * scale, actual: 0, pct: null }));
  return { body: envelope({ metricId: metric, period, value: { target: null, actual: 0, pct: null, byDepot } }) };
};
const PENDING_OK = { queues: [{ key: 'priceOverrides', count: 3, oldestAt: '2026-11-16T03:00:00.000Z', href: '/hq/pricing' }, { key: 'leave', count: 2, oldestAt: '2026-11-17T03:00:00.000Z', href: '/hr/leave' }] };

function serve(extra: Record<string, Route> = {}) {
  const api = fakeApi({ ...healthyRoutes(YEST, BASE, { [P]: money, [T]: targets, '/dashboard/api/v1/ai/read/gallons': gallons, [APPROVALS]: () => ({ body: PENDING_OK }) }), ...extra });
  calls = api.calls;
  vi.stubGlobal('fetch', api.impl);
}

let n = 0;
const run = () => {
  const s = { ...session, sub: `staff-${(n += 1)}` };
  return { run: new Run(readerFor(s).reader, Date.now(), s.role, '/'), s };
};
async function text(node: Promise<React.ReactNode> | React.ReactNode): Promise<string> {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

const item = (over: Partial<InboxItem>): InboxItem =>
  ({ kind: 'FLAG', id: 'i', title: 'Item', createdAt: new Date('2026-11-17T01:00:00Z'), dueAt: new Date('2026-11-19T01:00:00Z'), href: '/x', depotId: null, overdue: false, escalatedTo: null, checks: [], ...over }) as InboxItem;
const flag = (over: object = {}) => ({ id: 'f1', rule: 'LARGE_SHORTFALL', period: '2026-11-17..2026-11-17', severity: 'HIGH', createdAt: new Date('2026-11-18T00:55:00Z'), depotId: D1, ...over });

beforeAll(() => {
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = ORIGIN;
  process.env.HYDROMART_API_URL = 'https://api.example.test';
  document.documentElement.lang = 'id';
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  db.down = false;
  db.items = [];
  db.flags = [];
  db.flagCount = null;
  db.notes = [];
  db.hold = null;
  serve();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Ringkasan: the sentence, the bar and the counters', () => {
  it('writes the omzet against the daily target (30 jt over 30 days = 1 jt a day, three depots)', async () => {
    const { run: r } = run();
    expect(await text(ring.SentenceBlock({ run: r }))).toBe('Omzet kemarin Rp3,10 jt atau 103% dari target Rp3,00 jt (3 depot).');
    expect(calls.filter((c) => c.path === T).map((c) => [c.query.get('metric'), c.query.get('date'), c.query.get('split')])).toEqual([['T-01', '2026-11-17', 'depot']]);
  });

  it('names the omzet only when no depot has a target', async () => {
    serve({ [T]: (q) => ({ body: envelope({ metricId: q.get('metric') as string, status: 'belum_ada', reason: 'Belum ada target bulan ini' }) }) });
    const { run: r } = run();
    expect(await text(ring.SentenceBlock({ run: r }))).toBe('Omzet kemarin Rp3,10 jt (4 depot).');
  });

  it('says "Data per HH.MM WIB, <date>", and basi once the API is gone for more than 15 minutes', async () => {
    const mine = { ...session, sub: 'staff-basi' };
    const first = new Run(readerFor(mine).reader, Date.now(), mine.role, '/');
    expect(await text(ring.BarBlock({ run: first }))).toContain('Data per 09.30 WIB, Rabu, 18 Nov 2026');
    // The API goes away; the remembered answers are an hour old by then.
    vi.setSystemTime(NOW + 3_600_000);
    serve({ [P]: () => 'network', [SCOPE]: () => 'network' });
    const later = new Run(readerFor(mine).reader, Date.now(), mine.role, '/');
    expect(await text(ring.BarBlock({ run: later }))).toContain('Data per 09.30 WIB, basi 1 jam');
  });

  it('a remembered D-01 never raises a 0 transaksi card: stale day facts are unreadable, not zero', async () => {
    const mine = { ...session, sub: 'staff-stale' };
    const first = new Run(readerFor(mine).reader, Date.now(), mine.role, '/');
    expect(await text(ring.FollowUpBlock({ run: first, session: mine as never, webOrigin: ORIGIN }))).toContain('Depot Kemang: 0 transaksi');
    vi.setSystemTime(NOW + 3_600_000);
    serve({ [P]: () => 'network', [SCOPE]: () => 'network' });
    const later = new Run(readerFor(mine).reader, Date.now(), mine.role, '/');
    expect(await text(ring.FollowUpBlock({ run: later, session: mine as never, webOrigin: ORIGIN }))).not.toContain('0 transaksi');
  });

  it('says it has no data time, rather than the clock, when nothing could be read', async () => {
    serve({ [P]: () => ({ status: 503, body: {} }), [SCOPE]: () => ({ status: 503, body: {} }) });
    expect(await text(ring.BarBlock({ run: run().run }))).toContain('Data belum terbaca');
  });

  it('counts what waits: AI items plus every HYDROMART queue, and open Keuangan flags', async () => {
    db.items = [item({ id: 'a' }), item({ id: 'b' })];
    db.flags = [flag()];
    const { run: r, s } = run();
    const out = await text(ring.CountersBlock({ run: r, session: s as never }));
    // 1 open flag + Kemang with 0 orders 80 minutes after its usual 07.10 (the info card for Jatiasih is not counted); Jatiasih has not closed 17 Nov.
    expect(out).toContain('Perlu keputusan7');
    expect(out).toContain('Peringatan2');
    expect(out).toContain('Depot lengkap kemarin3 dari 4');
  });

  it('counts Peringatan with a count query, not the first 50 rows', async () => {
    db.flags = [flag()];
    db.flagCount = 73;
    const { run: r, s } = run();
    expect(await text(ring.CountersBlock({ run: r, session: s as never }))).toContain('Peringatan74');
  });

  it('gives no number, not 0, for a part it could not read', async () => {
    serve({ [APPROVALS]: () => ({ body: { queues: [{ key: 'leave', count: null, oldestAt: null, href: '/hr/leave', error: 'unavailable' }] } }) });
    db.down = true;
    const { run: r, s } = run();
    const out = await text(ring.CountersBlock({ run: r, session: s as never }));
    expect(out.match(/belum terbaca/g)).toHaveLength(2);
    expect(out).not.toContain('Perlu keputusan0');
  });
});

describe('Ringkasan: decisions and follow-up', () => {
  it('lists at most 3, overdue AI first, then HYDROMART queues oldest first, then the other AI items', async () => {
    db.items = [item({ id: 'late', title: 'Terlambat', overdue: true }), item({ id: 'soon', title: 'Nanti', dueAt: new Date('2026-11-20T00:00:00Z') })];
    const { run: r, s } = run();
    const out = await text(ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    const titles = [...document.querySelectorAll('h3')].map((h) => h.textContent);
    expect(titles).toEqual(['Terlambat', '3 permintaan perubahan harga', '2 permintaan pengajuan cuti']);
    expect(out).toContain('Paling banyak 3, urut dari yang paling mendesak.');
    expect(out).toContain('Yang paling lama diajukan 16 Nov.');
    expect(document.querySelector(`a[href="${ORIGIN}/hq/pricing"]`)?.textContent).toContain('Setujui di HYDROMART');
    expect(document.querySelector('a[href="/inbox"]')?.textContent).toContain('Buka inbox');
    expect(out).toContain('Periksa di inbox');
  });

  it('says what it could not read instead of an empty list that reads as "nothing waits"', async () => {
    db.down = true;
    serve({ [APPROVALS]: () => ({ status: 503, body: {} }) });
    const { run: r, s } = run();
    const out = await text(ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    expect(out).toContain('Inbox AI belum bisa dibaca');
    expect(out).toContain('Gagal dimuat, bukan nol');
    expect(out).not.toContain('Tidak ada yang menunggu');
  });

  it('shows the state of the approvals read when it is denied, with the way to ask for access', async () => {
    serve({ [APPROVALS]: () => ({ status: 403, body: {} }) });
    const { run: r, s } = run();
    const out = await text(ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    expect(out).toContain('Akses ditolak untuk peran HEAD_OFFICE');
    expect(out).not.toContain('Tidak ada yang menunggu');
  });

  it('turns each open Keuangan flag into one alert with "Buka di Inbox"', async () => {
    db.flags = [flag(), flag({ id: 'f2', rule: 'PAYMENT_AGE_8_PLUS', severity: 'MEDIUM', period: '2026-11' })];
    const { run: r, s } = run();
    const out = await text(ring.FollowUpBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    expect(out).toContain('Apa yang perlu ditindaklanjuti?');
    expect([...document.querySelectorAll('a[aria-label]')].map((a) => a.getAttribute('aria-label'))).toEqual(['Selisih kas besar dalam sehari. Buka di Inbox', 'Pembayaran menunggu 8 hari atau lebih. Buka di Inbox', 'Depot Kemang: 0 transaksi hari ini s.d. 09.30. Hubungi lewat HYDROMART', 'Data Depot Jatiasih 17 Nov belum lengkap. Lihat depot di HYDROMART']);
    expect(document.querySelectorAll('a[href="/inbox"]')).toHaveLength(2);
    expect(out).toContain('Biasanya transaksi pertama sekitar 07.10. Pesanan terakhir di jaringan masuk 09.28 WIB, jadi angka nol ini nyata.');
    expect(out).toContain('Selisih pada 17 Nov.');
    expect(out).toContain('Belum tutup hari 17 Nov. Angka kemarin dihitung dari 3 depot yang lengkap; Depot Jatiasih tidak diperingkat.');
    expect(document.querySelector(`a[href^="${ORIGIN}/hq/depots/detail?id="]`)?.textContent).toContain('Hubungi lewat HYDROMART');
    expect(out).toContain('Buka di Inbox');
  });

  it('gives a role with no HYDROMART depot page the depot cards as plain rows, no link', async () => {
    const { run: r } = run();
    const out = await text(ring.FollowUpBlock({ run: r, session: { ...session, role: 'FINANCE' } as never, webOrigin: ORIGIN }));
    expect(out).toContain('Depot Kemang: 0 transaksi');
    expect(out).not.toContain('Hubungi lewat HYDROMART');
    expect(document.querySelector(`a[href*="${ORIGIN}"]`)).toBeNull();
  });

  it('has no Keuangan card when no flag is open (the depot-day cards stay), and says so when the database is down', async () => {
    const { run: r, s } = run();
    expect(await text(ring.FollowUpBlock({ run: r, session: s as never, webOrigin: ORIGIN }))).not.toContain('Buka di Inbox');
    db.down = true;
    const other = run();
    expect(await text(ring.FollowUpBlock({ run: other.run, session: other.s as never, webOrigin: ORIGIN }))).toContain('Tanda Keuangan belum bisa dibaca');
  });
});

describe('Ringkasan: today and the five cards', () => {
  it('shows today so far, always belum lengkap, beside the same hour yesterday and the last order', async () => {
    const { run: r } = run();
    const out = await text(ring.TodayBlock({ run: r }));
    expect(out).toContain('Bagaimana penjualan hari ini sampai 09.30?');
    expect(out).toContain('Rp1,66 jt');
    expect(out).toContain('252 transaksi');
    expect(out).toContain('Hari berjalan, belum lengkap');
    expect(out).toContain('Angka hari ini dihitung sampai 09.30 WIB dan akan terus bertambah sampai depot tutup.');
    expect(out).toContain('Pembanding: jam yang sama kemarin Rp1,58 jt, 241 transaksi');
    expect(out).toContain('Pesanan terakhir masuk 09.28 WIB.');
    const until = calls.filter((c) => c.query.get('untilTime')).map((c) => [c.query.get('metric'), c.query.get('date'), c.query.get('untilTime')]);
    expect(until).toEqual(expect.arrayContaining([['P-01', '2026-11-17', '09:30'], ['P-04', '2026-11-17', '09:30']]));
  });

  it('omzet: Rp3,10 jt, Target Rp3,00 jt, Selasa lalu with its change, a 7-day line', async () => {
    const { run: r } = run();
    const out = await text(ring.OmzetCard({ run: r }));
    expect(out).toContain('Rp3,10 jt');
    expect(out).toContain('Target Rp3,00 jt');
    expect(out).toContain('Selasa lalu, 10 Nov');
    expect(out).toContain('Rp2,80 jt');
    expect(out).toContain('+10,7%');
    expect(document.querySelector('svg path')).not.toBeNull();
    // Yesterday and the Tuesday before, each split by depot, the month's target, and seven plain days.
    expect(calls.filter((c) => c.path === P && c.query.get('metric') === 'P-01' && !c.query.get('split'))).toHaveLength(7);
  });

  it('pesanan: P-04 against T-03 with the depot median', async () => {
    const { run: r } = run();
    const out = await text(ring.PesananCard({ run: r }));
    expect(out).toContain('310 pesanan');
    expect(out).toContain('Target 300 pesanan');
    expect(out).toContain('Median depot');
    expect(out).toContain('100 pesanan per depot');
    expect(calls.some((c) => c.path === T && c.query.get('metric') === 'T-03')).toBe(true);
  });

  it('galon: against T-02, last Tuesday, and the same date last year over the depots both days have', async () => {
    const { run: r } = run();
    const out = await text(ring.GalonCard({ run: r }));
    expect(out).toContain('3.100 galon');
    expect(out).toContain('17 Nov 2025, depot sebanding');
    expect(calls.some((c) => c.path.endsWith('/gallons') && c.query.get('date') === '2025-11-17' && c.query.get('split') === 'depot')).toBe(true);
  });

  it('pelanggan baru is yesterday, angka sementara, with one 7-day range call and last month official from the 8th', async () => {
    const { run: r } = run();
    const out = await text(ring.PelangganCard({ run: r }));
    expect(out).toContain('Berapa pelanggan baru kemarin?');
    expect(out).toContain('(angka sementara)');
    expect(out).toContain('21 orang');
    // The fake answers 21 for every call: the range is divided by 7 once.
    expect(out).toContain('Rata-rata 7 hari');
    expect(out).toContain('3 orang');
    expect(out).toContain('Bulan lalu (resmi)');
    expect(out).toContain('Belum lengkap, 3 dari 4 depot');
    const c01 = calls.filter((c) => c.path === C).map((c) => [c.query.get('period'), c.query.get('date'), c.query.get('from'), c.query.get('to')]);
    expect(c01).toEqual(expect.arrayContaining([['day', '2026-11-17', null, null], [null, null, '2026-11-11', '2026-11-17'], ['month', '2026-10-31', null, null]]));
    expect(c01).toHaveLength(3);
  });

  it('before the 8th the official month is its status, not a number, and is not even asked', async () => {
    vi.setSystemTime(Date.parse('2026-11-05T02:30:00Z'));
    const { run: r } = run();
    const out = await text(ring.PelangganCard({ run: r }));
    expect(out).toContain('belum resmi');
    expect(out).toContain('dijawab mulai tanggal 8');
    expect(calls.filter((c) => c.path === C && c.query.get('period') === 'month')).toHaveLength(0);
  });

  it('a held (1 or 2 people) answer stays ditahan, in the card and in the 7-day row', async () => {
    serve({ [C]: () => ({ body: envelope({ metricId: 'C-01', unit: 'orang', status: 'ditahan', reason: 'kurang dari 3' }) }) });
    const { run: r } = run();
    const out = await text(ring.PelangganCard({ run: r }));
    expect(out).toContain('Disembunyikan demi privasi');
    expect(out).not.toContain('21 orang');
  });

  it('omzet: an ACARA note replaces that depot-day by the median of its 4 same weekdays ("Tanpa lonjakan acara")', async () => {
    db.notes = [{ date: '2026-11-17', depotId: D2, kind: 'ACARA', text: 'Bazar' }];
    const { run: r } = run();
    const out = await text(ring.OmzetCard({ run: r }));
    // 3,10 jt - 1,30 jt (Bintara) + 0,70 jt (its usual) = 2,50 jt, 83% of the Rp3,00 jt target.
    expect(out).toContain('Tanpa lonjakan acara');
    expect(out).toContain('Rp2,50 jt');
    expect(out).toContain('83% target');
  });

  it('omzet: no ACARA note, no adjusted row; a PROMO note does not count; unreadable notes adjust nothing', async () => {
    const a = await text(ring.OmzetCard({ run: run().run }));
    expect(a).not.toContain('Tanpa lonjakan acara');
    db.notes = [{ date: '2026-11-17', depotId: D2, kind: 'PROMO', text: 'Promo' }];
    expect(await text(ring.OmzetCard({ run: run().run }))).not.toContain('Tanpa lonjakan acara');
    db.notes = [{ date: '2026-11-17', depotId: D2, kind: 'ACARA', text: 'Bazar' }];
    db.down = true;
    expect(await text(ring.OmzetCard({ run: run().run }))).not.toContain('Tanpa lonjakan acara');
  });

  it('the chart: one bucket=day call for the month and its 4 weeks back, the notes on it, the link for a writer', async () => {
    db.notes = [{ date: '2026-11-11', depotId: null, kind: 'PROMO', text: 'Promo 11.11' }];
    const { run: r, s } = run();
    const out = await text(ring.ChartBlock({ run: r, session: s as never }));
    expect(out).toContain('Bagaimana omzet harian November 2026 dibanding target?');
    expect(out).toContain('Promo 11.11');
    expect(out).toContain('18 Nov belum lengkap');
    expect(document.querySelector('a[href="/ringkasan/catatan"]')?.textContent).toBe('Catatan grafik');
    const series = calls.filter((c) => c.query.get('bucket') === 'day');
    expect(series.map((c) => [c.query.get('metric'), c.query.get('from'), c.query.get('to'), c.query.get('split')])).toEqual([['P-01', '2026-10-20', '2026-11-18', 'depot']]);
  });

  it('the chart says it could not read the notes, and still draws', async () => {
    db.down = true;
    const { run: r, s } = run();
    const out = await text(ring.ChartBlock({ run: r, session: s as never }));
    expect(out).toContain('Catatan grafik belum bisa dibaca');
    expect(out).toContain('18 Nov belum lengkap');
  });

  it('the chart is its own state when the series cannot be read', async () => {
    serve({ [P]: (q) => (q.get('bucket') ? { status: 503, body: {} } : money(q)) });
    const { run: r, s } = run();
    expect(await text(ring.ChartBlock({ run: r, session: s as never }))).toContain('Gagal dimuat, bukan nol');
  });

  it('the 14-day trend: one line per depot; an unclosed day is "belum lengkap", a late depot says 0 transaksi', async () => {
    const { run: r } = run();
    const out = await text(ring.TrendBlock({ run: r }));
    expect(out).toContain('Bagaimana tren tiap depot 14 hari terakhir?');
    expect(out).toContain('Depot Galaxy');
    expect(out).toContain('kemarin belum lengkap');
    expect(out).toContain('0 transaksi hari ini s.d. 09.30');
    expect(out).toContain('Pita biru: 90 s.d. 110% target');
  });

  it('the league leaves out a depot that has not closed yesterday, and says so', async () => {
    const { run: r } = run();
    const out = await text(ring.RankBlock({ run: r }));
    expect(out).toContain('Depot Jatiasih tidak diperingkat karena data belum lengkap.');
  });

  it('a depot HYDROMART leaves out of the day status (closed, idle that day) is not counted, ranked or drawn', async () => {
    const without = (id: string): Route => (q) => {
      // HYDROMART's split names every depot in scope, with 0 for one that sold nothing.
      if (q.get('metric') === 'P-01' && q.get('split') && !q.get('bucket')) return { body: split('P-01', q.get('date') as string, { ...(q.get('date') === '2026-11-17' ? YEST : BASE), [D3]: 0 }) };
      const r = money(q) as { body: { value: { byDepot: { depotId: string }[] } } };
      if (q.get('metric') !== 'D-01') return r;
      return { body: { ...r.body, value: { byDepot: r.body.value.byDepot.filter((d) => d.depotId !== id) } } };
    };
    // D3 had no omzet on 17 Nov; give it the target the others have, so a wrong count also shows in the percentage.
    const targets: Route = (q) => ({ body: envelope({ metricId: q.get('metric') as string, unit: 'Rp', value: { target: 120_000_000, byDepot: DEPOTS.map((d) => ({ depotId: d.depotId, target: 30_000_000 })) } }) });
    const chart = () => {
      const { run: r, s } = run();
      return text(ring.ChartBlock({ run: r, session: s as never }));
    };
    serve({ [P]: without('none'), [T]: targets });
    expect(await chart()).toContain('target Rp4,0 jt per hari');
    expect(await text(ring.SentenceBlock({ run: run().run }))).toContain('78% dari target Rp4,00 jt (4 depot)');
    serve({ [P]: without(D3), [T]: targets });
    expect(await text(ring.SentenceBlock({ run: run().run }))).toContain('103% dari target Rp3,00 jt (3 depot)');
    expect(await text(ring.OmzetCard({ run: run().run }))).toContain('Target Rp3,00 jt');
    expect(await chart()).toContain('target Rp3,0 jt per hari');
    const byDepot = new Map([[D1, 30], [D2, 20], [D3, null]]);
    expect(targetOf({ byDepot }, [{ depotId: D1 }, { depotId: D2 }])).toBe(50);
    expect(targetOf({ byDepot }, [{ depotId: D1 }, { depotId: D3 }])).toBeNull();
    // Only closed depots in scope: no line at all, not the closed depots' target.
    expect(targetOf({ byDepot }, [])).toBe(0);
    // The median is over the open depots; the closed depot's own page still says its real 0.
    expect(await text(dp.OmzetCard({ run: run().run, id: D1 }))).toContain('Median depot sebandingRp1,15 jt');
    const own = await text(dp.OmzetCard({ run: run().run, id: D3 }));
    expect(own).not.toContain('tidak ada di jawaban kemarin');
    expect(own).toContain('Median depot sebandingRp1,00 jt');
    expect(await text(dp.SentenceBlock({ run: run().run, id: D3 }))).toContain('Omzet kemarin Rp0');
    serve({ [P]: without(D3), '/dashboard/api/v1/ai/read/gallons': (q) => ({ body: split('G-01', q.get('date') as string, { [D1]: 100, [D2]: 130, [D3]: 0 }) }) });
    const galon = await text(dp.GalonCard({ run: run().run, id: D3 }));
    expect(galon).not.toContain('tidak ada di jawaban kemarin');
    expect(galon).toContain('2 depot');
    expect(await text(dp.GalonCard({ run: run().run, id: D1 }))).toContain('1 depot');
    serve();
    expect(await text(ring.RankBlock({ run: run().run }))).toContain('Depot Galaxy');
    expect(await text(ring.TrendBlock({ run: run().run }))).toContain('Depot Galaxy');
    expect(await text(dep.RankBlock({ run: run().run, id: D2 }))).toContain('Depot Galaxy');
    serve({ [P]: without(D1), [T]: (q) => ({ body: envelope({ metricId: q.get('metric') as string, status: 'belum_ada', reason: 'Belum ada target bulan ini' }) }) });
    expect(await text(ring.SentenceBlock({ run: run().run }))).toContain('(3 depot)');
    serve({ [P]: without(D1) });
    expect(await text(ring.RankBlock({ run: run().run }))).not.toContain('Depot Galaxy');
    expect(await text(ring.TrendBlock({ run: run().run }))).not.toContain('Depot Galaxy');
    expect(await text(dep.RankBlock({ run: run().run, id: D2 }))).not.toContain('Depot Galaxy');
  });

  it('kas: tercatat and selisih from U-04 and U-05, the unexplained chip while a flag is open', async () => {
    db.flags = [flag()];
    const { run: r, s } = run();
    const out = await text(ring.KasCard({ run: r, session: s as never }));
    // Recorded: D1 400.000 + 200.000, the three others 100.000 each = 900.000; short 100.000 + 50.000.
    expect(out).toContain('Rp750.000');
    expect(out).toContain('Target Rp900.000 tercatat');
    expect(out).toContain('Rp150.000');
    expect(out).toContain('1 depot');
    expect(out).toContain('Ada selisih, belum dijelaskan');
    expect(calls.filter((c) => c.path === P && ['U-04', 'U-05'].includes(c.query.get('metric') as string) && c.query.get('split')).map((c) => c.query.get('date'))).toEqual(['2026-11-17', '2026-11-17']);
  });

  it('kas never says Lengkap for a shortfall: "Ada selisih" when no open flag covers it', async () => {
    const { run: r, s } = run();
    const out = await text(ring.KasCard({ run: r, session: s as never }));
    expect(out).toContain('Ada selisih');
    expect(out).not.toContain('belum dijelaskan');
    expect(out).not.toContain('Lengkap');
  });

  it('kas: only an open cash flag of yesterday, on a depot that is short, explains it', async () => {
    const chip = async (flags: unknown[]) => {
      db.flags = flags;
      const { run: r, s } = run();
      return (await text(ring.KasCard({ run: r, session: s as never }))).includes('Ada selisih, belum dijelaskan');
    };
    expect(await chip([flag({ period: '2026-11-17..2026-11-17' })])).toBe(true);
    expect(await chip([flag({ period: '2026-11' })])).toBe(true);
    expect(await chip([flag({ period: '2026-11-10..2026-11-12' })])).toBe(false); // another day
    expect(await chip([flag({ depotId: D2 })])).toBe(false); // a depot that is not short
    expect(await chip([flag({ rule: 'PAYMENT_AGE_8_PLUS' })])).toBe(false); // not a cash rule
    expect(await chip([flag({ depotId: null })])).toBe(true); // a whole-scope flag covers the network figure
  });

  it('the depot card needs a flag of this depot', async () => {
    const run1 = run();
    db.flags = [flag({ depotId: D2 })];
    expect(await text(dp.KasCard({ run: run1.run, session: run1.s as never, id: D1 }))).toContain('Ada selisih');
    expect(document.body.textContent).not.toContain('belum dijelaskan');
  });

  it.each([
    ['belum_ada', (q: URLSearchParams) => envelope({ metricId: q.get('metric') as string, status: 'belum_ada', reason: 'sumber pesanan tidak terbaca' }), 'sumber pesanan tidak terbaca'],
    ['ditahan', (q: URLSearchParams) => envelope({ metricId: q.get('metric') as string, status: 'ditahan', reason: 'ditahan demi privasi' }), 'Disembunyikan demi privasi'],
  ])('a %s answer is its own state in every card, never a number', async (_name, body, expected) => {
    serve({ [P]: (q) => ({ body: body(q) }) });
    const { run: r, s } = run();
    for (const block of [ring.OmzetCard({ run: r }), ring.PesananCard({ run: r }), ring.KasCard({ run: r, session: s as never })]) {
      const out = await text(block);
      expect(out).toContain(expected);
      expect(out).not.toMatch(/Rp0\b/);
    }
  });

  it('a 503 is "Gagal dimuat, bukan nol" and a 403 is ditolak with the group to ask for', async () => {
    serve({ [P]: () => ({ status: 503, body: {} }) });
    const { run: r } = run();
    expect(await text(ring.OmzetCard({ run: r }))).toContain('Gagal dimuat, bukan nol');
    serve({ [P]: () => ({ status: 403, body: {} }) });
    const other = run();
    const out = await text(ring.OmzetCard({ run: other.run }));
    expect(out).toContain('Akses ditolak untuk peran HEAD_OFFICE');
    expect(document.querySelector('a[href="/minta-akses?untuk=money"]')).not.toBeNull();
  });

  it('a 401 sends the browser round the sign-in', async () => {
    serve({ [P]: () => ({ status: 401, body: {} }) });
    await expect(ring.OmzetCard({ run: run().run })).rejects.toThrow('REDIRECT /masuk/ulang?next=%2F');
  });
});

describe('Ringkasan: the league against the daily target', () => {
  it('ranks by percent of the daily target and lists a depot without a target apart', async () => {
    const { run: r } = run();
    const out = await text(ring.RankBlock({ run: r }));
    expect(out).toContain('130%');
    expect(out).toContain('80%');
    expect(out).toContain('+Rp300.000');
    expect(out).toContain('Belum punya target, tidak diperingkat: Depot Kemang.');
    expect(out.indexOf('Depot Bintara')).toBeLessThan(out.indexOf('Depot Galaxy'));
  });

  it('is the target answer\'s state when the targets cannot be read', async () => {
    serve({ [T]: () => ({ status: 503, body: {} }) });
    const { run: r } = run();
    expect(await text(ring.RankBlock({ run: r }))).toContain('Gagal dimuat, bukan nol');
  });
});

describe('worseOf', () => {
  it('prefers hidden or denied over stale, so a held answer is not shown as merely old', () => {
    const stale = { state: 'stale', label: 'x' } as const;
    const hidden = { state: 'hidden' } as const;
    expect(worseOf(stale, hidden).state).toBe('hidden');
    expect(worseOf(hidden, stale).state).toBe('hidden');
    expect(worseOf({ state: 'normal' }, stale).state).toBe('stale');
  });
});

describe('the Asisten block', () => {
  it('is the state Mati, with no form, while the assistant key is not set', async () => {
    const out = await text(ring.AskBlock({ session }));
    expect(out).toContain('Mati');
    expect(out).toContain('Tanya AI belum dinyalakan');
    expect(document.querySelector('form')).toBeNull();
  });

  it('is a form for the supervisor assistant, as the signed-in person, with the depot in focus', async () => {
    await text(<AskView ready depot={D1} />);
    expect(document.querySelector('input[name="assistant"]')?.getAttribute('value')).toBe('supervisor');
    expect(document.querySelector('input[name="depot"]')?.getAttribute('value')).toBe(D1);
    expect(document.querySelector('input[name="text"]')?.getAttribute('maxlength')).toBe('500');
  });

  it('is not shown to a role the assistant is not for', async () => {
    expect(await text(ring.AskBlock({ session: { role: 'MARKETING' } }))).toBe('');
  });
});

describe('the page', () => {
  it('shows the title at once and every block as its loading state until it has read', async () => {
    const out = await text(RingkasanBody({ session }));
    expect(out).toContain('Ringkasan jaringan depot');
    expect(out).toContain('Sedang dimuat');
    expect(out).toContain('Apakah depot mencapai target kemarin?');
    expect(out).toContain('Depot mana yang di atas dan di bawah target?');
  });
});

describe('Depot', () => {
  it('names the depot, its code and its quality hold since when', async () => {
    db.hold = { status: 'ACTIVE', changedAt: new Date('2026-11-16T07:20:00Z') };
    const { run: r } = run();
    const out = await text(dp.HeaderBlock({ run: r, id: D2, webOrigin: ORIGIN }));
    expect(out).toContain('Depot Bintara');
    expect(out).toContain('D02.');
    expect(out).toContain('Quality hold sejak 16 Nov');
    db.hold = null;
    expect(await text(dp.HeaderBlock({ run: run().run, id: D2, webOrigin: ORIGIN }))).not.toContain('Quality hold');
  });

  it('shows no hold chip when the database does not answer', async () => {
    db.down = true;
    expect(await text(dp.HeaderBlock({ run: run().run, id: D2, webOrigin: ORIGIN }))).not.toContain('Quality hold');
  });

  it('writes its omzet against its own daily target', async () => {
    expect(await text(dp.SentenceBlock({ run: run().run, id: D2 }))).toContain('Omzet kemarin Rp1,30 jt, 130% dari target.');
  });

  it('says a depot with no number yesterday has none, not 0', async () => {
    const out = await text(dp.OmzetCard({ run: run().run, id: D3 }));
    expect(out).toContain('Depot ini tidak ada di jawaban kemarin. Ini bukan nol.');
    expect(out).not.toMatch(/Rp0\b/);
  });

  it('cards: omzet with the median of the other depots, galon, kas', async () => {
    const o = await text(dp.OmzetCard({ run: run().run, id: D2 }));
    expect(o).toContain('Rp1,30 jt');
    expect(o).toContain('130% dari target Rp1,00 jt');
    expect(o).toContain('Median depot sebanding');
    expect(o).toContain('Rp0,90 jt');
    expect(o).toContain('2 depot');
    const g = await text(dp.GalonCard({ run: run().run, id: D2 }));
    expect(g).toContain('1.300 galon');
    db.flags = [flag({ depotId: D1 })];
    const { run: r, s } = run();
    const k = await text(dp.KasCard({ run: r, session: s as never, id: D1 }));
    expect(k).toContain('Rp450.000');
    expect(k).toContain('Target Rp600.000 tercatat');
    expect(k).toContain('Ada selisih, belum dijelaskan');
    expect(k).toContain('Selisih 30 hari');
  });

  it('shows only the inbox items of this depot, and nothing when there are none', async () => {
    db.items = [item({ id: 'mine', title: 'Selisih kas depot ini', depotId: D1 }), item({ id: 'other', title: 'Punya depot lain', depotId: D2 })];
    const { run: r, s } = run();
    const out = await text(dep.DecideBlock({ run: r, session: s as never, id: D1, webOrigin: 'https://hd.example' }));
    expect(out).toContain('Selisih kas depot ini');
    expect(out).not.toContain('Punya depot lain');
    db.items = [];
    const again = run();
    expect(await text(dep.DecideBlock({ run: again.run, session: again.s as never, id: D1, webOrigin: 'https://hd.example' }))).toBe('');
  });

  it('ranks the network with this depot marked', async () => {
    const out = await text(dep.RankBlock({ run: run().run, id: D1 }));
    expect(out).toContain('Depot Galaxy (depot ini)');
    expect(out).toContain('80%');
  });

  it('is a denied state, not a crash, for a depot outside the scope or an id that is nothing, with the calls it needs', async () => {
    for (const id of ['99999999-9999-4999-8999-999999999999', 'bukan-id', '../../etc']) {
      const out = await text(DepotBody({ session: { ...session, sub: `staff-${(n += 1)}` }, id }));
      expect(out).toContain('Depot ini di luar cakupan Anda');
      expect(document.querySelector('a[href^="/minta-akses"]')?.getAttribute('href')).toBe('/minta-akses?untuk=scope');
    }
    expect(calls.filter((c) => c.path === SCOPE)).toHaveLength(1);
  });

  it('a depot in scope shows its frame at once with every block loading', async () => {
    const out = await text(DepotBody({ session: { ...session, sub: `staff-${(n += 1)}` }, id: D1 }));
    expect(out).toContain('Apakah depot ini mencapai target kemarin?');
    expect(out).toContain('Di mana posisi depot ini di jaringan?');
    expect(out).toContain('Sedang dimuat');
  });
});

// ---- AI-AK6b: stock, lab, quality hold, busiest hours, HYDROMART items, regular customers who stopped ----
const STOCK = '/dashboard/api/v1/ai/read/stock';
const ids = [D1, D2, D3, D4];
const HOLD_AT = '2026-11-16T07:20:00.000Z'; // 14.20 WIB on 16 Nov
const stockRoute: Route = (q) => {
  const metric = q.get('metric') as string;
  const period = { unit: 'day', from: '2026-11-18', to: '2026-11-18' };
  if (metric === 'S-01') {
    const byDepot = ids.map((depotId, i) => ({ depotId, items: [{ item: 'TUTUP', onHand: [180, 1450, 220, 900][i], available: 1 }] }));
    return { body: envelope({ metricId: metric, period, unit: 'unit, baris', value: { depots: 4, byDepot } }) };
  }
  if (metric === 'S-07') {
    const cover = [1.4, 6.3, 1.6, null];
    const byDepot = ids.map((depotId, i) => ({ depotId, code: `D0${i + 1}`, items: [{ item: 'TUTUP', onHand: 1, dailyUse: cover[i] === null ? 0 : 100, coverDays: cover[i], ...(cover[i] === null ? { reason: 'belum ada pemakaian' } : {}) }] }));
    return { body: envelope({ metricId: metric, period, unit: 'hari', value: { windowDays: 14, byDepot } }) };
  }
  if (metric === 'Q-01') {
    const t = (kind: string, takenOn: string | null, result: string | null, dueOn: string | null) => ({ kind, latest: takenOn ? { takenOn, resultOn: takenOn, result, labName: 'Lab Contoh' } : null, dueOn });
    const byDepot = [
      { depotId: D1, tests: [t('ECOLI', '2026-11-16', 'FAIL', '2026-11-24'), t('FISIK_MIKRO', '2026-10-24', 'PASS', '2026-11-23')] },
      { depotId: D2, tests: [t('FISIK_MIKRO', '2026-10-24', 'PASS', '2026-11-24')] },
      { depotId: D3, tests: [t('FISIK_MIKRO', '2026-11-10', 'PASS', '2026-12-10')] },
      { depotId: D4, tests: [t('FISIK_MIKRO', '2026-11-12', 'PASS', '2026-12-12')] },
    ];
    return { body: envelope({ metricId: metric, period, unit: 'depot x jenis uji', value: { byDepot } }) };
  }
  const byDepot = ids.map((depotId) => ({ depotId, hold: depotId === D1 ? { active: true, startedAt: HOLD_AT, reasonCode: 'LAB_FAIL', note: null } : { active: false } }));
  return { body: envelope({ metricId: 'Q-02', period, unit: 'depot', value: { byDepot } }) };
};
const heatGrid = Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (__, h) => (h >= 6 && h <= 21 ? (d + 1) * (h === 17 ? 40 : 4) : 0)));
const withP = (over: Route): Route => (q) => (['P-13', 'P-08'].includes(q.get('metric') as string) ? over(q) : money(q));
const hdItem = (over: object = {}) => ({ id: 'i1', title: 'Setujui uji lab ulang lebih cepat untuk Depot Galaxy?', amountRp: 1_800_000, requesterRole: 'HEAD_OFFICE', createdAt: '2026-11-17T09:40:00.000Z', depotId: D1, href: '/dashboard/approvals/i1', ...over });
const PENDING_ITEMS = { queues: [{ key: 'approvals', count: 2, oldestAt: '2026-11-17T09:40:00.000Z', href: '/dashboard/approvals', items: [hdItem(), hdItem({ id: 'i2', title: 'Pembelian tutup galon', amountRp: 2_100_000, requesterRole: 'PURCHASING', createdAt: '2026-11-18T01:10:00.000Z', depotId: D2, href: '/dashboard/approvals/i2' })] }] };

describe('AK-6b Ringkasan: heat grid, stock and lab, quality hold', () => {
  it('draws the heat grid from heatGallons, and says unreadable (not a grid of zeros) when it is null', async () => {
    serve({ [P]: withP(() => ({ body: envelope({ metricId: 'P-13', unit: 'pesanan, Rp', value: { heat: [], heatGallons: heatGrid, byWeekday: [], byArea: [], otherAreas: { orders: 0, revenueIdr: 0 } } }) })) });
    const out = await text(ring.HeatBlock({ run: run().run }));
    expect(out).toContain('Jam berapa depot paling ramai?');
    expect(out).toContain('Rata-rata galon per jam, semua depot, 4 minggu terakhir.');
    expect(out).toContain('Lebih sepi');
    expect(document.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('paling ramai Min 17.00');
    expect(calls.find((c) => c.query.get('metric') === 'P-13')?.query.get('from')).toBe('2026-10-21');
    serve({ [P]: withP(() => ({ body: envelope({ metricId: 'P-13', value: { heatGallons: null } }) })) });
    const none = await text(ring.HeatBlock({ run: run().run }));
    expect(none).toContain('Ini bukan nol');
    expect(document.querySelector('[role="img"]')).toBeNull();
  });

  it('lists the tutup galon with the least cover (amber under 2 days), folds the rest, and the lab rows', async () => {
    serve({ [STOCK]: stockRoute, [APPROVALS]: () => ({ body: PENDING_ITEMS }) });
    const out = await text(ring.StockLabBlock({ run: run().run, session: session as never }));
    expect(out).toContain('Apakah stok dan uji lab aman?');
    expect(out).toContain('1,4 hari');
    expect(out).toContain('1,6 hari');
    expect(out).toContain('1 depot lainnya aman');
    expect(out).toContain('Gagal 16 Nov (coliform)');
    expect(out).toContain('Jatuh tempo 23 Nov, 5 hari lagi');
    expect(out).toContain('Jatuh tempo 24 Nov, 6 hari lagi');
    expect(out).toContain('2 depot lainnya');
    expect(out).toContain('Jatuh tempo berikutnya Des 2026');
    expect(document.querySelectorAll('.text-attention-text').length).toBeGreaterThanOrEqual(2);
    // S-01 and S-07 are about now: no period is sent.
    expect(calls.find((c) => c.query.get('metric') === 'S-01')?.query.get('split')).toBe('depot');
  });

  it('keeps S-07\'s reason when a depot has no use yet, and says a stock it could not read is not zero', async () => {
    serve({ [STOCK]: (q) => (q.get('metric') === 'S-01' ? { status: 500 } : stockRoute(q)) });
    const out = await text(ring.StockLabBlock({ run: run().run, session: session as never }));
    // S-01 down: S-07 still carries the stock and cover.
    expect(out).toContain('1,4 hari');
    serve({ [STOCK]: () => ({ status: 500 }) });
    expect(await text(ring.StockLabBlock({ run: run().run, session: session as never }))).toContain('Gagal dimuat, bukan nol');
  });

  it('puts "quality hold" under the bar of the held depot and in its 14-day tile; a depot without a hold has neither', async () => {
    serve({ [STOCK]: stockRoute });
    expect(await text(ring.RankBlock({ run: run().run }))).toContain('quality hold');
    const trend = await text(ring.TrendBlock({ run: run().run }));
    expect(trend).toContain('quality hold sejak 16 Nov');
    expect(trend.match(/quality hold sejak/g)).toHaveLength(1);
    serve({ [STOCK]: (q) => (q.get('metric') === 'Q-02' ? { status: 500 } : stockRoute(q)) });
    expect(await text(ring.RankBlock({ run: run().run }))).not.toContain('quality hold');
  });
});

describe('AK-6b HYDROMART items', () => {
  it('shows each item with its title, amount, requester role and one "Setujui di HYDROMART" button to the item', async () => {
    serve({ [APPROVALS]: () => ({ body: PENDING_ITEMS }) });
    const { run: r, s } = run();
    const out = await text(ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    expect(out).toContain('Setujui uji lab ulang lebih cepat untuk Depot Galaxy?');
    expect(out).toContain('Biaya Rp1,80 jt.');
    expect(out).toContain('Diajukan HQ Operasional, 17 Nov 16.40 WIB');
    const hrefs = [...document.querySelectorAll('a')].filter((a) => a.textContent === 'Setujui di HYDROMART').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([`${ORIGIN}/dashboard/approvals/i1`, `${ORIGIN}/dashboard/approvals/i2`]);
    expect(calls.find((c) => c.path === APPROVALS)?.query.get('items')).toBe('10');
  });

  it('a queue without items (an older holder) stays one row of its own, and nothing breaks', async () => {
    serve();
    const { run: r, s } = run();
    const out = await text(ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    expect(out).toContain('3 permintaan perubahan harga');
  });
});

describe('AK-6b depot page', () => {
  const stopped = (rows: object[], extra: object = {}) => ({ body: envelope({ metricId: 'C-11', unit: 'orang, galon per minggu', value: { since: '2026-11-16', sinceReason: 'hold', people: rows.length, gallonsPerWeekLost: 29, rows, ...extra } }) });
  const row = (i: number, before: number, after: number) => ({ label: `Pelanggan rutin 0${i}`, ordersPerWeekBefore: 1.5, gallonsPerWeekBefore: before, gallonsPerWeekSince: after, lastOrderOn: '2026-11-14' });

  it('the header, the 14-day sentence, the online card and the decisions follow Q-02, not the AI web record', async () => {
    db.hold = { status: 'NONE', changedAt: new Date(HOLD_AT) };
    const p08 = withP(() => ({ body: envelope({ metricId: 'P-08', value: { total: {}, byDepot: ids.map((depotId) => ({ depotId, value: { app: { orders: 0, revenueIdr: 0 }, counter: { orders: 5, revenueIdr: 100_000 } } })) } }) }));
    serve({ [STOCK]: stockRoute, [P]: p08, [APPROVALS]: () => ({ body: PENDING_ITEMS }) });
    const { run: r, s } = run();
    expect(await text(dp.HeaderBlock({ run: r, id: D1, webOrigin: ORIGIN }))).toContain('Quality hold sejak 16 Nov');
    expect(await text(dp.SentenceBlock({ run: r, id: D1 }))).toContain('karena pesanan online berhenti sejak quality hold.');
    const online = await text(dp.OnlineCard({ run: r, id: D1 }));
    expect(online).toContain('Belum ada data, bukan nol');
    expect(online).toContain('Layanan pesanan online depot ini dihentikan sejak 16 Nov 14.20 karena quality hold.');
    const decide = await text(dep.DecideBlock({ run: r, session: s as never, id: D1, webOrigin: ORIGIN }));
    expect(decide).toContain('Setujui uji lab ulang');
    expect(decide).not.toContain('Pembelian tutup galon');
    expect(decide).toContain('Penjualan langsung di depot tetap berjalan selama quality hold');
    expect(decide).not.toContain('Buka SOP quality hold');
    vi.stubEnv('QUALITY_HOLD_SOP_URL', 'https://sop.example.test/hold');
    const again = run();
    expect(await text(dep.DecideBlock({ run: again.run, session: again.s as never, id: D1, webOrigin: ORIGIN }))).toContain('Buka SOP quality hold');
    vi.unstubAllEnvs();
  });

  it('without a hold: the online card keeps its number, and there is no hold sentence or note', async () => {
    db.hold = null;
    serve({ [STOCK]: stockRoute });
    const { run: r } = run();
    expect(await text(dp.HeaderBlock({ run: r, id: D2, webOrigin: ORIGIN }))).not.toContain('Quality hold');
    expect(await text(dp.SentenceBlock({ run: r, id: D2 }))).not.toContain('quality hold');
    expect(await text(dep.RankBlock({ run: r, id: D2 }))).not.toContain('quality hold');
  });

  it('falls back to the AI web hold record only while Q-02 cannot be read', async () => {
    db.hold = { status: 'ACTIVE', changedAt: new Date(HOLD_AT) };
    serve({ [STOCK]: () => ({ status: 500 }) });
    expect(await text(dp.HeaderBlock({ run: run().run, id: D1, webOrigin: ORIGIN }))).toContain('Quality hold sejak 16 Nov');
    serve({ [STOCK]: stockRoute });
    db.hold = { status: 'ACTIVE', changedAt: new Date(HOLD_AT) };
    expect(await text(dp.HeaderBlock({ run: run().run, id: D2, webOrigin: ORIGIN }))).not.toContain('Quality hold');
  });

  it('this depot\'s lab tests and stock, worded as the PDF', async () => {
    serve({ [STOCK]: stockRoute });
    const out = await text(dep.StockLabBlock({ run: run().run, id: D1 }));
    expect(out).toContain('Gagal: coliform terdeteksi');
    expect(out).toContain('Lab Contoh');
    expect(out).toContain('Tutup galon');
    expect(out).toContain('1,4 hari');
  });

  it('regular customers who stopped: labels and rates, never a name; reasons stay as the API says them', async () => {
    serve({ [C]: (q) => (q.get('metric') === 'C-11' ? stopped([row(1, 12, 0), row(2, 9, 0), row(3, 8, 2)]) : { body: envelope({ metricId: 'C-01', value: 1 }) }) });
    const out = await text(dep.StoppedBlock({ run: run().run, id: D1 }));
    expect(out).toContain('Pelanggan rutin mana yang berhenti membeli?');
    expect(out).toContain('Pelanggan rutin 01');
    expect(out).toContain('Galon per minggu, sebelum 16 Nov');
    expect(out).toContain('sejak quality hold');
    expect(out).toContain('Nama dan nomor hanya di HYDROMART');
    expect(calls.find((c) => c.query.get('metric') === 'C-11')?.query.get('depotId')).toBe(D1);
    serve({ [C]: () => ({ body: envelope({ metricId: 'C-11', status: 'belum_ada', reason: 'Hold baru 3 hari; pelanggan rutin dinilai setelah 7 hari.' }) }) });
    expect(await text(dep.StoppedBlock({ run: run().run, id: D1 }))).toContain('Hold baru 3 hari; pelanggan rutin dinilai setelah 7 hari.');
    serve({ [C]: () => stopped([], { people: 0, gallonsPerWeekLost: 0 }) });
    expect(await text(dep.StoppedBlock({ run: run().run, id: D1 }))).toContain('Tidak ada pelanggan rutin yang berhenti');
  });
});

describe('AK-6b: remembered, held and hostile answers', () => {
  /** One person reads once with the stock group up, then an hour later with it down: the second read is remembered. */
  async function later<T>(sub: string, first: (r: Run) => Promise<T>, second: (r: Run) => Promise<T>) {
    const mine = { ...session, sub };
    serve({ [STOCK]: stockRoute });
    await first(new Run(readerFor(mine).reader, Date.now(), mine.role, '/'));
    vi.setSystemTime(NOW + 3_600_000);
    serve({ [STOCK]: () => 'network' });
    return second(new Run(readerFor(mine).reader, Date.now(), mine.role, '/'));
  }

  it('a remembered Q-01, Q-02 and S-01 raise no amber and no hold', async () => {
    const mine = { ...session, sub: 'staff-mem1' };
    const read = (r: Run) => text(ring.StockLabBlock({ run: r, session: mine as never }));
    const out = await later('staff-mem1', read, read);
    expect(out).toContain('Gagal 16 Nov (coliform)');
    expect(out).toContain('1,4 hari');
    expect(out).toContain('basi 1 jam');
    expect(document.querySelectorAll('.text-attention-text')).toHaveLength(0);
  });

  it('a remembered Q-02 shows no hold chip and does not fall back to the AI web record', async () => {
    db.hold = { status: 'ACTIVE', changedAt: new Date(HOLD_AT) };
    const out = await later('staff-mem2', async (r) => text(dp.HeaderBlock({ run: r, id: D1, webOrigin: ORIGIN })), async (r) => text(dp.HeaderBlock({ run: r, id: D1, webOrigin: ORIGIN })));
    expect(out).not.toContain('Quality hold');
    db.hold = null;
  });

  it('Q-02, S-07 and C-11 held (ditahan) and Q-01 without data (belum_ada) say so and invent nothing', async () => {
    const held = (metricId: string, reason: string, status = 'ditahan') => ({ body: envelope({ metricId, status: status as never, reason }) });
    serve({ [STOCK]: (q) => (q.get('metric') === 'Q-02' ? held('Q-02', 'Ditahan.') : q.get('metric') === 'S-07' ? held('S-07', 'Cover ditahan.') : q.get('metric') === 'Q-01' ? held('Q-01', 'Belum ada uji lab.', 'belum_ada') : stockRoute(q)) });
    const out = await text(ring.StockLabBlock({ run: run().run, session: session as never }));
    expect(out).toContain('4 depot belum terbaca');
    expect(out).toContain('Belum ada uji lab.');
    expect(out).not.toContain('lainnya aman');
    expect(await text(dp.HeaderBlock({ run: run().run, id: D1, webOrigin: ORIGIN }))).not.toContain('Quality hold');
    serve({ [C]: () => ({ body: envelope({ metricId: 'C-11', status: 'ditahan', reason: 'kurang dari 3: kelompok sekecil ini tidak dijawab dengan angkanya.' }) }) });
    expect(await text(dep.StoppedBlock({ run: run().run, id: D1 }))).toContain('kurang dari 3');
  });

  it('opens an HYDROMART item only by a path on its own origin: //x, https://x, javascript: and a path without "/" are dropped', async () => {
    const bad = ['//evil.test/x', 'https://evil.test/x', 'javascript:alert(1)', 'dashboard/approvals/x'].map((href, i) => hdItem({ id: `h${i}`, title: `Item ${i}`, href }));
    serve({ [APPROVALS]: () => ({ body: { queues: [{ key: 'approvals', count: 4, oldestAt: '2026-11-17T09:40:00.000Z', href: '/dashboard/approvals', items: bad }] } }) });
    const { run: r, s } = run();
    const out = await text(ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }));
    expect([...document.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter((h) => h && !h.startsWith('/'))).toEqual([]);
    expect(out).not.toContain('Item 0');
  });

  it('the depot page leaves out an item with no depot', async () => {
    serve({ [APPROVALS]: () => ({ body: { queues: [{ key: 'approvals', count: 2, oldestAt: '2026-11-17T09:40:00.000Z', href: '/dashboard/approvals', items: [hdItem({ id: 'n1', title: 'Item tanpa depot', depotId: null }), hdItem({ id: 'n2', title: 'Item depot ini' })] }] } }) });
    const { run: r, s } = run();
    const out = await text(dep.DecideBlock({ run: r, session: s as never, id: D1, webOrigin: ORIGIN }));
    expect(out).toContain('Item depot ini');
    expect(out).not.toContain('Item tanpa depot');
  });

  it('the SOP button opens an https address only', async () => {
    db.hold = null;
    serve({ [STOCK]: stockRoute, [P]: withP(() => ({ body: envelope({ metricId: 'P-08', value: null }) })) });
    vi.stubEnv('QUALITY_HOLD_SOP_URL', 'http://sop.example.test/hold');
    const { run: r, s } = run();
    const out = await text(dep.DecideBlock({ run: r, session: s as never, id: D1, webOrigin: ORIGIN }));
    expect(out).toContain('Penjualan langsung di depot tetap berjalan selama quality hold');
    expect(out).not.toContain('Buka SOP quality hold');
    vi.unstubAllEnvs();
  });
});

describe('accessibility', () => {
  it('the blocks together have nothing axe-core reports', { timeout: 30_000 }, async () => {
    db.items = [item({ id: 'a', title: 'Satu' })];
    db.flags = [flag()];
    const { run: r, s } = run();
    const parts = [
      await ring.DecideBlock({ run: r, session: s as never, webOrigin: ORIGIN }),
      await ring.FollowUpBlock({ run: r, session: s as never, webOrigin: ORIGIN }),
      await ring.TodayBlock({ run: r }),
      await ring.OmzetCard({ run: r }),
      await ring.KasCard({ run: r, session: s as never }),
      await ring.RankBlock({ run: r }),
      <AskView key="ask" ready depot={D1} />,
    ];
    document.body.innerHTML = renderToStaticMarkup(<main><h1>Ringkasan jaringan depot</h1>{parts}</main>);
    document.title = 'Ringkasan | HYDROMART AI';
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
});
