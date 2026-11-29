// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const OTHER = '4f1e2d4c-8b7a-4f60-9e21-5c4b3a291808';
const PID = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const NAME = 'Budi Santoso Rahasia';
const PHONE = '+6281234567890';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crm/access', () => ({ crmAccess: (...a: unknown[]) => access(...a) }));

const NOW = new Date('2026-12-02T03:00:00Z');
const SUMMARY = {
  total: 7,
  byStage: { NEW: 4, PRESENTATION: 3 },
  byPic: [{ pic: ME, count: 5 }, { pic: OTHER, count: 2 }],
  bySource: { LEAD_ADS: 6, REFERRAL: 1 },
  weeks: [{ weekStart: '2026-11-30', source: 'LEAD_ADS', leads: 4, costIdr: 400_000, perLeadIdr: 100_000 }],
  quality: { withSource: 100, withPic: 100, withFollowUp: 50, complete: 29 },
};
const ROW = {
  id: PID, fullName: NAME, city: 'Bogor', stage: 'NEW', source: 'LEAD_ADS', picAccountId: ME, scoreValue: null, scoreLabel: null,
  scoreLabelOverride: null, nextFollowUpAt: null, createdAt: NOW, phones: [{ e164: PHONE }], followUps: [], handovers: [], _count: { followUps: 0 },
};
const { listProspects, summary, getProspect } = vi.hoisted(() => ({ listProspects: vi.fn(), summary: vi.fn(), getProspect: vi.fn() }));
vi.mock('@/lib/crm/queries', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/queries')>()), listProspects, summary, getProspect }));
const { getScoreSettings } = vi.hoisted(() => ({ getScoreSettings: vi.fn() }));
vi.mock('@/lib/crm/settings', () => ({ getScoreSettings }));
const { lastRuns } = vi.hoisted(() => ({ lastRuns: vi.fn(async () => []) }));
vi.mock('@/lib/crm/simulation', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/simulation')>()), lastRuns }));
const { picCandidates } = vi.hoisted(() => ({ picCandidates: vi.fn() }));
const { readDraft } = vi.hoisted(() => ({ readDraft: vi.fn() }));
const { fetchLegacy, previewLegacy } = vi.hoisted(() => ({ fetchLegacy: vi.fn(), previewLegacy: vi.fn() }));
vi.mock('@/lib/crm/legacy', () => ({ fetchLegacy, previewLegacy, IMPORT_CAP: 200 }));
vi.mock('@/lib/crm/draft', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/draft')>()), readDraft }));
vi.mock('@/lib/crm/pics', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/pics')>()), picCandidates }));
import { DEFAULT_POINTS } from '@/lib/crm/score';

import CalonMitraPage from './page';
import BaruPage from './baru/page';
import DetailPage from './[id]/page';
import RingkasanPage from './ringkasan/page';
import SetelanPage from './setelan/page';
import { Result } from './ui';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const entities = [{ id: ENTITY, name: 'PT Satu' }];
const FULL = { kind: 'full', settings: false, legalEntities: entities };
const AGGREGATE = { kind: 'aggregate', legalEntities: entities };

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
const prospect = (over = {}) => ({
  ...ROW, province: null, occupation: 'Pengusaha', capitalRange: 'R100_250M', locationOwnership: 'OWNED', packageInterest: null, startPlan: 'WITHIN_1M',
  lostReason: null, agreementSignedOn: null, legalEntityId: ENTITY, seriousness: 'MEDIUM', responsiveness: 'NOT_ASSESSED',
  scoreValue: 52, scoreLabel: 'WARM', scoreFactors: [{ key: 'modal', input: 'R100_250M', points: 10 }, { key: 'lokasi', input: 'OWNED', points: 20 }], 
  phones: [{ id: 'ph1', e164: PHONE, isPrimary: true, consent: true, consentAt: NOW, withdrawnAt: null }],
  history: [{ id: 'h1', kind: 'STAGE', fromValue: null, toValue: 'NEW', note: null, byAccountId: ME, at: NOW }],
  handovers: [], followUps: [], notes: [], checklist: [],
  ...over,
});

beforeAll(() => {
  document.documentElement.lang = 'id';
});
beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue(FULL);
  listProspects.mockResolvedValue({ rows: [ROW], stageCounts: { NEW: 1 }, pics: [ME], total: 1, page: 1, pageCount: 1, from: 1, to: 1 });
  picCandidates.mockResolvedValue([{ id: OTHER, fullName: 'Sari Wulandari' }]);
  readDraft.mockResolvedValue({ kind: 'none' });
  summary.mockResolvedValue(SUMMARY);
  getScoreSettings.mockResolvedValue({ thresholds: { hotMin: 70, warmMin: 40 }, points: structuredClone(DEFAULT_POINTS) });
  getProspect.mockResolvedValue(prospect());
});

describe('who sees what', () => {
  it('shows a person without the capability nothing but the words and the Minta akses link', async () => {
    access.mockResolvedValue({ kind: 'none', reason: 'no-capability' });
    for (const page of [CalonMitraPage({ searchParams: q() }), RingkasanPage(), BaruPage({}), SetelanPage({}), DetailPage({ params: Promise.resolve({ id: PID }) })]) {
      const text = await show(page);
      expect(text).toContain('Anda belum punya akses ke CRM calon mitra.');
      expect(document.querySelector('a[href^="/minta-akses"]')).not.toBeNull();
      expect(text).not.toContain(NAME);
    }
    for (const read of [listProspects, summary, getProspect]) expect(read).not.toHaveBeenCalled();
    // No Calon mitra link in the navigation, since there is no access.
    expect(document.querySelector('a[href="/calon-mitra/baru"]')).toBeNull();
    expect(document.querySelector('nav a[href="/calon-mitra"]')).toBeNull();
  });

  it('says where legal entities and their role grants are set when none is open to the person', async () => {
    access.mockResolvedValue({ kind: 'none', reason: 'no-legal-entity' });
    const text = await show(CalonMitraPage({ searchParams: q() }));
    expect(text).toContain('Belum ada badan hukum yang terbuka untuk Anda di CRM calon mitra.');
    // Both causes are named: no active legal entity at all, or none granted to the role.
    expect(text).toContain('menu HQ, Badan hukum');
    expect(text).toContain('Jika belum ada badan hukum aktif, tambahkan dulu di sana');
    expect(text).toContain('minta SUPER_ADMIN memberi izin untuk peran Anda');
    expect(text).not.toContain('di Akses');
    expect(listProspects).not.toHaveBeenCalled();
  });

  it('shows the repo\'s outage note and no data when hydromart cannot answer', async () => {
    access.mockResolvedValue({ kind: 'unavailable' });
    const text = await show(CalonMitraPage({ searchParams: q() }));
    expect(text).toContain('Data calon mitra tidak bisa dibaca sekarang.');
    expect(text).not.toContain(NAME);
    expect(listProspects).not.toHaveBeenCalled();
  });

  it('gives an aggregate person the summary only: no name and no phone number reach the HTML', async () => {
    access.mockResolvedValue(AGGREGATE);
    const pages = [CalonMitraPage({ searchParams: q() }), RingkasanPage(), BaruPage({}), SetelanPage({}), DetailPage({ params: Promise.resolve({ id: PID }) })];
    const html: string[] = [];
    for (const page of pages) {
      await show(page);
      html.push(document.body.innerHTML);
    }
    const [list, ringkasan, ...closed] = html;
    expect(list).toContain('7 calon mitra.');
    expect(ringkasan).toContain('Per tahap');
    for (const h of html) {
      expect(h).not.toContain(NAME);
      expect(h).not.toContain(PHONE);
      expect(h).not.toContain('Budi');
    }
    for (const h of closed) expect(h).toContain('Peran Anda hanya boleh melihat ringkasan.');
    expect(listProspects).not.toHaveBeenCalled();
    expect(getProspect).not.toHaveBeenCalled();
  });
});

describe('the pipeline', () => {
  it('lists calon mitra with their stage, number, label and next follow-up, and a link to each', async () => {
    const text = await show(CalonMitraPage({ searchParams: q({ stage: 'NEW', q: '0812' }) }));
    expect(text).toContain('1 calon mitra.');
    expect(text).toContain(NAME);
    expect(text).toContain(PHONE);
    expect(text).toContain('belum dinilai');
    expect(text).toContain('belum dijadwalkan');
    expect(document.querySelector(`a[href="/calon-mitra/${PID}"]`)).not.toBeNull();
    expect(listProspects).toHaveBeenCalledWith(expect.anything(), [ENTITY], expect.objectContaining({ stage: 'NEW', q: '0812' }), 1);
  });

  it('passes only values of the closed lists on to the query', async () => {
    await show(CalonMitraPage({ searchParams: q({ stage: 'DROP TABLE', source: 'x', label: 'y', pic: 'not-a-uuid' }) }));
    expect(listProspects.mock.calls[0]?.[2]).toMatchObject({ stage: undefined, source: undefined, label: undefined, pic: undefined });
  });

  it('shows the manual label in place of the score label', async () => {
    listProspects.mockResolvedValue({ ...({ rows: [ROW], stageCounts: { NEW: 1 }, pics: [ME], total: 1, page: 1, pageCount: 1, from: 1, to: 1 }), rows: [{ ...ROW, scoreLabel: 'COLD', scoreLabelOverride: 'HOT', scoreValue: 30 }] });
    expect(await show(CalonMitraPage({ searchParams: q() }))).toContain('Panas (30)');
  });

  it('puts Calon mitra in the navigation', async () => {
    await show(CalonMitraPage({ searchParams: q() }));
    expect(document.querySelector('nav a[href="/calon-mitra"]')).not.toBeNull();
  });
});

describe('the summary', () => {
  it('shows counts per stage, PIC and source, the cost per lead and the quality of the data', async () => {
    const text = await show(RingkasanPage());
    for (const part of ['Per tahap', 'Per PIC', 'Per sumber', 'Biaya per calon mitra', 'Rp100.000', 'Kualitas data', '29%', '50%']) expect(text).toContain(part);
    expect(text).toContain('Anda');
  });
});

describe('the form', () => {
  it('asks only the lead fields, with a consent box per number and no entity picker for one entity', async () => {
    const text = await show(BaruPage({ searchParams: q() }));
    expect(text).toContain('Calon mitra baru.');
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    expect(document.querySelector('select[name="legalEntityId"]')).toBeNull();
    expect(document.querySelector('input[name="legalEntityId"]')?.getAttribute('value')).toBe(ENTITY);
    expect([...document.querySelectorAll('select[name="capitalRange"] option')].map((o) => o.textContent)).toContain('Di atas Rp1 miliar');
    expect(document.querySelector('input[name="capital"], input[name="amount"]')).toBeNull();
  });

  it('offers the legal entity picker only with more than one', async () => {
    access.mockResolvedValue({ ...FULL, legalEntities: [...entities, { id: OTHER, name: 'PT Dua' }] });
    await show(BaruPage({ searchParams: q() }));
    expect(document.querySelector('select[name="legalEntityId"]')).not.toBeNull();
  });

  it('links a duplicate to the existing calon mitra', async () => {
    await show(BaruPage({ searchParams: q({ dup: PID }) }));
    expect(document.querySelector(`a[href="/calon-mitra/${PID}"]`)?.textContent).toContain('Buka calon mitra yang sudah ada');
  });
});

describe('one calon mitra', () => {
  it('shows who, the consent, the history and the forms for stage, follow-up, prospectus, checklist, notes and delete', async () => {
    const text = await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    for (const part of [NAME, PHONE, 'setuju dihubungi', 'Cabut persetujuan', 'Riwayat', 'Daftar periksa', 'Belum ada serah terima prospektus', 'Hapus calon mitra']) expect(text).toContain(part);
    expect(document.querySelector('form input[type="file"][accept="application/pdf"]')).not.toBeNull();
    expect(document.querySelector('select[name="to"] option[value="ONBOARDING"]')).toBeNull();
  });

  it('says it is not found for an id outside the entities', async () => {
    getProspect.mockResolvedValue(null);
    expect(await show(DetailPage({ params: Promise.resolve({ id: PID }) }))).toContain('Calon mitra tidak ditemukan');
  });

  it('keeps the locked date: a correction waits for someone else, and the requester gets no decide buttons', async () => {
    const handover = { id: 'a1', status: 'ACTIVE', handedOn: '2026-12-01', versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'WA-1', recordedBy: ME };
    getProspect.mockResolvedValue(prospect({ stage: 'PRESENTATION', handovers: [handover, { ...handover, id: 'a2', status: 'PENDING_CORRECTION', handedOn: '2026-12-05', recordedBy: ME }] }));
    const text = await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    expect(text).toContain('harus diputuskan orang lain');
    expect(text).not.toContain('Setujui koreksi');
    getProspect.mockResolvedValue(prospect({ stage: 'PRESENTATION', handovers: [handover, { ...handover, id: 'a2', status: 'PENDING_CORRECTION', handedOn: '2026-12-05', recordedBy: OTHER }] }));
    expect(await show(DetailPage({ params: Promise.resolve({ id: PID }) }))).toContain('Setujui koreksi');
  });

  it('refuses the deletion of a signed prospect, in words', async () => {
    getProspect.mockResolvedValue(prospect({ stage: 'WON', agreementSignedOn: '2026-12-20' }));
    const text = await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    expect(text).toContain('tidak bisa dihapus');
    expect(document.querySelector('input[name="confirm"]')).toBeNull();
  });
});

describe('paging, names and history in words', () => {
  it('says which rows are shown and links the next page, keeping the filter', async () => {
    listProspects.mockResolvedValue({ ...({ rows: [ROW], stageCounts: { NEW: 1 }, pics: [ME], total: 1, page: 1, pageCount: 1, from: 1, to: 1 }), total: 120, page: 2, pageCount: 3, from: 51, to: 100 });
    const text = await show(CalonMitraPage({ searchParams: q({ stage: 'NEW', page: '2' }) }));
    expect(text).toContain('Menampilkan 51-100 dari 120');
    expect(document.querySelector('nav[aria-label="Halaman daftar"] a[href="/calon-mitra?stage=NEW&page=3"]')?.textContent).toBe('Berikutnya');
    expect(document.querySelector('nav[aria-label="Halaman daftar"] a[href="/calon-mitra?stage=NEW&page=1"]')?.textContent).toBe('Sebelumnya');
    expect(listProspects.mock.calls[0]?.[3]).toBe(2);
  });

  it('takes only a whole page number from the query', async () => {
    for (const page of ['0', '-3', 'x', '1.5', '999999', '']) {
      await show(CalonMitraPage({ searchParams: q({ page }) }));
      expect(listProspects.mock.calls.at(-1)?.[3], page).toBe(1);
    }
  });

  it('names a PIC by the name hydromart gave, Anda for the caller and a short id for anyone it does not list', async () => {
    listProspects.mockResolvedValue({ ...({ rows: [ROW], stageCounts: { NEW: 1 }, pics: [ME], total: 1, page: 1, pageCount: 1, from: 1, to: 1 }), rows: [{ ...ROW, picAccountId: OTHER }, { ...ROW, id: OTHER, picAccountId: PID }], pics: [OTHER, PID, ME] });
    const text = await show(CalonMitraPage({ searchParams: q() }));
    expect(text).toContain('Sari Wulandari');
    expect(text).toContain(PID.slice(0, 8));
    expect(text).toContain('Anda');
  });

  it('offers the listed people as the PIC on the lead form, the caller first and chosen', async () => {
    await show(BaruPage({ searchParams: q() }));
    const options = [...document.querySelectorAll('select[name="pic"] option')].map((o) => [o.getAttribute('value'), o.textContent]);
    expect(options).toEqual([[ME, 'Anda'], [OTHER, 'Sari Wulandari']]);
    expect((document.querySelector('select[name="pic"]') as HTMLSelectElement).value).toBe(ME);
  });

  it('shows history through the label tables, with no raw enum name', async () => {
    getProspect.mockResolvedValue(prospect({ history: [
      { id: 'h1', kind: 'STAGE', fromValue: 'NEW', toValue: 'PRESENTATION', note: null, byAccountId: OTHER, at: NOW },
      { id: 'h2', kind: 'CHECKLIST', fromValue: 'KTP_NPWP:NOT_STARTED', toValue: 'KTP_NPWP:VERIFIED', note: null, byAccountId: ME, at: NOW },
      { id: 'h3', kind: 'CONSENT', fromValue: 'NONE', toValue: 'GIVEN', note: null, byAccountId: ME, at: NOW },
      { id: 'h4', kind: 'LABEL_OVERRIDE', fromValue: 'COLD', toValue: 'HOT', note: 'x', byAccountId: ME, at: NOW },
      { id: 'h5', kind: 'ASSESSMENT', fromValue: 'NOT_ASSESSED/NOT_ASSESSED', toValue: 'HIGH/FAST', note: null, byAccountId: ME, at: NOW },
      { id: 'h6', kind: 'DETAILS', fromValue: null, toValue: null, note: 'Kota diubah', byAccountId: ME, at: NOW },
      { id: 'h7', kind: 'PIC', fromValue: ME, toValue: OTHER, note: null, byAccountId: ME, at: NOW },
    ] }));
    const text = await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    for (const part of ['Baru menjadi Presentasi (prospektus diserahkan)', 'KTP dan NPWP: Terverifikasi', 'setuju dihubungi', 'Panas', 'keseriusan tinggi, respons cepat', 'Kota diubah', 'Data diubah', 'Anda menjadi Sari Wulandari', 'Sari Wulandari']) expect(text).toContain(part);
    for (const raw of ['PRESENTATION', 'KTP_NPWP', 'VERIFIED', 'NOT_ASSESSED', 'GIVEN']) expect(text).not.toContain(raw);
  });

  it('has an Ubah data form with the lead fields filled in, closed lists for the enums', async () => {
    await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    const form = document.querySelector('input[name="fullName"]')?.closest('form');
    expect(form).not.toBeNull();
    expect(form?.querySelector('input[name="city"]')?.getAttribute('value')).toBe('Bogor');
    expect(form?.querySelector('select[name="capitalRange"]')).not.toBeNull();
    expect(form?.querySelector('select[name="source"]')).not.toBeNull();
  });

  it('names the PIC picker options on the detail page, the current PIC kept even when unlisted', async () => {
    getProspect.mockResolvedValue(prospect({ picAccountId: PID }));
    await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    const options = [...document.querySelectorAll('select[name="pic"] option')].map((o) => o.textContent);
    expect(options).toEqual(['Anda', 'Sari Wulandari', PID.slice(0, 8)]);
  });

  it('labels the summary quality measure and the ad cost section as asked', async () => {
    expect(await show(RingkasanPage())).toContain('Sumber jelas (bukan Lainnya)');
    access.mockResolvedValue({ ...FULL, settings: true });
    expect(await show(SetelanPage({ searchParams: q() }))).toContain('Biaya iklan mingguan');
  });
});

describe('the legacy import on the settings page', () => {
  const settingsAccess = { ...FULL, settings: true };
  it('offers only the dry run first, and asks hydromart nothing before it is asked', async () => {
    access.mockResolvedValue(settingsAccess);
    const text = await show(SetelanPage({ searchParams: q() }));
    expect(text).toContain('Impor lamaran lama');
    expect(document.querySelector('form[method="get"] input[name="impor"]')?.getAttribute('value')).toBe('1');
    expect(document.body.textContent).not.toContain('akan diimpor');
    expect(fetchLegacy).not.toHaveBeenCalled();
  });
  it('shows the counts of the dry run and the import button with the number to import', async () => {
    access.mockResolvedValue(settingsAccess);
    fetchLegacy.mockResolvedValue({ kind: 'ok', apps: [{ id: PID }], dropped: 1, truncated: true });
    previewLegacy.mockResolvedValue({ total: 7, byStage: { PENDING: 4, DOC_VERIFICATION: 2, SURVEY: 1 }, alreadyImported: 3, noPhone: 1, duplicatePhone: 2, invalid: 0, importable: 1 });
    const text = await show(SetelanPage({ searchParams: q({ impor: '1' }) }));
    expect(text).toContain('7 lamaran terbuka: 4 Menunggu, 2 Verifikasi dokumen, 1 Survei.');
    const lines = [...document.querySelectorAll('li')].map((l) => l.textContent);
    expect(lines).toEqual(expect.arrayContaining(['1 akan diimpor', '3 sudah diimpor', '1 tanpa nomor yang bisa dipakai', '2 nomornya sudah tercatat', '0 datanya kurang']));
    expect(text).toContain('Lebih dari 2000 lamaran terbuka; impor bertahap.');
    expect(text).toContain('1 entri tidak bisa dibaca dan dilewati');
    expect([...document.querySelectorAll('button[type="submit"]')].map((b) => b.textContent)).toContain('Impor 1 lamaran');
  });
  it('offers no import button when nothing is left to import, and names the entity picker only for several', async () => {
    access.mockResolvedValue(settingsAccess);
    fetchLegacy.mockResolvedValue({ kind: 'ok', apps: [], dropped: 0, truncated: false });
    previewLegacy.mockResolvedValue({ total: 2, byStage: { PENDING: 2, DOC_VERIFICATION: 0, SURVEY: 0 }, alreadyImported: 2, noPhone: 0, duplicatePhone: 0, invalid: 0, importable: 0 });
    await show(SetelanPage({ searchParams: q({ impor: '1' }) }));
    expect([...document.querySelectorAll('button[type="submit"]')].map((b) => b.textContent).some((t) => t?.startsWith('Impor '))).toBe(false);
    previewLegacy.mockResolvedValue({ total: 2, byStage: { PENDING: 2, DOC_VERIFICATION: 0, SURVEY: 0 }, alreadyImported: 0, noPhone: 0, duplicatePhone: 0, invalid: 0, importable: 2 });
    access.mockResolvedValue({ ...settingsAccess, legalEntities: [...entities, { id: OTHER, name: 'PT Dua' }] });
    await show(SetelanPage({ searchParams: q({ impor: '1' }) }));
    expect(document.querySelectorAll('select[name="legalEntityId"]').length).toBeGreaterThan(0);
  });
  it('says so when hydromart cannot be read or refuses', async () => {
    access.mockResolvedValue(settingsAccess);
    fetchLegacy.mockResolvedValue({ kind: 'unavailable' });
    expect(await show(SetelanPage({ searchParams: q({ impor: '1' }) }))).toContain('Lamaran lama belum bisa dibaca dari hydromart');
    fetchLegacy.mockResolvedValue({ kind: 'forbidden' });
    expect(await show(SetelanPage({ searchParams: q({ impor: '1' }) }))).toContain('Hydromart menolak');
    expect(previewLegacy).not.toHaveBeenCalled();
  });
  it('shows the result of a run as numbers, and nothing else from the query', async () => {
    access.mockResolvedValue(settingsAccess);
    const text = await show(SetelanPage({ searchParams: q({ ok: 'import', t: '9', n: '3', a: '1', p: '2', d: '0', x: '<b>9</b>', e: '2', r: '3', z: '1' }) }));
    expect(text).toContain('Hasil impor dari 9 lamaran: 3 dibuat, 1 sudah ada, 2 tanpa nomor yang bisa dipakai, 0 nomornya sudah tercatat, 0 datanya kurang atau gagal, 2 lebih dari 12 bulan tanpa persetujuan (tidak diimpor).');
    expect(text).toContain('Masih tersisa 3 lamaran');
    expect(text).toContain('1 entri dari hydromart tidak bisa dibaca');
    expect(document.body.innerHTML).not.toContain('<b>');
  });
  it('is not on the page for full access without settings, and asks hydromart nothing', async () => {
    const text = await show(SetelanPage({ searchParams: q({ impor: '1' }) }));
    expect(text).not.toContain('Impor lamaran lama');
    expect(fetchLegacy).not.toHaveBeenCalled();
  });
});

describe('the draft depot', () => {
  const handover = { id: 'a1', status: 'ACTIVE', handedOn: '2026-12-01', versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'WA-1', recordedBy: ME };
  const verified = ['KTP_NPWP', 'LOCATION_PROOF', 'CAPITAL_DEPOSIT', 'FIELD_SURVEY'].map((item) => ({ item, status: 'VERIFIED', note: null }));
  const won = (over = {}) => prospect({ stage: 'WON', province: 'Jawa Barat', agreementSignedOn: '2026-12-20', handovers: [handover], checklist: verified, ...over });
  const page = async () => show(DetailPage({ params: Promise.resolve({ id: PID }) }));

  it('offers the button, with a proposed name, when everything is in place and no draft exists', async () => {
    getProspect.mockResolvedValue(won());
    const text = await page();
    expect(text).toContain('Depot di hydromart');
    expect(document.querySelector('input[name="proposedName"]')?.getAttribute('value')).toBe('Depot Bogor');
    expect(text).toContain('Buat draft depot di hydromart');
  });
  it('pre-fills the name the applicant proposed, when there is one', async () => {
    getProspect.mockResolvedValue(won({ proposedDepotName: 'Depot Sehat Bogor' }));
    await page();
    expect(document.querySelector('input[name="proposedName"]')?.getAttribute('value')).toBe('Depot Sehat Bogor');
  });
  it('lists what is missing, and offers no button', async () => {
    getProspect.mockResolvedValue(won({ checklist: verified.slice(0, 2), province: null }));
    const text = await page();
    expect(text).toContain('Draft depot belum bisa dibuat');
    expect(text).toContain('Keempat item daftar periksa harus Terverifikasi.');
    expect(text).toContain('Provinsi belum diisi');
    expect(document.querySelector('input[name="proposedName"]')).toBeNull();
  });
  it('says a draft waits for HQ, and offers no second one', async () => {
    getProspect.mockResolvedValue(won());
    readDraft.mockResolvedValue({ kind: 'ok', draft: { draftId: PID, status: 'DRAFT', decisionNote: null, depotId: null, depotCode: null } });
    expect(await page()).toContain('menunggu persetujuan HQ');
    expect(document.querySelector('input[name="proposedName"]')).toBeNull();
  });
  it('shows HQ\'s note for a rejected draft and offers the button again', async () => {
    getProspect.mockResolvedValue(won());
    readDraft.mockResolvedValue({ kind: 'ok', draft: { draftId: PID, status: 'REJECTED', decisionNote: 'nama sudah dipakai', depotId: null, depotCode: null } });
    expect(await page()).toContain('HQ menolak draft: nama sudah dipakai');
    expect(document.querySelector('input[name="proposedName"]')).not.toBeNull();
  });
  it('says HQ activated it, with the depot code, and the stage that follows', async () => {
    getProspect.mockResolvedValue(won());
    readDraft.mockResolvedValue({ kind: 'ok', draft: { draftId: PID, status: 'ACTIVATED', decisionNote: null, depotId: PID, depotCode: 'HM-014' } });
    const text = await page();
    expect(text).toContain('HQ sudah mengaktifkan depot, kode HM-014');
    expect(document.querySelector('input[name="proposedName"]')).toBeNull();
  });
  it('says so when hydromart cannot be read, and still lists what is missing or offers the button', async () => {
    getProspect.mockResolvedValue(won());
    readDraft.mockResolvedValue({ kind: 'unavailable' });
    const text = await page();
    expect(text).toContain('Status draft belum bisa dibaca dari hydromart.');
    expect(document.querySelector('input[name="proposedName"]')).not.toBeNull();
  });
  it('shows the depot of an ONBOARDING calon mitra, and asks hydromart about no draft', async () => {
    getProspect.mockResolvedValue(prospect({ stage: 'ONBOARDING', onboardedDepotCode: 'HM-014', onboardedAt: NOW }));
    expect(await page()).toContain('Depot sudah aktif, kode HM-014');
    expect(document.querySelector('input[name="proposedName"]')).toBeNull();
  });
  it('has no depot section, and asks nothing of hydromart, before WON', async () => {
    getProspect.mockResolvedValue(prospect());
    expect(await page()).not.toContain('Depot di hydromart');
    expect(readDraft).not.toHaveBeenCalled();
  });
});

describe('the score', () => {
  it('shows the factors with their points, the assessment and manual label forms, and Saran', async () => {
    getProspect.mockResolvedValue(prospect({ createdAt: new Date('2026-11-01T00:00:00Z') }));
    const text = await show(DetailPage({ params: Promise.resolve({ id: PID }) }));
    for (const part of ['Skor 52 dari 100', 'label dari skor: Hangat', 'Kisaran modal', 'Lokasi', 'Keseriusan', 'Belum dihubungi', 'Jadwalkan tindak lanjut']) expect(text).toContain(part);
    expect(document.querySelector('select[name="seriousness"]')).not.toBeNull();
    expect(document.querySelector('select[name="label"] option[value=""]')?.textContent).toBe('Pakai label dari skor');
    expect(document.querySelector('textarea[name="note"], input[name="note"][required]')).not.toBeNull();
  });

  it('says the manual label is the one shown', async () => {
    getProspect.mockResolvedValue(prospect({ scoreLabelOverride: 'HOT' }));
    expect(await show(DetailPage({ params: Promise.resolve({ id: PID }) }))).toContain('yang tampil: Panas');
  });

  it('shows Saran in the list', async () => {
    listProspects.mockResolvedValue({ ...({ rows: [ROW], stageCounts: { NEW: 1 }, pics: [ME], total: 1, page: 1, pageCount: 1, from: 1, to: 1 }), rows: [{ ...ROW, createdAt: new Date('2026-11-01T00:00:00Z') }] });
    expect(await show(CalonMitraPage({ searchParams: q() }))).toContain('Belum dihubungi');
  });
});

describe('the settings', () => {
  it('shows every option of the six factors with its points, an input each for settings access, and the reset', async () => {
    access.mockResolvedValue({ ...FULL, settings: true });
    await show(SetelanPage({ searchParams: q() }));
    expect(document.querySelectorAll('input[name^="p_"]')).toHaveLength(6 + 4 + 4 + 5 + 4 + 4);
    expect(document.querySelector('input[name="p_sumber_AD"]')?.getAttribute('value')).toBe('0');
    expect(document.querySelector('input[name="p_sumber_AD"]')?.getAttribute('max')).toBe('10');
    expect(document.querySelector('input[name="p_modal_OVER_1B"]')?.getAttribute('value')).toBe('20');
    expect(document.querySelector('input[name="p_lokasi_RENTED"]')?.getAttribute('value')).toBe('12');
    expect(document.body.textContent).toContain('Kembalikan ke bawaan');
  });

  it('shows the points read-only without settings access', async () => {
    const text = await show(SetelanPage({ searchParams: q() }));
    expect(document.querySelector('input[name^="p_"]')).toBeNull();
    expect(text).toContain('Kisaran modal:');
    expect(document.body.textContent).not.toContain('Kembalikan ke bawaan');
  });

  it('lets settings access edit the thresholds, and others only read them', async () => {
    access.mockResolvedValue({ ...FULL, settings: true });
    await show(SetelanPage({ searchParams: q() }));
    expect(document.querySelector('input[name="hotMin"]')?.getAttribute('value')).toBe('70');
    access.mockResolvedValue(FULL);
    const text = await show(SetelanPage({ searchParams: q() }));
    expect(document.querySelector('input[name="hotMin"]')).toBeNull();
    expect(text).toContain('Panas mulai 70, Hangat mulai 40.');
    expect(document.querySelector('input[name="amountIdr"]')).not.toBeNull();
  });
});

describe('the result of an action', () => {
  it('shows only words of the tables, never the query string', () => {
    document.body.innerHTML = renderToStaticMarkup(<Result e="<script>alert(1)</script>" ok="constructor" d="2027-01-14" />);
    expect(document.body.textContent).toBe('');
    document.body.innerHTML = renderToStaticMarkup(<Result e="COOLING_OFF_NOT_MET" d="2027-01-14" />);
    expect(document.body.textContent).toContain('14 hari kalender');
    expect(document.body.textContent).toContain('2027');
  });
});

describe('accessibility', () => {
  it('has nothing axe-core reports on any of the pages', { timeout: 60_000 }, async () => {
    access.mockResolvedValue({ ...FULL, settings: true });
    const pages = [
      CalonMitraPage({ searchParams: q() }),
      RingkasanPage(),
      BaruPage({ searchParams: q({ dup: PID }) }),
      SetelanPage({ searchParams: q() }),
      DetailPage({ params: Promise.resolve({ id: PID }), searchParams: q({ e: 'NOTE_REQUIRED' }) }),
    ];
    for (const page of pages) {
      await show(page);
      document.title = 'Calon mitra | HYDROMART AI';
      const { violations } = await axe.run(document, AXE);
      expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.html.slice(0, 160)}`)).toEqual([]);
    }
  });
});

describe('the form queue (AI-14)', () => {
  const QUEUE = '00000000-0000-4000-8000-000000000014';
  it('shows the queue link with its count, the queue name and an Ambil button on a queue row', async () => {
    listProspects.mockResolvedValue({ rows: [{ ...ROW, source: 'FORM_WARALABA', picAccountId: QUEUE }], stageCounts: { NEW: 1 }, pics: [QUEUE], total: 1, page: 1, pageCount: 1, from: 1, to: 1, queueCount: 1 });
    const text = await show(CalonMitraPage({ searchParams: q({ antrean: '1' }) }));
    expect(listProspects).toHaveBeenCalledWith(expect.anything(), [ENTITY], expect.objectContaining({ antrean: true }), 1);
    expect(text).toContain('Antrean formulir: 1');
    expect(text).toContain('Antrean formulir');
    const take = [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Ambil');
    expect(take.length).toBeGreaterThanOrEqual(1); // the table and its narrow-screen cards
    expect(take[0]!.closest('form')?.querySelector('input[name="id"]')?.getAttribute('value')).toBe(PID);
  });
  it('shows no Ambil on a row somebody holds', async () => {
    await show(CalonMitraPage({ searchParams: q() }));
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Ambil')).toBe(false);
  });
  it('words the lost race as Sudah diambil Sales lain', async () => {
    expect(await show(Promise.resolve(<Result e="ALREADY_TAKEN" ok={undefined} />))).toContain('Sudah diambil Sales lain.');
  });
});
