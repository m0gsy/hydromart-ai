// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { envelope, fakeApi, healthyRoutes, APPROVALS, C, D1, D2, D3, D4, NOW, P, SCOPE } from '@/lib/read/test-api';

let account = 'staff-0';
vi.mock('@/lib/auth/session', () => ({
  requireSession: async () => ({ sub: account, role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt-of-the-person' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import Home from './page';
import DepotPage from './depot/[id]/page';
import LigaPage from './liga/page';
import MintaAksesPage from './minta-akses/page';
import PageLoading from './loading';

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
const idPage = (id: string) => DepotPage({ params: Promise.resolve({ id }) });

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
  it('reads what it says it reads: 19 calls, all with the person token, none from the browser', async () => {
    healthy();
    await html(Home());
    expect(calls).toHaveLength(19);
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

  it('sends the browser round the sign-in on a 401', async () => {
    healthy({ [SCOPE]: () => ({ status: 401, body: {} }) });
    await expect(Home()).rejects.toThrow('REDIRECT /masuk?next=%2F');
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
    expect(text).toContain('Basi: data per 09.30 WIB, 1 jam');
    // The numbers stay, the banner says what is down.
    expect(text).toContain('Omzet kemarin, Selasa 17 Nov, 78% dari biasanya.');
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

describe('Liga', () => {
  it('reads omzet five times and the scope once, and ranks every depot it can', async () => {
    healthy();
    const text = await html(LigaPage());
    expect(calls).toHaveLength(6);
    expect(text).toContain('3 depot diperingkat dari 4 depot');
    expect(text).toContain('Tidak ada target');
    expect(text).toContain('Depot Kemang tidak diperingkat (tidak ada data kemarin)');
    expect(document.querySelector(`a[href="/depot/${D1}"]`)?.textContent).toBe('Depot Galaxy');
  });

  it('has nothing axe-core reports', { timeout: 30_000 }, async () => {
    healthy();
    await html(LigaPage());
    document.title = 'Liga depot | HYDROMART AI';
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.target.join(' ')} ${v.nodes[0]?.html.slice(0, 200)}`)).toEqual([]);
  });
});

describe('Depot', () => {
  it('shows that depot with its own numbers from the split answers (16 calls)', async () => {
    healthy();
    const text = await html(idPage(D2));
    expect(calls).toHaveLength(16);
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
      expect(document.querySelector('a[href^="/minta-akses"]')).not.toBeNull();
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
  it('Minta akses says the request flow comes next, and stores nothing', async () => {
    serve({});
    expect(await html(MintaAksesPage())).toContain('Alur permintaan akses menyusul');
    expect(calls).toHaveLength(0);
  });

  it('while loading, a still frame says so (the Memuat state)', async () => {
    expect(await html(PageLoading())).toContain('Memuat data');
  });
});
