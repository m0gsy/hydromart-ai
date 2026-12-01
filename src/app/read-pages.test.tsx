// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { envelope, fakeApi, healthyRoutes, type Route, APPROVALS, C, D1, D2, D3, D4, NOW, P, SCOPE, T } from '@/lib/read/test-api';

let account = 'staff-0';
vi.mock('@/lib/auth/session', () => ({
  requireSession: async () => ({ sub: account, role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt-of-the-person' }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { DepotBody } from './depot/[id]/depot-body';
import { LigaBody } from './liga/liga-body';
import HomePage from './page';
import DepotPage from './depot/[id]/page';
import LigaPage from './liga/page';
import { RingkasanBody } from './ringkasan-body';
import PageError from './error';
import { LeagueTable, LoadingFrame } from './screens';

const session = () => ({ sub: account, role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt-of-the-person' });
const Home = () => RingkasanBody({ session: session() });
const LigaPageBody = () => LigaBody({ session: session() });

const G_ALL = '/dashboard/api/v1/ai/read/gallons';
const YESTERDAY = { [D1]: 80_000, [D2]: 130_000, [D4]: 100_000 }; // Kemang (D3) has no data yesterday
const BASE = { [D1]: 100_000, [D2]: 100_000, [D3]: 100_000, [D4]: 100_000 };

let n = 0;
let calls: ReturnType<typeof fakeApi>['calls'] = [];
function serve(routes: Parameters<typeof fakeApi>[0]) {
  const api = fakeApi(routes);
  calls = api.calls;
  vi.stubGlobal('fetch', api.impl);
}
const healthy = (extra = {}) => serve(healthyRoutes(YESTERDAY, BASE, extra));

async function html(page: Promise<React.ReactNode> | React.ReactNode): Promise<string> {
  const markup = renderToStaticMarkup(<>{await page}</>);
  document.body.innerHTML = markup;
  return document.body.textContent ?? '';
}
const idPage = (id: string) => DepotBody({ session: session(), id });

beforeAll(() => {
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = 'https://web.example.test';
  process.env.HYDROMART_API_URL = 'https://api.example.test';
  document.documentElement.lang = 'id';
});
beforeEach(() => {
  account = `staff-${(n += 1)}`;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Ringkasan', () => {
  it('reads what it says it reads: 20 calls, all with the person token, none from the browser', async () => {
    healthy();
    await html(Home());
    expect(calls).toHaveLength(21);
    expect(calls.every((c) => c.auth === 'Bearer jwt-of-the-person')).toBe(true);
    const paths = (p: string) => calls.filter((c) => c.path === p);
    expect(paths(SCOPE)).toHaveLength(1);
    expect(paths(APPROVALS)).toHaveLength(1);
    // Yesterday and the four same weekdays for each of the three metrics, plus today so far.
    const dates = paths(P)
      .filter((c) => c.query.get('metric') === 'P-01' && c.query.get('split'))
      .map((c) => c.query.get('date'));
    expect(dates.sort()).toEqual(['2026-10-20', '2026-10-27', '2026-11-03', '2026-11-10', '2026-11-17']);
    // People: only the last settled month, never a day.
    const people = paths(C);
    expect(people.map((c) => `${c.query.get('period')} ${c.query.get('date')}`)).toEqual(['month 2026-10-01']);
  });

  it('shows yesterday against its own usual, the league, approvals as links, and why a depot is left out', async () => {
    healthy();
    const text = await html(Home());
    expect(text).toContain('Selasa 17 Nov');
    expect(text).toContain('Apa yang perlu Anda putuskan hari ini?');
    expect(text).toContain('3 item perubahan harga');
    expect(text).toContain('Antrean calon mitra waralaba: belum lengkap');
    expect(document.querySelector('a[href="https://web.example.test/hq/pricing"]')).not.toBeNull();
    // 310 of 400 (usual) is 78%: the network, against itself.
    expect(text).toContain('Omzet kemarin, Selasa 17 Nov, 78% dari biasanya.');
    expect(text).toContain('Selasa lalu, 10 Nov');
    expect(text).toContain('Depot Bintara');
    expect(text).toContain('130%');
    expect(text).toContain('Depot Kemang tidak diperingkat (tidak ada data kemarin)');
    // Three ranked: all of them are in the top list, and the bottom panel says so.
    expect(text).toContain('Semua depot yang diperingkat sudah ada di daftar teratas');
    expect(text).toContain('21 orang');
    expect(text).toContain('Oktober 2026');
    expect(document.querySelector('a[href="/liga"]')).not.toBeNull();
    // No target anywhere.
    expect(text).not.toMatch(/dari target/);
  });

  it('writes a day that has not closed as belum lengkap (partial)', async () => {
    healthy();
    expect(await html(Home())).toContain('Belum lengkap: periode berjalan, data per 09.30 WIB');
  });

  it('writes belum_ada as kosong with its reason and ditahan as disembunyikan, never as 0', async () => {
    healthy({
      [P]: (q: URLSearchParams) =>
        q.get('split')
          ? { body: envelope({ metricId: 'P-01', status: 'belum_ada', reason: 'sumber pesanan tidak terbaca' }) }
          : { body: envelope({ metricId: 'P-01', value: 1_000_000, period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' } }) },
      [C]: () => ({
        body: envelope({ metricId: 'C-01', status: 'ditahan', reason: 'bulan berjalan belum ditutup', period: { unit: 'month', from: '2026-10-01', to: '2026-10-31' } }),
      }),
    });
    const text = await html(Home());
    expect(text).toContain('Belum ada data, bukan nol');
    expect(text).toContain('sumber pesanan tidak terbaca');
    expect(text).toContain('Disembunyikan demi privasi');
    expect(text).toContain('bulan berjalan belum ditutup');
    expect(text).not.toContain('Rp0');
  });

  it('writes a 403 as ditolak with the role and a link to ask for access', async () => {
    healthy({ [P]: () => ({ status: 403, body: {} }) });
    const text = await html(Home());
    expect(text).toContain('Akses ditolak untuk peran HEAD_OFFICE');
    const ask = document.querySelector('a[href^="/minta-akses"]');
    expect(ask?.textContent).toContain('Minta akses');
  });

  it('asks for the group each card read, and for none when the approval rights of hydromart-digital said no', async () => {
    const asked = async (path: string) => {
      account = `staff-${(n += 1)}`; // the reader remembers answers per account
      healthy({ [path]: () => ({ status: 403, body: {} }) });
      await html(Home());
      return [...new Set([...document.querySelectorAll('a[href^="/minta-akses"]')].map((a) => a.getAttribute('href')))];
    };
    expect(await asked(P)).toEqual(['/minta-akses?untuk=money']);
    expect(await asked(G_ALL)).toEqual(['/minta-akses?untuk=gallons']);
    expect(await asked(C)).toEqual(['/minta-akses?untuk=customers']);
    // The pending-approvals card is hydromart's own permission, not an AI legal entity grant.
    expect(await asked(APPROVALS)).toEqual([]);
    expect(document.body.textContent).toContain('tidak boleh membaca persetujuan yang menunggu Anda.');
    expect(document.body.textContent).not.toContain('Minta akses');
  });

  it('sends the browser round the sign-in on a 401', async () => {
    healthy({ [SCOPE]: () => ({ status: 401, body: {} }) });
    await expect(Home()).rejects.toThrow('REDIRECT /masuk/ulang?next=%2F');
  });

  it('with the API down and nothing remembered: a banner and kosong, no number', async () => {
    serve({ [P]: () => ({ status: 503, body: {} }), [SCOPE]: () => ({ status: 503, body: {} }), [APPROVALS]: () => ({ status: 503, body: {} }), [C]: () => ({ status: 503, body: {} }), [G_ALL]: () => ({ status: 503, body: {} }) });
    const text = await html(Home());
    expect(text).toContain('Mode gangguan');
    expect(text).toContain('Gagal dimuat, bukan nol');
    expect(text).not.toContain('Rp0');
    expect(text).not.toContain('Omzet kemarin, Selasa 17 Nov,');
  });

  it('with the API down after a good read: the last answers, marked basi with their time', async () => {
    healthy();
    await html(Home());
    vi.setSystemTime(NOW + 3_600_000);
    serve({ [P]: () => 'network', [SCOPE]: () => 'network', [APPROVALS]: () => 'network', [C]: () => 'network', [G_ALL]: () => 'network' });
    const text = await html(Home());
    expect(text).toContain('Mode gangguan');
    expect(text).toContain('Data per 09.30 WIB, basi 1 jam');
    // The numbers stay, marked basi; the headline is not built from them.
    expect(text).not.toContain('Omzet kemarin, Selasa 17 Nov,');
    expect(text).toContain('Ringkasan kemarin, Selasa 17 Nov.');
    expect(text).toContain('Rp310.000');
    expect(text).toContain('omzet (P-01)');
  });

  it('has nothing axe-core reports', { timeout: 30_000 }, async () => {
    healthy();
    await html(Home());
    document.title = 'Ringkasan | HYDROMART AI';
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.html.slice(0, 200)}`)).toEqual([]);
  });
});

describe('fewer calls', () => {
  it('a tour of Ringkasan, Liga and Depot reads the ended days once; a repeat reads only today, the target and approvals', async () => {
    healthy();
    await html(Home());
    expect(calls).toHaveLength(21);
    await html(LigaPageBody());
    await html(idPage(D2));
    // The running month's target is not a settled answer: each page asks for it again.
    expect(calls).toHaveLength(24);
    await html(Home());
    expect(calls).toHaveLength(28);
    expect(calls.slice(24).map((c) => c.path).filter((p) => !p.includes('/crm/')).sort()).toEqual([P, T, APPROVALS]);
  });

  it('a depot id that is not a UUID makes no call, and one outside the scope only the scope call', async () => {
    healthy();
    await html(idPage('bukan-id'));
    expect(calls).toHaveLength(0);
    await html(idPage('99999999-9999-4999-8999-999999999999'));
    expect(calls.map((c) => c.path)).toEqual([SCOPE]);
  });
});

describe('trouble', () => {
  it('a 429 is worded as too many requests, and the banner belongs to that load only', async () => {
    const limited = { status: 429, body: {} };
    serve({ [P]: () => limited, [SCOPE]: () => limited, [APPROVALS]: () => limited, [C]: () => limited, [G_ALL]: () => limited });
    const text = await html(Home());
    expect(text).toContain('terlalu banyak permintaan, coba lagi sebentar');
    expect(text).not.toContain('tidak menjawab');
    account = 'staff-other';
    healthy();
    expect(await html(Home())).not.toContain('Mode gangguan');
  });

  it('an answer with a malformed depot list is a trouble, not a crash', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    healthy({ [SCOPE]: () => ({ body: { ...envelope({ metricId: 'meta.scope', unit: 'depot' }), depots: [{ depotId: 7 }] } }) });
    const text = await html(Home());
    expect(text).toContain('Mode gangguan');
    expect(text).toContain('menjawab dengan bentuk yang tidak terbaca');
    warn.mockRestore();
  });

  it('a malformed approvals list is a trouble too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    healthy({ [APPROVALS]: () => ({ body: { queues: [{ key: 'leave', href: '/x', count: 1, oldestAt: 'nonsense' }] } }) });
    expect(await html(Home())).toContain('Mode gangguan');
    warn.mockRestore();
  });
});

describe('LeagueTable', () => {
  it('links only depot ids that are UUIDs', () => {
    const row = { depotId: 'x"><b>', name: 'Aneh', value: 1, avg: 1, days: 4, pct: 100, basis: 'usual' as const, targetPct: null, why: null, rank: 1 };
    document.body.innerHTML = renderToStaticMarkup(<LeagueTable rows={[row, { ...row, depotId: D1, name: 'Baik' }]} />);
    const hrefs = [...document.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs.every((h) => h === `/depot/${D1}`)).toBe(true);
    expect(document.body.textContent).toContain('Aneh');
  });
});

describe('Liga', () => {
  it('reads omzet five times, its target and the scope once, and ranks every depot it can', async () => {
    healthy();
    const text = await html(LigaPageBody());
    expect(calls).toHaveLength(8);
    expect(text).toContain('3 depot diperingkat dari 4 depot');
    expect(text).toContain('dibanding biasanya');
    expect(text).toContain('Depot Kemang tidak diperingkat (tidak ada data kemarin)');
    expect(document.querySelector(`a[href="/depot/${D1}"]`)?.textContent).toBe('Depot Galaxy');
  });

  const withTargets = (byDepot: Record<string, number | null>): Record<string, Route> => ({
    [T]: () => ({
      body: envelope({
        metricId: 'T-01',
        period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' },
        value: { target: null, actual: 0, pct: null, byDepot: Object.entries(byDepot).map(([depotId, pct]) => ({ depotId, target: pct === null ? null : 1, actual: 0, pct })) },
      }),
    }),
  });

  it('ranks a depot with a target on its pace (09.30 on the 18th: 17.4 of 30 days gone), the others on usual', async () => {
    // Alfa: 29% of target by 58% of the month = 50% of the pace; Bintara has no target: 130% of usual.
    healthy(withTargets({ [D1]: 29, [D2]: null }));
    const text = await html(LigaPageBody());
    expect(calls.filter((c) => c.path === T).map((c) => [c.query.get('metric'), c.query.get('period'), c.query.get('date'), c.query.get('split')])).toEqual([
      ['T-01', 'month', '2026-11-17', 'depot'],
    ]);
    expect(text).toContain('50% dari target (laju; 29% dari target bulan ini)');
    expect(text).toContain('130%');
    expect(text).not.toContain('Target bulan ini belum bisa dibaca');
    const ranks = [...document.querySelectorAll('tbody tr')].map((tr) => [tr.querySelector('td, th')?.textContent, tr.textContent]);
    expect(ranks[0]?.[0]).toBe('Depot Bintara');
  });

  it('falls back to usual, with no notice, while the month is under three full days old or when no target is set', async () => {
    vi.setSystemTime(Date.parse('2026-11-03T02:30:00Z'));
    healthy(withTargets({ [D1]: 29 }));
    let text = await html(LigaPageBody());
    expect(text).not.toContain('dari target (laju;');
    expect(text).not.toContain('Target bulan ini belum bisa dibaca');
    healthy({ [T]: () => ({ body: envelope({ metricId: 'T-01', status: 'belum_ada', reason: 'Belum ada target bulan ini', value: null }) }) });
    vi.setSystemTime(NOW);
    text = await html(LigaPageBody());
    expect(text).not.toContain('dari target (laju;');
    expect(text).not.toContain('Target bulan ini belum bisa dibaca');
  });

  it('a closed month (today is the 1st) counts whole: its percent of target is the pace', async () => {
    vi.setSystemTime(Date.parse('2026-12-01T02:30:00Z'));
    healthy(withTargets({ [D1]: 87 }));
    const text = await html(LigaPageBody());
    expect(text).toContain('87% dari target (laju; 87% dari target bulan ini)');
    expect(calls.find((c) => c.path === T)?.query.get('date')).toBe('2026-11-30');
  });

  it('a remembered target answer for the running month does not drive the pace: usual, and the notice', async () => {
    healthy(withTargets({ [D1]: 29 }));
    // The first load drives the pace; with the guard removed the replayed answer would too (checked by hand: this test fails then).
    expect(await html(LigaPageBody())).toContain('dari target (laju; 29% dari target bulan ini)');
    healthy({ [T]: () => ({ status: 503, body: {} }) });
    const text = await html(LigaPageBody());
    expect(text).toContain('Target bulan ini belum bisa dibaca, jadi semua depot dibandingkan dengan biasanya.');
    expect(text).not.toContain('dari target (laju;');
  });

  it('falls back to usual for every depot, and says so, when the target call fails', async () => {
    healthy({ [T]: () => ({ status: 503, body: {} }) });
    const text = await html(LigaPageBody());
    expect(text).toContain('Target bulan ini belum bisa dibaca, jadi semua depot dibandingkan dengan biasanya.');
    expect(text).not.toContain('dari target (laju;');
    expect(text).toContain('3 depot diperingkat dari 4 depot');
  });

  it('has nothing axe-core reports', { timeout: 30_000 }, async () => {
    healthy();
    await html(LigaPageBody());
    document.title = 'Liga depot | HYDROMART AI';
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.html.slice(0, 200)}`)).toEqual([]);
  });
});

describe('Depot', () => {
  it('shows that depot with its own numbers from the split answers (17 calls)', async () => {
    healthy();
    const text = await html(idPage(D2));
    expect(calls).toHaveLength(17);
    expect(text).toContain('Depot Bintara: omzet kemarin 130% dari biasanya.');
    expect(text).toContain('Rp130.000');
    expect(text).toContain('Peringkat 1 dari 3 depot');
    expect(text).toContain('D02');
  });

  it('says a depot with no number yesterday has none, not 0', async () => {
    healthy();
    const text = await html(idPage(D3));
    expect(text).toContain('omzet kemarin belum bisa dibandingkan.');
    expect(text).toContain('Depot ini tidak ada di jawaban kemarin. Ini bukan nol.');
    expect(text).toContain('Depot ini tidak diperingkat (tidak ada data kemarin)');
  });

  it('is a denied state, not a crash, for a depot outside the scope or an id that is nothing', async () => {
    healthy();
    for (const id of ['99999999-9999-4999-8999-999999999999', 'bukan-id', '../../etc']) {
      const text = await html(idPage(id));
      expect(text).toContain('Depot ini di luar cakupan Anda');
      expect(document.querySelector('a[href^="/minta-akses"]')?.getAttribute('href')).toBe('/minta-akses?untuk=scope');
    }
  });

  it('has nothing axe-core reports', { timeout: 30_000 }, async () => {
    healthy();
    await html(idPage(D1));
    document.title = 'Depot | HYDROMART AI';
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.html.slice(0, 200)}`)).toEqual([]);
  });
});

describe('the other two pages', () => {
  it('a page that fails to load says so in plain words, with no details and a way to retry', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = await html(<PageError error={Object.assign(new Error('secret detail'), { digest: 'd1' })} reset={() => {}} />);
    expect(text).toContain('Halaman ini gagal dimuat.');
    expect(text).toContain('Muat lagi');
    expect(text).not.toContain('secret detail');
    log.mockRestore();
  });


  it('while loading, a still frame says so (the Memuat state)', async () => {
    const text = await html(LoadingFrame());
    expect(text).toContain('Memuat data');
    expect(document.querySelector('h1')?.textContent).toBe('Memuat');
  });
});

describe('the session comes before anything streams or loads', () => {
  it('a signed-out request is a redirect from every read page, with no read of the API', async () => {
    healthy();
    vi.resetModules();
    const session = await import('@/lib/auth/session');
    const spy = vi.spyOn(session, 'requireSession').mockImplementation(async (here: string) => {
      throw new Error(`REDIRECT /masuk?next=${encodeURIComponent(here)}`);
    });
    await expect(HomePage()).rejects.toThrow('REDIRECT /masuk?next=%2F');
    await expect(LigaPage()).rejects.toThrow('REDIRECT /masuk?next=%2Fliga');
    await expect(DepotPage({ params: Promise.resolve({ id: D1 }) })).rejects.toThrow('REDIRECT');
    expect(calls).toHaveLength(0);
    spy.mockRestore();
  });
});
