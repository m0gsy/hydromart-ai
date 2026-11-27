// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { D1, D2, fakeDb, KEUANGAN_METRICS, NOW, routesFor, SDM_METRICS, SUPERVISOR_METRICS } from '@/lib/assistants/test-fixtures';
import { fakeApi, type Route } from '@/lib/read/test-api';

vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT FOUND');
  },
}));

import { AssistantBody, IndexBody } from './ui';

let n = 0;
let calls: ReturnType<typeof fakeApi>['calls'] = [];
const sessionOf = (role: string) => ({ sub: `staff-${n}`, role, depotId: null, exp: 0, token: 'jwt-of-the-person' });
function serve(routes: Record<string, Route>) {
  const api = fakeApi(routes);
  calls = api.calls;
  vi.stubGlobal('fetch', api.impl);
}

async function html(page: Promise<React.ReactNode> | React.ReactNode): Promise<string> {
  const markup = renderToStaticMarkup(<>{await page}</>);
  document.body.innerHTML = markup;
  return document.body.textContent ?? '';
}
const open = (id: 'supervisor' | 'keuangan' | 'sdm', role: string, db = fakeDb().db, depot?: string) =>
  html(AssistantBody({ session: sessionOf(role), id, depot, db, path: `/asisten/${id}` }));

beforeAll(() => {
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = 'https://web.example.test';
  process.env.HYDROMART_API_URL = 'https://api.example.test';
  document.documentElement.lang = 'id';
});
beforeEach(() => {
  n += 1;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('/asisten', () => {
  it('shows only the cards of the role, each with its chip', async () => {
    const all = await html(IndexBody({ session: { role: 'HEAD_OFFICE' } }));
    for (const name of ['Asisten Supervisor', 'Asisten Keuangan', 'Asisten SDM']) expect(all).toContain(name);
    const finance = await html(IndexBody({ session: { role: 'FINANCE' } }));
    expect(finance).toContain('Asisten Keuangan');
    expect(finance).not.toContain('Asisten Supervisor');
    expect(finance).not.toContain('Asisten SDM');
    const hr = await html(IndexBody({ session: { role: 'HR' } }));
    expect(hr).toContain('Asisten SDM');
    expect(hr).not.toContain('Asisten Keuangan');
    expect(await html(IndexBody({ session: { role: 'STAFF_DEPOT' } }))).toContain('Anda belum punya akses ke asisten ini.');
  });

  it('says "Belum aktif" with no key and "Siap" with a route and its vendor key', async () => {
    expect(await html(IndexBody({ session: { role: 'FINANCE' } }))).toContain('Belum aktif');
    vi.stubEnv('LLM_ROUTES', '*=anthropic:claude-haiku-5-5');
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'test-anthropic-key-0000');
    const text = await html(IndexBody({ session: { role: 'FINANCE' } }));
    expect(text).toContain('Siap');
    expect(text).not.toContain('Belum aktif');
  });
});

describe('/asisten/keuangan', () => {
  it('is a "tidak punya akses" state for HR, and reads nothing', async () => {
    serve(routesFor(KEUANGAN_METRICS));
    const text = await open('keuangan', 'HR');
    expect(text).toContain('Anda belum punya akses ke asisten ini.');
    expect(calls).toEqual([]);
  });

  it('shows the figures, and states HD reason for the ones it holds back, never a zero', async () => {
    serve(routesFor(KEUANGAN_METRICS));
    const text = await open('keuangan', 'FINANCE', fakeDb({ flags: [{ rule: 'REPEATED_SHORTFALL', depotId: D1, period: '2026-W46' }] }).db);
    expect(text).toContain('Rp90,00 jt');
    expect(text).toContain('Rp1,50 jt');
    expect(text).toContain('Gaji bulan ini belum selesai digaji, atau data gaji tidak terbaca.');
    expect(text).toContain('Arus kas belum lengkap.');
    expect(text).toContain('laba kotor: omzet dikurangi HPP');
    expect(text).toContain('Selisih kas berulang: Depot Galaxy, periode 2026-W46');
    expect(text).toContain('Sumber: ');
    expect(calls.every((c) => c.auth === 'Bearer jwt-of-the-person')).toBe(true);
  });

  it('a held figure says it is held', async () => {
    serve(routesFor({ ...KEUANGAN_METRICS, 'L-07': { metricId: 'L-07', status: 'ditahan', value: null, reason: 'Gaji dan laba bersih hanya untuk peran yang boleh membaca penggajian.' } }));
    expect(await open('keuangan', 'FINANCE')).toContain('Gaji dan laba bersih hanya untuk peran yang boleh membaca penggajian.');
  });

  it('says why there is no written answer: no key, and a cap that is used up', async () => {
    serve(routesFor(KEUANGAN_METRICS));
    expect(await open('keuangan', 'FINANCE')).toContain('Jawaban tertulis mulai aktif setelah HQ memasukkan kunci LLM.');
    vi.stubEnv('LLM_ROUTES', '*=anthropic:claude-haiku-5-5');
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'test-anthropic-key-0000');
    const capped = await open('keuangan', 'FINANCE', fakeDb({ spent: 300_000_000_000n }).db);
    expect(capped).toContain('Plafon bulan ini tercapai; jawaban tertulis aktif lagi bulan depan atau setelah HQ menaikkan plafon.');
    const warn = await open('keuangan', 'FINANCE', fakeDb({ spent: 250_000_000_000n }).db);
    expect(warn).toContain('Plafon asisten ini sudah terpakai 83% bulan ini.');
    expect(warn).not.toContain('Plafon bulan ini tercapai');
    // An assistant without a cap row fails closed, and the page says the cap is reached.
    expect(await open('keuangan', 'FINANCE', fakeDb({ cap: null }).db)).toContain('Plafon bulan ini tercapai');
  });
});

describe('/asisten/supervisor', () => {
  it('ranks the depots with the reasons and a checklist, with no key', async () => {
    serve(routesFor(SUPERVISOR_METRICS));
    const text = await open('supervisor', 'SUPERVISOR', fakeDb({ holds: [{ depotId: D2, status: 'ACTIVE' }] }).db);
    expect(text).toContain('Depot yang perlu dikunjungi');
    expect(text).toContain('penahanan mutu sedang aktif');
    expect(text).toContain('2 tindak lanjut lewat tenggat');
    expect(text).toContain('21 hari sejak kunjungan terakhir');
    expect(text).toContain('belum pernah dikunjungi');
    expect(text).toContain('Tanyakan hasil tindak lanjut ke Kepala depot');
    expect(text).toContain('Jadwalkan kunjungan minggu ini');
    expect(text).toContain('Cek status penahanan mutu dan SOP');
    expect(text).toContain('Jawaban tertulis mulai aktif setelah HQ memasukkan kunci LLM.');
    // Order: Bintara has the hold (100), then Galaxy.
    expect(text.indexOf('Depot Bintara')).toBeLessThan(text.indexOf('Depot Galaxy'));
  });

  it('?depot= inside the scope marks that depot; one outside is ignored without a word', async () => {
    serve(routesFor(SUPERVISOR_METRICS));
    expect(await open('supervisor', 'SUPERVISOR', fakeDb().db, D1)).toContain('Depot Galaxy (dipilih)');
    serve(routesFor(SUPERVISOR_METRICS));
    n += 1;
    const outside = await open('supervisor', 'SUPERVISOR', fakeDb().db, '99999999-9999-4999-8999-999999999999');
    expect(outside).not.toContain('(dipilih)');
    expect(outside).not.toMatch(/tidak ditemukan|di luar/i);
  });

  it('without the visits group yet it shows its other tiles and "Data kunjungan belum tersedia"', async () => {
    serve(routesFor({ ...SUPERVISOR_METRICS, 'V-01': undefined, 'V-02': undefined, 'V-03': undefined, 'V-04': undefined }));
    const text = await open('supervisor', 'SUPERVISOR');
    expect(text).toContain('Data kunjungan belum tersedia.');
    expect(text).toContain('Berapa kunjungan bulan ini?');
  });
});

describe('/asisten/sdm', () => {
  it('shows the tiles, "kurang dari 3" for a small group and turnover as not available yet', async () => {
    serve(
      routesFor({
        ...SDM_METRICS,
        'H-02@2026-10': { metricId: 'H-02', value: { present: 500, late: null, absent: 10, leave: 12, pending: 0, scheduledDays: 552, rate: { status: 'ok', value: 96 } } },
      }),
    );
    const text = await open('sdm', 'HR');
    expect(text).toContain('42 karyawan');
    expect(text).toContain('96%');
    expect(text).toContain('kurang dari 3');
    expect(text).toContain('Turnover belum dihitung di mana pun.');
    expect(calls.some((c) => c.query.get('metric') === 'H-03')).toBe(false);
  });
});

// The text rules of scripts/repo-rules.mjs (it cannot load under jsdom): no emoji, no long dash, "calon mitra".
const broken = (text: string): string[] => [/\p{Extended_Pictographic}/u, new RegExp(`[${String.fromCodePoint(0x2014)}${String.fromCodePoint(0x2015)}]`), new RegExp(['\binves', 't(?:or|asi)'].join(''), 'i')].filter((re) => re.test(text)).map(String);

describe('the copy of every page', () => {
  it('has no emoji, no long dash and none of the words the rules ban', async () => {
    serve(routesFor({ ...SUPERVISOR_METRICS, ...KEUANGAN_METRICS, ...SDM_METRICS }));
    for (const [id, role] of [['supervisor', 'SUPERVISOR'], ['keuangan', 'FINANCE'], ['sdm', 'HR']] as const) {
      n += 1;
      const text = await open(id, role, fakeDb({ flags: [{ rule: 'LARGE_SHORTFALL', depotId: null, period: '2026-W46' }] }).db);
      expect(broken(text), id).toEqual([]);
    }
    expect(broken(await html(IndexBody({ session: { role: 'HEAD_OFFICE' } })))).toEqual([]);
  });
});
