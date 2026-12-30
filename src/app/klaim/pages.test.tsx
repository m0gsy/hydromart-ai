// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CID = '33333333-3333-4333-8333-333333333333';
const PID = '44444444-4444-4444-8444-444444444444';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const keyReady = vi.hoisted(() => vi.fn(async () => false));
vi.mock('@/lib/agents/registry', () => ({ keyReady }));
const db = vi.hoisted(() => ({
  claim: { findMany: vi.fn(), findUnique: vi.fn() },
  contentItem: { findMany: vi.fn(), findUnique: vi.fn() },
  contentClaim: { findMany: vi.fn() },
  prospectusVersion: { findMany: vi.fn() },
  legalReview: { findMany: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma: db }));
const loadInbox = vi.hoisted(() => vi.fn());
vi.mock('@/lib/approvals/inbox', () => ({ loadSeen: loadInbox, recentRevisions: async () => [] }));

import InboxPage from '../inbox/page';
import KlaimPage from './page';
import KlaimBaruPage from './baru/page';
import ProspektusPage from './prospektus/page';
import HukumPage from './hukum/page';
import HukumCetakPage from './hukum/cetak/page';
import KlaimDetailPage from './[id]/page';
import KontenPage from '../konten/page';
import KontenBaruPage from '../konten/baru/page';
import KontenDetailPage from '../konten/[id]/page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
const DIREKSI = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
const params = (id: string) => Promise.resolve({ id });

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const claim = (over: Record<string, unknown> = {}) => ({
  id: CID,
  text: 'Depot buka setiap hari pukul 07.00.',
  category: 'PRODUK',
  sourceKind: 'DOKUMEN',
  sourceRef: 'SOP depot versi 2026-11',
  sourceSha256: null,
  status: 'DRAFT',
  validFrom: '2026-01-01',
  validTo: null,
  submittedAt: null,
  createdBy: OTHER,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  withdrawReason: null,
  figureKey: null,
  prospectusVersionId: null,
  replacesId: null,
  prospectusVersion: null,
  replacedBy: [],
  legalItems: [],
  siteRisk: [],
  content: [],
  _count: { content: 0 },
  events: [{ id: 'e1', kind: 'CREATED', by: OTHER, at: new Date('2026-12-01T00:00:00Z'), note: null }],
  ...over,
});
const VID = '55555555-5555-4555-8555-555555555555';
const VERSION = { id: VID, label: '2026-11', sha256: 'a'.repeat(64), issuedOn: '2026-11-01', supersededOn: null, note: 'Cetakan pertama' };
const post = (over: Record<string, unknown> = {}) => ({
  id: PID,
  scheduledOn: '2026-12-10',
  channel: 'INSTAGRAM',
  format: 'POSTINGAN',
  topic: 'LAYANAN_DEPOT',
  title: 'Jam buka depot',
  body: 'Buka pukul 07.00.',
  visualBrief: 'Foto depot. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.',
  status: 'DRAFT',
  author: 'AGENT_TEMPLATE',
  model: null,
  createdBy: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  submittedAt: null,
  decidedBy: null,
  decidedAt: null,
  rejectNote: null,
  tayangOn: null,
  tayangUrl: null,
  claims: [{ claim: claim({ status: 'APPROVED' }) }],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T03:00:00Z'));
  access.mockResolvedValue(MARKETING);
  keyReady.mockResolvedValue(false);
  db.claim.findMany.mockResolvedValue([claim({ status: 'APPROVED' })]);
  db.claim.findUnique.mockResolvedValue(claim());
  db.contentItem.findMany.mockResolvedValue([post()]);
  db.contentItem.findUnique.mockResolvedValue(post());
  db.contentClaim.findMany.mockResolvedValue([]);
  db.prospectusVersion.findMany.mockResolvedValue([VERSION]);
  db.legalReview.findMany.mockResolvedValue([]);
});

describe('/klaim', () => {
  it('lists the claims with their source and a chip for the ones valid today, with a write link for Marketing', async () => {
    const text = await show(KlaimPage({ searchParams: q() }));
    expect(text).toContain('Registri klaim');
    expect(text).toContain('Setiap klaim yang dipakai di konten harus punya sumber.');
    expect(text).toContain('Depot buka setiap hari pukul 07.00.');
    expect(text).toContain('Dokumen: SOP depot versi 2026-11');
    expect(text).toContain('Berlaku hari ini');
    expect(text).toContain('Klaim baru');
    expect(await axe.run(document.body, AXE).then((r) => r.violations.map((v) => v.id))).toEqual([]);
  });

  it('is read only for FINANCE: no write link', async () => {
    access.mockResolvedValue(FINANCE);
    const text = await show(KlaimPage({ searchParams: q() }));
    expect(text).toContain('Depot buka setiap hari pukul 07.00.');
    expect(text).not.toContain('Klaim baru');
  });

  it('shows the existing gate to a role without aiTeamRead, and reads nothing', async () => {
    access.mockResolvedValue({ kind: 'none' });
    const text = await show(KlaimPage({ searchParams: q() }));
    expect(text).toContain('Anda belum punya akses ke Tim AI.');
    expect(db.claim.findMany).not.toHaveBeenCalled();
    access.mockResolvedValue({ kind: 'unavailable' });
    expect(await show(KlaimPage({ searchParams: q() }))).toContain('Akses Tim AI tidak bisa dibaca sekarang.');
  });

  it('says there is none instead of a table when there are no claims, and ignores a filter it does not know', async () => {
    db.claim.findMany.mockResolvedValue([]);
    expect(await show(KlaimPage({ searchParams: q({ status: 'HACK', kategori: 'X' }) }))).toContain('Belum ada klaim');
    expect(db.claim.findMany.mock.calls[1]![0].where).toEqual({});
  });

  it('shows the result code of an action as its fixed text only', async () => {
    expect(await show(KlaimPage({ searchParams: q({ e: 'SAME_PERSON' }) }))).toContain('Klaim disetujui orang lain, bukan penulis atau penyunting terakhirnya.');
    expect(await show(KlaimPage({ searchParams: q({ e: 'STALE' }) }))).toContain('Klaim berubah sejak Anda membukanya.');
    expect(await show(KlaimPage({ searchParams: q({ e: '<script>' }) }))).not.toContain('<script>');
  });
});

describe('/klaim/baru and /klaim/[id]', () => {
  it('gives Marketing the form and FINANCE a notice', async () => {
    expect(await show(KlaimBaruPage({ searchParams: q() }))).toContain('Simpan sebagai draf');
    access.mockResolvedValue(FINANCE);
    const text = await show(KlaimBaruPage({ searchParams: q() }));
    expect(text).not.toContain('Simpan sebagai draf');
    expect(text).toContain('hanya boleh melihat');
  });

  it('shows a draft its writer may edit and submit, without an approve button for the writer', async () => {
    db.claim.findUnique.mockResolvedValue(claim({ createdBy: ME }));
    const text = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(text).toContain('Simpan');
    expect(text).toContain('Ajukan');
    expect(text).not.toContain('Setujui');
  });

  it('gives a manager Setujui on a submitted draft of someone else, and not on their own', async () => {
    access.mockResolvedValue(DIREKSI);
    db.claim.findUnique.mockResolvedValue(claim({ submittedAt: new Date('2026-12-01T01:00:00Z') }));
    expect(await show(KlaimDetailPage({ params: params(CID), searchParams: q() }))).toContain('Setujui');
    expect(document.querySelector('input[name="v"]')?.getAttribute('value')).toMatch(/^[0-9a-f]{16}$/);
    db.claim.findUnique.mockResolvedValue(claim({ createdBy: ME, submittedAt: new Date('2026-12-01T01:00:00Z') }));
    const own = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(own).not.toContain('Setujui');
    expect(own).toContain('orang lain yang menyetujuinya');
  });

  it('locks an approved claim (no edit form) and offers a manager Tarik klaim with a reason', async () => {
    access.mockResolvedValue(DIREKSI);
    db.claim.findUnique.mockResolvedValue(claim({ status: 'APPROVED' }));
    const text = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(text).toContain('Tarik klaim');
    expect(text).toContain('Alasan menarik');
    expect(text).not.toContain('Simpan');
    access.mockResolvedValue(MARKETING);
    expect(await show(KlaimDetailPage({ params: params(CID), searchParams: q() }))).not.toContain('Tarik klaim');
  });

  it('shows where an approved claim is used, live items first, with a link to each', async () => {
    db.claim.findUnique.mockResolvedValue(claim({ status: 'APPROVED' }));
    db.contentClaim.findMany.mockResolvedValue([
      { content: { id: PID, title: 'Jam buka depot', status: 'DRAFT', scheduledOn: '2026-12-10' } },
      { content: { id: OTHER, title: 'Kabar Desember', status: 'TAYANG', scheduledOn: '2026-12-01' } },
    ]);
    const text = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(text).toContain('Dipakai di');
    expect(text.indexOf('Kabar Desember')).toBeLessThan(text.indexOf('Jam buka depot'));
    expect(text).toContain('TAYANG (aktif)');
    expect(document.querySelector(`a[href="/konten/${PID}"]`)).not.toBeNull();
    db.contentClaim.findMany.mockResolvedValue([]);
    expect(await show(KlaimDetailPage({ params: params(CID), searchParams: q() }))).toContain('Belum ada naskah yang mengutip klaim ini.');
  });

  it('offers a replacement to whoever may write claims, the end day form and withdrawal only to a manager, and none on a draft', async () => {
    db.claim.findUnique.mockResolvedValue(claim({ status: 'APPROVED' }));
    const marketing = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(marketing).toContain('Buat klaim pengganti');
    expect(document.querySelector(`a[href="/klaim/baru?pengganti=${CID}"]`)).not.toBeNull();
    expect(marketing).not.toContain('Ubah hari akhir');
    access.mockResolvedValue(DIREKSI);
    const direksi = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(direksi).toContain('Ubah hari akhir');
    expect(document.querySelector('input[name="hariAkhir"]')).not.toBeNull();
    access.mockResolvedValue(FINANCE);
    const finance = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(finance).not.toContain('Buat klaim pengganti');
    expect(finance).not.toContain('Ubah hari akhir');
    access.mockResolvedValue(MARKETING);
    db.claim.findUnique.mockResolvedValue(claim());
    const draft = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(draft).not.toContain('Buat klaim pengganti');
    expect(draft).not.toContain('Ubah hari akhir');
  });

  it('shows the figure, its prospectus version and the replacement links of a claim', async () => {
    db.claim.findUnique.mockResolvedValue(
      claim({ status: 'APPROVED', category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', figureKey: 'paket.owner.modal', prospectusVersion: { label: '2026-11' }, replacesId: OTHER, replacedBy: [{ id: PID, status: 'APPROVED' }] }),
    );
    const text = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(text).toContain('paket.owner.modal');
    expect(text).toContain('2026-11');
    expect(text).toContain('Menggantikan');
    expect(text).toContain('Diganti oleh');
    expect(document.querySelector(`a[href="/klaim/${PID}"]`)).not.toBeNull();
  });

  it('opens the figure fieldset of a draft with a key, listing the registered versions', async () => {
    db.claim.findUnique.mockResolvedValue(claim({ createdBy: ME, figureKey: 'paket.owner.modal' }));
    expect(await show(KlaimDetailPage({ params: params(CID), searchParams: q() }))).toContain('Angka resmi (opsional)');
    expect(document.querySelector('details')?.hasAttribute('open')).toBe(true);
    expect(document.querySelector('select[name="versiProspektus"]')?.textContent).toContain('2026-11');
    expect(document.querySelector('input[name="kunciAngka"]')?.getAttribute('value')).toBe('paket.owner.modal');
  });

  it('prefills the replacement form from an approved claim and keeps the link to it, and ignores one that is not approved', async () => {
    db.claim.findUnique.mockResolvedValue(claim({ status: 'APPROVED' }));
    const text = await show(KlaimBaruPage({ searchParams: q({ pengganti: CID }) }));
    expect(text).toContain('Klaim pengganti');
    expect(text).toContain('Menggantikan: Depot buka setiap hari pukul 07.00.');
    expect(document.querySelector('input[name="penggantiId"]')?.getAttribute('value')).toBe(CID);
    expect((document.querySelector('textarea[name="teks"]') as HTMLTextAreaElement).defaultValue).toContain('Depot buka');
    expect(document.querySelector('input[name="berlakuDari"]')?.getAttribute('value')).toBeNull();
    db.claim.findUnique.mockResolvedValue(claim({ status: 'WITHDRAWN' }));
    await show(KlaimBaruPage({ searchParams: q({ pengganti: CID }) }));
    expect(document.querySelector('input[name="penggantiId"]')).toBeNull();
    db.claim.findUnique.mockClear();
    await show(KlaimBaruPage({ searchParams: q({ pengganti: 'x' }) }));
    expect(db.claim.findUnique).not.toHaveBeenCalled();
  });

  it('is not found for an id that is not an id, or a claim that is not there', async () => {
    await expect(KlaimDetailPage({ params: params('x'), searchParams: q() })).rejects.toThrow('NOT_FOUND');
    db.claim.findUnique.mockResolvedValue(null);
    await expect(KlaimDetailPage({ params: params(CID), searchParams: q() })).rejects.toThrow('NOT_FOUND');
  });
});

describe('/klaim/prospektus', () => {
  it('lists the versions with the current one marked, and gives only a manager the register form', async () => {
    const text = await show(ProspektusPage({ searchParams: q() }));
    expect(text).toContain('Versi prospektus');
    expect(text).toContain('2026-11');
    expect(text).toContain('Berlaku');
    expect(text).toContain('a'.repeat(64));
    expect(text).not.toContain('Daftarkan versi baru');
    access.mockResolvedValue(DIREKSI);
    expect(await show(ProspektusPage({ searchParams: q() }))).toContain('Daftarkan versi baru');
    expect(document.querySelector('input[name="hash"]')).not.toBeNull();
    expect(await axe.run(document.body, AXE).then((r) => r.violations.map((v) => v.id))).toEqual([]);
  });

  it('says there is none, shows a superseded version with its end, and is gated like the registry', async () => {
    db.prospectusVersion.findMany.mockResolvedValue([]);
    expect(await show(ProspektusPage({ searchParams: q() }))).toContain('Belum ada versi prospektus');
    db.prospectusVersion.findMany.mockResolvedValue([{ ...VERSION, supersededOn: '2026-12-01' }]);
    const text = await show(ProspektusPage({ searchParams: q({ ok: 'VERSION_ADDED' }) }));
    expect(text).toContain('Diganti');
    expect(text).toContain('Versi prospektus didaftarkan.');
    access.mockResolvedValue({ kind: 'none' });
    db.prospectusVersion.findMany.mockClear();
    expect(await show(ProspektusPage({ searchParams: q() }))).toContain('Anda belum punya akses ke Tim AI.');
    expect(db.prospectusVersion.findMany).not.toHaveBeenCalled();
  });
});

describe('/konten', () => {
  it('lists the next four weeks by day with the channel, topic, author kind and status chip', async () => {
    const text = await show(KontenPage({ searchParams: q() }));
    expect(text).toContain('Kalender konten');
    expect(text).toContain('Jam buka depot');
    expect(text).toContain('Instagram · Layanan depot · Agen (templat)');
    expect(text).toContain('Draf');
    expect(text).toContain('Tambah naskah');
    expect(text).toContain('Tayang sesudah disetujui.');
    expect(await axe.run(document.body, AXE).then((r) => r.violations.map((v) => v.id))).toEqual([]);
  });

  it('says the model cannot be used while there is a key but no legal entity for the answer trail', async () => {
    keyReady.mockResolvedValue(true);
    const saved = process.env.LEAD_FORM_LEGAL_ENTITY_ID;
    delete process.env.LEAD_FORM_LEGAL_ENTITY_ID;
    expect(await show(KontenPage({ searchParams: q() }))).toContain('Agen memakai templat: badan hukum untuk jejak jawaban AI belum diatur.');
    process.env.LEAD_FORM_LEGAL_ENTITY_ID = '00000000-0000-4000-8000-000000000080';
    expect(await show(KontenPage({ searchParams: q() }))).not.toContain('badan hukum untuk jejak jawaban AI');
    if (saved === undefined) delete process.env.LEAD_FORM_LEGAL_ENTITY_ID;
    else process.env.LEAD_FORM_LEGAL_ENTITY_ID = saved;
  });

  it('says the agent runs on templates while no key is set, and stops saying it once there is one', async () => {
    expect(await show(KontenPage({ searchParams: q() }))).toContain('Naskah dari agen memakai templat sampai HQ memasukkan kunci LLM. Semua aturan klaim tetap berlaku.');
    keyReady.mockResolvedValue(true);
    expect(await show(KontenPage({ searchParams: q() }))).not.toContain('memakai templat sampai HQ');
  });

  it('is read only for FINANCE and gated for a role without aiTeamRead', async () => {
    access.mockResolvedValue(FINANCE);
    expect(await show(KontenPage({ searchParams: q() }))).not.toContain('Tambah naskah');
    db.contentItem.findMany.mockClear();
    access.mockResolvedValue({ kind: 'none' });
    expect(await show(KontenPage({ searchParams: q() }))).toContain('Anda belum punya akses ke Tim AI.');
    expect(db.contentItem.findMany).not.toHaveBeenCalled();
  });

  it('ignores a filter it does not know', async () => {
    await show(KontenPage({ searchParams: q({ status: 'HACK', kanal: 'HACK' }) }));
    expect(db.contentItem.findMany.mock.calls[0]![0].where).toEqual({ scheduledOn: { gte: '2026-12-02', lt: '2026-12-30' } });
  });
});

describe('/konten/baru and /konten/[id]', () => {
  it('gives Marketing the form with the approved claims to cite, and FINANCE a notice', async () => {
    const text = await show(KontenBaruPage({ searchParams: q() }));
    expect(text).toContain('Klaim yang dikutip');
    expect(text).toContain('Depot buka setiap hari pukul 07.00.');
    access.mockResolvedValue(FINANCE);
    expect(await show(KontenBaruPage({ searchParams: q() }))).not.toContain('Simpan sebagai draf');
  });

  it('shows a draft for editing with Ajukan, and the automatic checks', async () => {
    const text = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(text).toContain('Ubah naskah');
    expect(text).toContain('Ajukan');
    expect(text).toContain('Lolos: semua angka berasal dari klaim yang dikutip');
  });

  it('shows a pending post a manager can approve or reject, and no approval while a check fails', async () => {
    access.mockResolvedValue(DIREKSI);
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'PENDING', submittedAt: new Date('2026-12-01T01:00:00Z') }));
    const ok = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(ok).toContain('Setujui');
    expect(ok).toContain('Tolak');
    expect(document.querySelector('input[name="v"]')?.getAttribute('value')).toMatch(/^[0-9a-f]{16}$/);
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'PENDING', submittedAt: new Date('2026-12-01T01:00:00Z'), claims: [{ claim: claim({ status: 'WITHDRAWN' }) }] }));
    const blocked = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(blocked).not.toContain('Setujui');
    expect(blocked).toContain('Belum lolos: semua klaim yang dikutip disetujui');
  });

  it('says to find another approver for a person\'s own draft', async () => {
    access.mockResolvedValue(DIREKSI);
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'PENDING', author: 'PERSON', createdBy: ME, submittedAt: new Date('2026-12-01T01:00:00Z') }));
    const text = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(text).toContain('orang lain yang menyetujuinya');
    expect(text).not.toContain('Setujui');
  });

  it('says a post approved by the checks was approved automatically, with no name and no "null"', async () => {
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'APPROVED', author: 'AGENT_TEMPLATE', createdBy: null, decidedBy: null, decidedAt: new Date('2026-12-02T00:15:00Z') }));
    const text = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(text).toContain('Disetujui otomatis: lulus semua pemeriksaan.');
    expect(text).not.toContain('oleh null');
    expect(text).toContain('Tandai sudah tayang');
  });

  it('offers "Tarik kembali" only on an automatic approval, to a person who may decide', async () => {
    const auto = { status: 'APPROVED', decidedBy: null, decidedAt: new Date('2026-12-02T00:15:00Z') };
    const shown = async (over: Record<string, unknown>) => {
      db.contentItem.findUnique.mockResolvedValue(post({ ...auto, ...over }));
      return (await show(KontenDetailPage({ params: params(PID), searchParams: q() }))).includes('Tarik kembali');
    };
    expect(await shown({})).toBe(false); // Marketing does not decide
    access.mockResolvedValue(DIREKSI);
    expect(await shown({})).toBe(true);
    expect(await shown({ decidedBy: OTHER })).toBe(false);
    expect(await shown({ status: 'TAYANG', tayangOn: '2026-12-10' })).toBe(false);
    expect(await shown({ status: 'DRAFT', decidedAt: null })).toBe(false);
  });

  it('offers "Tandai sudah tayang" only once approved, and says it records only', async () => {
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'APPROVED' }));
    const text = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(text).toContain('Tandai sudah tayang');
    expect(text).toContain('Mencatat tidak menayangkan apa pun');
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'TAYANG', tayangOn: '2026-12-10', tayangUrl: 'https://instagram.com/p/x' }));
    const done = await show(KontenDetailPage({ params: params(PID), searchParams: q() }));
    expect(done).not.toContain('Tandai sudah tayang');
    expect(done).toContain('Sudah tayang');
  });
});

describe('/inbox with claims and posts', () => {
  it('shows a CLAIM and a CONTENT item with their automatic checks', async () => {
    access.mockResolvedValue(DIREKSI);
    const due = new Date('2026-12-05T00:00:00Z');
    loadInbox.mockResolvedValue([
      { kind: 'CLAIM', id: CID, title: 'Klaim: Depot buka', createdAt: due, dueAt: due, href: `/klaim/${CID}`, depotId: null, mine: true, overdue: false, escalatedTo: null, checks: [{ result: 'pass', text: 'Teks klaim tidak memuat kata terlarang', automatic: true }, { result: 'manual', text: 'Sumber klaim sudah dibuka dan isinya cocok' }] },
      { kind: 'CONTENT', id: PID, title: 'Naskah INSTAGRAM, tayang 2026-12-10: Jam buka', createdAt: due, dueAt: due, href: `/konten/${PID}`, depotId: null, mine: true, overdue: true, escalatedTo: 'DIREKTUR', checks: [{ result: 'fail', text: 'Semua klaim yang dikutip disetujui dan berlaku pada tanggal tayang', automatic: true }, { result: 'manual', text: 'Naskah sudah dibaca dan sesuai aturan' }] },
    ]);
    const text = await show(InboxPage({}));
    expect(text).toContain('Klaim');
    expect(text).toContain('Naskah konten');
    expect(text).toContain('Teks klaim tidak memuat kata terlarang');
    expect(text).toContain('dieskalasi ke DIREKTUR');
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'PENDING', videoAsset: null }));
    const opened = await show(InboxPage({ searchParams: q({ item: `CONTENT:${PID}` }) }));
    expect(opened).toContain('Belum lolos');
    expect(opened).toContain('Belum bisa disetujui');
  });
});

const REVIEW = { reviewedOn: '2026-12-01', recordedAt: new Date('2026-12-01T00:00:00Z'), validUntil: null, reviewerName: 'Sari Wulandari', reviewerOrg: 'Kantor Hukum Satu', recordedBy: OTHER };
const money = (over: Record<string, unknown> = {}) => claim({ status: 'APPROVED', category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', ...over });

describe('legal chips, expiry banner and reminders', () => {
  it('shows "Belum ditinjau hukum" on a legal-required claim, "Lolos" once cleared', async () => {
    db.claim.findMany.mockResolvedValue([money(), money({ id: PID, text: 'Dukungan setiap hari.', legalItems: [{ outcome: 'CLEARED', review: REVIEW }] }), claim({ id: VID, status: 'APPROVED', text: 'Plain produk.' })]);
    const text = await show(KlaimPage({ searchParams: q() }));
    expect(text).toContain('Belum ditinjau hukum');
    expect(text).toContain('Lolos tinjauan hukum');
  });

  it('counts "lolos dengan perubahan" as not cleared on the detail page and lists the review', async () => {
    db.claim.findUnique.mockResolvedValue(money({ legalItems: [{ id: 'i1', outcome: 'CLEARED_WITH_CHANGES', note: 'ubah kata', review: REVIEW }] }));
    const text = await show(KlaimDetailPage({ params: params(CID), searchParams: q() }));
    expect(text).toContain('Lolos dengan perubahan (buat klaim pengganti)');
    expect(text).toContain('Sari Wulandari, Kantor Hukum Satu');
    expect(text).not.toContain('Lolos tinjauan hukum');
  });

  it('warns on /klaim when a claim ends inside its window', async () => {
    db.claim.findMany.mockResolvedValue([money({ validTo: '2026-12-20', content: [{ content: { status: 'TAYANG' } }] })]);
    const text = await show(KlaimPage({ searchParams: q() }));
    expect(text).toContain('1 klaim akan berakhir dalam 14 hari');
  });

  it('lists "Pengingat" in /inbox for Marketing only when a live post cites the claim', async () => {
    loadInbox.mockResolvedValue([]);
    db.claim.findMany.mockResolvedValue([money({ validTo: '2026-12-12', content: [{ content: { status: 'TAYANG' } }, { content: { status: 'APPROVED' } }] })]);
    const text = await show(InboxPage({}));
    expect(text).toContain('Pengingat');
    expect(text).toContain('Klaim berakhir Sabtu, 12 Desember 2026 dan dikutip 2 naskah. Ganti atau perpanjang sebelum hari itu.');
    db.claim.findMany.mockResolvedValue([money({ validTo: '2026-12-12', content: [{ content: { status: 'DRAFT' } }] })]);
    expect(await show(InboxPage({}))).not.toContain('Pengingat');
    access.mockResolvedValue(FINANCE);
    db.claim.findMany.mockResolvedValue([money({ validTo: '2026-12-12', content: [{ content: { status: 'TAYANG' } }] })]);
    expect(await show(InboxPage({}))).not.toContain('Pengingat');
  });
});

describe('/klaim/hukum', () => {
  const review = { id: 'r1', reviewerName: 'Sari Wulandari', reviewerOrg: 'Kantor Hukum Satu', docRef: 'Pendapat hukum 12/2026', docSha256: 'b'.repeat(64), reviewedOn: '2026-12-01', validUntil: '2027-06-01', scopeNote: 'Klaim keuangan', items: [{ id: 'i1', outcome: 'CLEARED_WITH_CHANGES', note: 'ubah kata', claim: { id: CID, text: 'Modal paket owner.' } }] };

  it('lists the reviews to everyone who reads, and shows the record form only to a manager', async () => {
    db.legalReview.findMany.mockResolvedValue([review]);
    db.claim.findMany.mockResolvedValue([money()]);
    const read = await show(HukumPage({ searchParams: q() }));
    expect(read).toContain('Sari Wulandari, Kantor Hukum Satu');
    expect(read).toContain('Lolos dengan perubahan (belum dihitung lolos): Modal paket owner. (ubah kata)');
    expect(read).not.toContain('Catat tinjauan hukum');
    access.mockResolvedValue(DIREKSI);
    const manage = await show(HukumPage({ searchParams: q() }));
    expect(manage).toContain('Catat tinjauan hukum');
    expect(document.querySelector(`select[name="hasil-${CID}"]`)).not.toBeNull();
    expect(await axe.run(document.body, AXE).then((r) => r.violations.map((v) => v.id))).toEqual([]);
  });

  it('prints the claims not yet cleared', async () => {
    db.claim.findMany.mockResolvedValue([money()]);
    const text = await show(HukumCetakPage());
    expect(text).toContain('Klaim untuk ditinjau hukum');
    expect(text).toContain('Depot buka setiap hari pukul 07.00.');
    expect(text).toContain('Belum ditinjau hukum');
  });
});
