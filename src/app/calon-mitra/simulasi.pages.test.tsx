// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const PID = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const RUN = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const NAME = 'Budi Santoso Rahasia';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crm/access', () => ({ crmAccess: (...a: unknown[]) => access(...a) }));
const { getProspect } = vi.hoisted(() => ({ getProspect: vi.fn() }));
vi.mock('@/lib/crm/queries', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/queries')>()), getProspect }));
const { getRun } = vi.hoisted(() => ({ getRun: vi.fn() }));
vi.mock('@/lib/crm/simulation', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/simulation')>()), getRun }));
const { getAssumptions } = vi.hoisted(() => ({ getAssumptions: vi.fn() }));
vi.mock('@/lib/area/read', () => ({ getAssumptions, versionHistory: vi.fn(async () => []) }));

import { buildAssumptions } from '@/lib/area/assumptions';
import { parameterRows } from '@/lib/sim/depot';

import RunPage from './[id]/simulasi/[runId]/page';
import CetakPage from './[id]/simulasi/cetak/page';
import SimulasiPage from './[id]/simulasi/page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const FULL = { kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT Satu' }] };
const HANDOVER = { id: 'h1', status: 'ACTIVE', handedOn: '2026-11-20', versionLabel: 'P-2026.2', receiptRef: 'r', sha256: 'a'.repeat(64), recordedBy: ME };
const prospect = (handovers: unknown[] = []) => ({ id: PID, fullName: NAME, legalEntityId: ENTITY, handovers });
const params = (extra: { runId?: string } = {}) => Promise.resolve({ id: PID, runId: RUN, ...extra });
const q = (query: Record<string, string> = {}) => Promise.resolve(query);

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

beforeAll(() => {
  document.documentElement.lang = 'id';
});
beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue(FULL);
  getProspect.mockResolvedValue(prospect());
  getRun.mockResolvedValue(null);
  getAssumptions.mockResolvedValue(buildAssumptions(null, null, []));
});

describe('/calon-mitra/[id]/simulasi', () => {
  it('shows the form, the three scenarios, the sentence, the royalty label and the no-handover line; axe clean', async () => {
    const text = await show(SimulasiPage({ params: params(), searchParams: q() }));
    expect(text).toContain('Simulasi usaha depot');
    expect(text).toContain('Simulasi, bukan jaminan.');
    for (const s of ['Pesimis', 'Dasar', 'Optimis', 'Titik impas bulanan (BEP)', 'Periode pengembalian modal', 'lebih dari 36 bulan']) expect(text).toContain(s);
    expect(text).toContain('Belum ada serah terima prospektus.');
    expect(text).toContain('belum ada versi tersimpan, memakai nilai bawaan kode');
    expect(text).toContain('Asumsi HQ sementara, bukan bagian prospektus: royalti 5% dari omzet, tanpa biaya tetap bulanan. Diganti dengan angka prospektus terdaftar.');
    expect(text).toContain('asumsi HQ, bukan bagian prospektus');
    expect(document.body.innerHTML).toContain('>Hitung<');
    expect(document.body.innerHTML).toContain('Simpan simulasi ini');
    const result = await axe.run(document.body, AXE);
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it('names the handover version when there is an active one', async () => {
    getProspect.mockResolvedValue(prospect([HANDOVER]));
    expect(await show(SimulasiPage({ params: params(), searchParams: q() }))).toContain('versi P-2026.2, diserahkan');
  });

  it('refuses an invalid mix with the reason and shows no tiles', async () => {
    const text = await show(SimulasiPage({ params: params(), searchParams: q({ shareGrosir: '10', shareDepot: '80' }) }));
    expect(text).toContain('Isian simulasi tidak valid');
    expect(text).not.toContain('Tiga skenario');
  });

  it('gives the aggregate role the notice and no figures; unavailable access shows no data', async () => {
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: [] });
    const text = await show(SimulasiPage({ params: params(), searchParams: q() }));
    expect(text).toContain('Peran Anda hanya boleh melihat ringkasan.');
    expect(text).not.toContain('Tiga skenario');
    access.mockResolvedValue({ kind: 'unavailable' });
    expect(await show(SimulasiPage({ params: params(), searchParams: q() }))).toContain('Data calon mitra tidak bisa dibaca sekarang.');
    expect(getProspect).not.toHaveBeenCalled();
  });
});

describe('/calon-mitra/[id]/simulasi/cetak', () => {
  it('refuses figures without an active handover', async () => {
    const text = await show(CetakPage({ params: params(), searchParams: q() }));
    expect(text).toContain('Cetak tersedia setelah prospektus diserahkan dan dicatat.');
    expect(text).not.toContain('Tiga skenario');
    expect(text).not.toContain(NAME);
  });

  it('prints the prospectus line, the sentence and the assumptions table with a handover; axe clean', async () => {
    getProspect.mockResolvedValue(prospect([HANDOVER]));
    const text = await show(CetakPage({ params: params(), searchParams: q() }));
    expect(text).toContain('Prospektus yang diserahkan ke calon mitra ini: versi P-2026.2');
    expect(text).toContain('Simulasi, bukan jaminan.');
    expect(text).toContain('Asumsi yang dipakai');
    expect(text).toContain('Asumsi HQ sementara, bukan bagian prospektus: royalti 5%');
    expect(text).toContain(NAME);
    const result = await axe.run(document.body, AXE);
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it('prints a saved run only under the prospectus it was computed with, and never falls back to defaults for a missing run', async () => {
    getProspect.mockResolvedValue(prospect([HANDOVER]));
    const rows = parameterRows(buildAssumptions(null, null, []), 'P-2026.1');
    const run = (label: string | null) => ({
      id: RUN, package: 'OWNER', inputs: { package: 'OWNER', gallonsPerDay: 200, shareGrosir: 0, shareAgen: 0, shareDepot: 100, investmentIdr: null },
      parameters: rows, parametersVersion: null, prospectusVersionLabel: label, results: { scenarios: {} }, createdBy: ME, createdAt: new Date('2026-11-28T03:00:00Z'),
    });
    getRun.mockResolvedValue(run('P-2026.1'));
    let text = await show(CetakPage({ params: params(), searchParams: q({ run: RUN }) }));
    expect(text).toContain('tidak cocok dengan prospektus yang berlaku');
    expect(text).toContain('Disimpan dengan prospektus versi P-2026.1; yang berlaku sekarang versi P-2026.2.');
    expect(text).not.toContain('Tiga skenario');
    getRun.mockResolvedValue(run(null));
    expect(await show(CetakPage({ params: params(), searchParams: q({ run: RUN }) }))).toContain('Disimpan sebelum serah terima prospektus');
    getRun.mockResolvedValue(run('P-2026.2'));
    text = await show(CetakPage({ params: params(), searchParams: q({ run: RUN }) }));
    expect(text).toContain('Prospektus yang diserahkan ke calon mitra ini: versi P-2026.2');
    expect(text).toContain('Parameter: nilai bawaan kode.');
    getRun.mockResolvedValue(null);
    text = await show(CetakPage({ params: params(), searchParams: q({ run: RUN }) }));
    expect(text).toContain('Simulasi tidak ditemukan di badan hukum Anda');
    expect(text).not.toContain('Asumsi yang dipakai');
  });
});

describe('/calon-mitra/[id]/simulasi/[runId]', () => {
  it('shows the saved snapshot even when the parameters have changed since', async () => {
    const saved = parameterRows(buildAssumptions(4, '2026-11', [{ key: 'simGallonsPerDay', scope: 'all', num: 200, text: null, source: 'TYPED' }, { key: 'simRoyaltyPct', scope: 'all', num: 0.08, text: null, source: 'TYPED' }]), null);
    getRun.mockResolvedValue({
      id: RUN, package: 'OWNER', inputs: { package: 'OWNER', gallonsPerDay: 200, shareGrosir: 0, shareAgen: 0, shareDepot: 100, investmentIdr: null },
      parameters: saved, parametersVersion: 4, prospectusVersionLabel: null, results: { scenarios: {} }, createdBy: ME, createdAt: new Date('2026-11-28T03:00:00Z'),
    });
    getAssumptions.mockResolvedValue(buildAssumptions(9, '2026-12', [{ key: 'simRoyaltyPct', scope: 'all', num: 0.2, text: null, source: 'TYPED' }]));
    const text = await show(RunPage({ params: params({ runId: RUN }) }));
    expect(text).toContain('memakai parameter versi 4');
    expect(text).toContain('royalti 8% dari omzet');
    expect(text).not.toContain('royalti 20%');
    expect(getAssumptions).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toContain(`href="/calon-mitra/${PID}/simulasi/cetak?run=${RUN}"`);
  });

  it('says so when the run is not found', async () => {
    expect(await show(RunPage({ params: params({ runId: RUN }) }))).toContain('Simulasi tidak ditemukan');
  });
});
