// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { envelope, fakeApi, healthyRoutes, split, type Route, D1, D2, D3, D4, NOW, P, T } from '@/lib/read/test-api';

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

import { LigaBody } from './liga/liga-body';
import HomePage from './page';
import DepotPage from './depot/[id]/page';
import LigaPage from './liga/page';
import PageError from './error';
import { LeagueTable, LoadingFrame } from './screens';

const session = () => ({ sub: account, role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt-of-the-person' });
const LigaPageBody = () => LigaBody({ session: session() });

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
  it('reads omzet five times, its target, the scope and the day status once, and ranks every depot it can', async () => {
    healthy();
    const text = await html(LigaPageBody());
    expect(calls).toHaveLength(9);
    expect(text).toContain('3 depot diperingkat dari 4 depot');
    expect(text).toContain('dibanding biasanya');
    expect(text).toContain('Depot Kemang tidak diperingkat (tidak ada data kemarin)');
    expect(document.querySelector(`a[href="/depot/${D1}"]`)?.textContent).toBe('Depot Galaxy');
  });

  it('leaves out a depot the day status does not list (closed, idle that day)', async () => {
    const status = (ids: string[]): Record<string, Route> => ({
      [P]: (q) => {
        if (q.get('metric') !== 'D-01') return { body: split('P-01', q.get('date') as string, { [D1]: q.get('date') === '2026-11-17' ? 0 : 700_000, [D2]: 700_000 }) };
        return { body: envelope({ metricId: 'D-01', value: { byDepot: ids.map((depotId) => ({ depotId, code: null, dailyClosed: true, firstOrderAt: null, lastOrderAt: null, usualFirstOrderTime: null })) } }) };
      },
    });
    healthy(status([D1, D2]));
    expect(await html(LigaPageBody())).toContain('Depot Galaxy');
    healthy(status([D2]));
    const text = await html(LigaPageBody());
    expect(text).not.toContain('Depot Galaxy');
    expect(text).toContain('1 depot diperingkat dari 1 depot');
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
