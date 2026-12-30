// @vitest-environment jsdom
// AK-4d: the blocks and pages of Tim AI against a fake database and fake reads. A block is an async server component, so
// each is awaited on its own (a Suspense with an async child renders its fallback in static markup).
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BriefingBody } from '@/lib/agents/briefing';
import type { ApprovalKind } from '@/lib/approvals/rules';
import type { TimRow } from '@/lib/agents/tim-load';
import { Run } from '@/lib/read/load';

const m = vi.hoisted(() => ({
  access: { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' } as Record<string, unknown>,
  tim: null as unknown,
  crm: null as unknown,
  db: {} as Record<string, unknown>,
  rows: (v: () => unknown) => async () => {
    const x = v();
    return x instanceof Error ? Promise.reject(x) : x;
  },
}));
const fail = () => Promise.reject(new Error('down'));

vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => m.access }));
vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({ sub: 'x', role: 'DIREKTUR', depotId: null, exp: 0, token: 'jwt' }) }));
vi.mock('@/lib/agents/tim-load', () => ({ timOfRequest: m.rows(() => m.tim) }));
vi.mock('@/lib/ringkasan/inbox', () => ({ readCrm: m.rows(() => m.crm) }));
vi.mock('@/lib/db', () => ({
  prisma: new Proxy({}, { get: (_t, k: string) => m.db[k] }),
}));
vi.mock('./actions', () => ({
  startAgentAction: async () => undefined,
  stopAgentAction: async () => undefined,
  stopAllAction: async () => undefined,
  setCapAction: async () => undefined,
  draftPlaybookAction: async () => undefined,
  approvePlaybookAction: async () => undefined,
  approveTargetAction: async () => undefined,
  rejectTargetAction: async () => undefined,
  flagAction: async () => undefined,
  opsFlagAction: async () => undefined,
  financeSettingsAction: async () => undefined,
  assistantSwitchAction: async () => undefined,
  composeBriefingAction: async () => undefined,
  acceptSuggestionAction: async () => undefined,
  ignoreSuggestionAction: async () => undefined,
  decideCapAction: async () => undefined,
  setAssistantCapAction: async () => undefined,
  llmPrimaryAction: async () => undefined,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

import BriefingPage from '../briefing/page';
import AgentPage from './[id]/page';
import * as blocks from './blocks';
import type { Brief } from './blocks';
import TimAiPage from './page';
import { AgentScreen, BriefingScreen } from '../kit/tim-ai-screens';

const NOW = new Date('2026-11-18T03:00:00Z'); // 10.00 WIB, Rabu 18 Nov 2026
const session = { token: 'jwt', role: 'DIREKTUR' };
const run = () => new Run({} as never, NOW.getTime(), 'DIREKTUR', '/briefing');
const E1 = '00000000-0000-4000-8000-000000000001';
const ALL_KINDS: ApprovalKind[] = ['PLAYBOOK', 'TARGET', 'FLAG', 'CLAIM', 'CONTENT', 'SITUS', 'TEMPLAT', 'REKENING', 'IKLAN', 'PLAFON_AGEN'];
// The stored briefing as the 06.30 job writes it (src/lib/agents/briefing.ts), for the day of NOW.
const BODY: BriefingBody = {
  v: 1,
  day: '2026-11-18',
  composedAt: '2026-11-18T00:00:00.000Z', // 07.00 WIB, 3 hours before NOW
  decide: [
    { kind: 'PLAYBOOK', id: 'a', title: 'Playbook Konten, versi 3', createdAt: '2026-11-17T09:00:00.000Z', dueAt: '2026-11-19T09:00:00.000Z' },
    { kind: 'TARGET', id: 'b', title: 'Target mingguan Iklan', createdAt: '2026-11-17T09:00:00.000Z', dueAt: '2026-11-17T09:00:00.000Z' },
  ],
  agents: [
    { id: 'iklan', name: 'Iklan', title: 'Agen Iklan di 95% plafon bulan ini', body: 'Rp1,42 jt dari Rp1,50 jt per 18 Nov. Dengan laju 7 hari terakhir, plafon terlewati sekitar 20 Nov dan agen berhenti otomatis.', source: 'Sumber: log biaya platform agen. Data per 07.00 WIB.' },
    { id: 'proposal', name: 'Proposal', title: 'Kerja terakhir agen Proposal gagal, 18 Nov 07.40 WIB.', body: 'Buka halaman agen untuk melihat log kerjanya.', source: 'Sumber: log kerja platform agen. Data per 07.00 WIB.' },
  ],
  off: [
    { id: 'followup', name: 'Follow-up', text: 'Agen ini dimatikan Kantor pusat sejak 12 Nov.' },
    { id: 'penagihan', name: 'Penagihan', text: 'Agen ini dimatikan Keuangan sejak 12 Nov.' },
  ],
  cost: { day: '2026-11-17', yesterdayIdr: 310_000, monthAvgIdr: 293_000 },
  content: { approved: 2, of: 3, revisi: 1, lastWeek: { approved: 1, of: 2 } },
  crm: {
    [E1]: {
      scored: { n: 7, lastWeek: 5 },
      onTime: { onTime: 5, of: 7, complete: true, lastWeek: { onTime: 4, of: 5 } },
      perLead: [{ group: 'Iklan', count: 5, perLead: 'Biaya per lead Rp160.000' }],
      perLeadPrev: { month: '2026-10', perLead: [{ group: 'Iklan', count: 9, perLead: 'Biaya per lead Rp142.000' }] },
      proposals: { sent: 1, withdrawn: 1, lastWeekSent: 0 },
    },
  },
  gbp: false,
};
const brief = (over: Partial<Brief> = {}): Brief => ({ body: BODY, composedAt: new Date(BODY.composedAt), stale: false, kinds: ALL_KINDS, entities: [{ id: E1, name: 'PT Satu' }], manage: true, ...over });
const b = (over: Partial<Brief> = {}) => ({ run: run(), session, brief: brief(over) });
/** The stored body with some parts changed. */
const body = (over: Partial<BriefingBody>): Partial<Brief> => ({ body: { ...BODY, ...over } });

const row = (o: Partial<TimRow> & { id: string }): TimRow => ({
  name: o.id.charAt(0).toUpperCase() + o.id.slice(1),
  bossRole: 'MARKETING',
  description: 'Draft video, feed, dan jadwal konten.',
  built: true,
  chip: 'AKTIF',
  lock: null,
  capIdr: 1_500_000,
  spentIdr: 100_000,
  status: 'BERJALAN',
  lastWork: { kind: 'AD_DRAFT', summary: 'n=1', outcome: 'DONE', at: new Date('2026-11-18T00:55:00Z'), sensitive: false },
  reasons: [],
  needsCheck: false,
  offSince: null,
  lockedAt: null,
  weekSpentIdr: 0,
  lockUnreadable: false,
  lastUnreadable: false,
  approval: null,
  ...o,
});
const FAILED = { kind: 'AD_DRAFT', summary: 'n=1', outcome: 'FAILED', at: new Date('2026-11-18T00:40:00Z'), sensitive: false };
const TEAM = [
  row({ id: 'iklan', spentIdr: 1_420_000, reasons: [{ kind: 'cost', percent: 95 }], needsCheck: true, weekSpentIdr: 400_000 }),
  row({ id: 'followup', name: 'Follow-up', bossRole: 'HEAD_OFFICE', chip: 'DIHENTIKAN', status: 'DIJEDA', lock: { lockedByRole: 'HEAD_OFFICE' }, lockedAt: new Date('2026-11-12T01:00:00Z') }),
  row({ id: 'proposal', lastWork: FAILED, status: 'GAGAL', reasons: [{ kind: 'failed' }], needsCheck: true }),
  row({ id: 'konten', spentIdr: 1_180_000 }),
  row({ id: 'penagihan', chip: 'DIKUNCI_ATASAN', status: 'MATI', bossRole: 'FINANCE', lock: { lockedByRole: 'FINANCE' }, lockedAt: new Date('2026-11-12T01:00:00Z'), lastWork: null }),
  row({ id: 'kepatuhan', built: false, chip: 'BELUM_DIBANGUN', status: 'BELUM_DIBANGUN', capIdr: null, spentIdr: 0, lastWork: null }),
];
const tim = (over: object = {}) => ({ rows: TEAM, teamCapIdr: 7_400_000, teamSpentIdr: 4_980_000, at: NOW, decisions: [], approval: null, yesterday: null, ...over });

async function text(node: Promise<React.ReactNode> | React.ReactNode): Promise<string> {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

beforeAll(() => {
  document.documentElement.lang = 'id';
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = 'https://web.example.test';
  process.env.HYDROMART_API_URL = 'https://api.example.test';
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  m.access = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
  m.tim = tim();
  m.crm = { kind: 'full', settings: false, legalEntities: [{ id: '00000000-0000-4000-8000-000000000001', name: 'PT Satu' }] };
  m.db = {
    teamBriefing: { findUnique: async () => ({ date: '2026-11-18', body: BODY, composedAt: new Date(BODY.composedAt) }), findFirst: async () => null },
    agent: { findUnique: async () => ({ bossRole: 'FINANCE' }) },
    assistantSpendCap: { findUnique: async () => null },
    $queryRaw: async () => [{ spent: '940000000000' }],
    agentWorkLog: {
      findMany: async () => [
        { id: '1', agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', at: new Date('2026-11-18T01:45:00Z'), costMicroIdr: 0n },
        { id: '2', agentId: 'konten', kind: 'AD_DRAFT', summary: 'campaign=c1', outcome: 'FAILED', at: new Date('2026-11-17T08:20:00Z'), costMicroIdr: 0n },
        { id: '3', agentId: 'konten', kind: 'STOPPED', summary: 'by=DIREKTUR', outcome: 'DONE', at: new Date('2026-11-17T08:10:00Z'), costMicroIdr: 0n },
      ],
    },
    playbookVersion: {
      findMany: async () => [
        { id: 'p3', agentId: 'konten', version: 3, body: 'Menambah larangan testimoni', createdBy: 'x', createdAt: NOW, approvedBy: 'y', approvedAt: new Date('2026-11-10T03:00:00Z') },
        { id: 'p2', agentId: 'konten', version: 2, body: 'Logo dan warna merek', createdBy: 'x', createdAt: NOW, approvedBy: 'y', approvedAt: new Date('2026-10-01T03:00:00Z') },
        { id: 'p4', agentId: 'konten', version: 4, body: 'Draf berikutnya', createdBy: 'x', createdAt: NOW, approvedBy: null, approvedAt: null },
      ],
    },
    contentItem: {
      findFirst: async ({ where }: { where: { status: unknown } }) =>
        where.status === 'REJECTED'
          ? { title: 'Draft iklan feed Paket 1', decidedAt: new Date('2026-11-17T10:05:00Z'), rejectNote: 'angka biaya diambil dari prospektus versi lama' }
          : { title: 'Jadwal konten 7 hari', decidedAt: new Date('2026-11-17T04:40:00Z'), rejectNote: null },
    },
    adVariant: { findFirst: async () => null },
    agentSpendCap: { findUnique: async () => ({ monthlyCapMicroIdr: 1_500_000_000_000n }) },
    weeklyTarget: { findMany: async () => [] },
  };
});
afterEach(() => vi.useRealTimers());

describe('the three pages: who may open them', () => {
  const pages: [string, () => Promise<React.ReactNode>][] = [
    ['briefing', () => BriefingPage({})],
    ['tim-ai', () => TimAiPage({})],
    ['tim-ai/konten', () => AgentPage({ params: Promise.resolve({ id: 'konten' }) })],
  ];
  it.each(pages)('%s gives a person without access "Minta akses" and no data', async (_n, page) => {
    m.access = { kind: 'none' };
    const t = await text(page());
    expect(t).toContain('Anda belum punya akses ke Tim AI.');
    expect(document.querySelector('a[href="/minta-akses"]')).not.toBeNull();
    expect(t).not.toContain('Hentikan semua agen');
  });
  it.each(pages)('%s shows nothing while access cannot be read', async (_n, page) => {
    m.access = { kind: 'unavailable' };
    expect(await text(page())).toContain('Akses Tim AI tidak bisa dibaca sekarang.');
  });
  it('the briefing says when it was composed, from the stored row', async () => {
    const t = await text(BriefingPage({}));
    expect(t).toContain('Briefing pagi');
    expect(t).toContain('Data per 07.00 WIB, sudah 3 jam');
    expect(t).toContain('Data per 07.00 WIB, sudah 3 jam. Disusun agen Kepala Tim dari CRM, inbox persetujuan, dan platform agen.');
    expect(t).toContain('Muat ulang');
  });
  it('a stale briefing says so; whoever manages the team may compose it now, the others see the note only', async () => {
    const old = new Date('2026-11-17T00:00:00Z');
    m.db = { ...m.db, teamBriefing: { findUnique: async () => null, findFirst: async () => ({ date: '2026-11-17', body: BODY, composedAt: old }) } };
    const t = await text(BriefingPage({}));
    expect(t).toContain('sudah 27 jam: basi.');
    expect(document.querySelector('button[type="submit"]')?.textContent).toBe('Muat ulang');
    m.access = { kind: 'ok', read: true, manage: false, stop: false, role: 'HEAD_OFFICE' };
    const note = await text(BriefingPage({}));
    expect(note).toContain('basi. Briefing baru disusun otomatis pukul 06.30 WIB.');
    expect(note).not.toContain('Tekan Muat ulang');
    expect(document.querySelector('button[type="submit"]')).toBeNull();
  });
  it('with nothing stored it says the briefing is not made yet, and shows no figure', async () => {
    m.db = { ...m.db, teamBriefing: { findUnique: async () => null, findFirst: async () => null } };
    const t = await text(BriefingPage({}));
    expect(t).toContain('Briefing hari ini belum disusun.');
    expect(t).not.toContain('Perlu keputusan Anda');
    m.db = { ...m.db, teamBriefing: { findUnique: fail, findFirst: fail } };
    expect(await text(BriefingPage({}))).toContain('Briefing belum bisa dibaca sekarang. Ini bukan nol.');
  });
  it('the agent page gives "Contoh hasil" only to konten and iklan, and an unknown agent is not found', async () => {
    expect(await text(AgentPage({ params: Promise.resolve({ id: 'konten' }) }))).toContain('Contoh hasil');
    expect(document.querySelector('a[href="#contoh"]')).not.toBeNull();
    m.tim = tim({ rows: [...TEAM, row({ id: 'riset-pasar' })] });
    expect(await text(AgentPage({ params: Promise.resolve({ id: 'riset-pasar' }) }))).not.toContain('Contoh hasil');
    expect([...document.querySelectorAll('nav[aria-label="Bagian halaman"] a')].map((a) => a.getAttribute('href'))).toEqual(['#ringkasan', '#log', '#playbook']);
    await expect(AgentPage({ params: Promise.resolve({ id: 'tidak-ada' }) })).rejects.toThrow('NOT_FOUND');
  });
});

describe('the weekly targets of an agent', () => {
  const t = (id: string, o: object) => ({ id, weekStart: '2026-11-16', proposal: { runs: 5, lastWeekRuns: 4 }, approvedAt: null, approvedBy: null, rejectedAt: null, rejectedNote: null, ...o });
  // The card is async under a Suspense, so its Safe element is found in the page's tree and awaited on its own.
  type Make = () => Promise<React.ReactNode>;
  const find = (node: unknown): Make | undefined => {
    if (!node || typeof node !== 'object') return undefined;
    const p = (node as { props?: Record<string, unknown> }).props;
    if (p?.title === 'Target mingguan' && typeof p.make === 'function') return p.make as Make;
    for (const child of Object.values(p ?? node)) {
      const hit = find(child);
      if (hit) return hit;
    }
    return undefined;
  };
  const card = async (row: object) => {
    m.db = { ...m.db, weeklyTarget: { findMany: async () => [row] } };
    return text(find(await AgentPage({ params: Promise.resolve({ id: 'konten' }) }))!());
  };
  const buttons = () => [...document.querySelectorAll('button[type="submit"]')].map((x) => x.textContent);

  it('one in force by itself says so and can be rejected, not approved', async () => {
    const out = await card(t('a', { approvedAt: NOW }));
    expect(out).toContain('berlaku otomatis tiap Senin');
    expect(out).toContain('Berlaku otomatis.');
    expect(buttons()).toEqual(['Tolak target']);
    m.access = { kind: 'ok', read: true, manage: false, stop: false, role: 'HEAD_OFFICE' };
    expect(await card(t('a', { approvedAt: NOW }))).toContain('Berlaku otomatis.');
    expect(buttons()).toEqual([]);
  });
  it('one a person approved or rejected shows as before, with no button', async () => {
    expect(await card(t('b', { approvedAt: NOW, approvedBy: 'y' }))).toContain('Disetujui Rabu, 18 November 2026.');
    expect(buttons()).toEqual([]);
    expect(await card(t('c', { rejectedAt: NOW, rejectedNote: 'terlalu tinggi' }))).toContain(': terlalu tinggi');
    expect(buttons()).toEqual([]);
  });
});

describe('the list: access, filter and the figures', () => {
  const switches = () => [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')];
  const access = (a: object) => ({ read: true, manage: false, stop: false, role: 'HR', ...a });

  it('read-only: no "Hentikan semua agen", every switch disabled', async () => {
    const t = await text(blocks.ListTable({ access: access({}), filter: 'semua' }));
    expect(t).not.toContain('Hentikan semua agen');
    expect(switches().length).toBe(5);
    expect(switches().every((s) => s.disabled)).toBe(true);
  });
  it('stop: "Hentikan semua agen" is a link to the confirmation, and a running agent can be stopped', async () => {
    const t = await text(blocks.ListTable({ access: access({ stop: true, role: 'HEAD_OFFICE' }), filter: 'semua' }));
    expect(t).toContain('Hentikan semua agen');
    expect(document.querySelector('a[href="/tim-ai?hentikan=semua"]')).not.toBeNull();
    const byName = (n: string) => [...document.querySelectorAll('li')].find((li) => li.querySelector('h3')?.textContent === n)!;
    expect(byName('Iklan').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(false);
    // Someone with only the stop right may not switch on an agent whose boss locked it, and is told which role locked it.
    expect(byName('Penagihan').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(byName('Penagihan').textContent).toContain('Dikunci Keuangan');
  });
  it('manage: the same link, and a locked agent of another boss can be switched on again only by that boss or Direksi', async () => {
    await text(blocks.ListTable({ access: access({ manage: true, stop: true, role: 'SUPER_ADMIN' }), filter: 'semua' }));
    expect(document.querySelector('a[href="/tim-ai?hentikan=semua"]')).not.toBeNull();
    const byName = (n: string) => [...document.querySelectorAll('li')].find((li) => li.querySelector('h3')?.textContent === n)!;
    expect(byName('Penagihan').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(byName('Follow-up').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    await text(blocks.ListTable({ access: access({ manage: true, stop: true, role: 'DIREKTUR' }), filter: 'semua' }));
    expect(byName('Penagihan').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(false);
  });
  it('writes the status words of the design, once, in every row', async () => {
    const t = await text(blocks.ListTable({ access: access({}), filter: 'semua' }));
    for (const w of ['Berjalan', 'Dijeda oleh manusia', 'Gagal', 'Mati', 'Belum dibangun']) expect(t, w).toContain(w);
    expect(t).toContain('Belum ada kerja tercatat');
    expect(t).toContain('18 Nov 07.55 WIB');
    expect(t).toContain('Atasan: Pemasaran');
    expect(t).toContain('Rp1,42 jt');
    expect(t).toContain('dari Rp1,50 jt');
    expect(t).toContain('95% plafon');
    expect(t).toContain('Hampir habis');
    expect(t).toContain('Perlu dicek');
    expect(t).toContain('Menyiapkan draf iklan');
    expect(t).toContain('Tidak berlaku, agen mati');
    expect(t).toContain('Tidak berlaku, belum dibangun');
    expect(t).toContain('tanpa plafon sendiri');
  });
  it('filters by ?tampil= and counts the three links', async () => {
    const t = await text(blocks.ListTable({ access: access({}), filter: 'dicek' }));
    expect(t).toContain('Semua agen (6)');
    expect(t).toContain('Perlu dicek (2)');
    expect(t).toContain('Dijeda atau mati (2)');
    expect([...document.querySelectorAll('nav[aria-label="Saring agen"] a')].map((a) => a.getAttribute('href'))).toEqual(['/tim-ai', '/tim-ai?tampil=dicek', '/tim-ai?tampil=dijeda']);
    expect([...document.querySelectorAll('ul[aria-label="Daftar agen"] > li')].map((li) => li.querySelector('h3')?.textContent)).toEqual(['Proposal', 'Iklan']);
    await text(blocks.ListTable({ access: access({}), filter: 'dijeda' }));
    expect([...document.querySelectorAll('ul[aria-label="Daftar agen"] > li')].map((li) => li.querySelector('h3')?.textContent)).toEqual(['Follow-up', 'Penagihan']);
  });
  it('writes the four figures, their pace and the caption', async () => {
    const t = await text(blocks.ListKpis());
    expect(t).toContain('Berapa biaya tim agen bulan ini?');
    expect(t).toContain('Rp4,98 jt');
    expect(t).toContain('67% dari plafon Rp7,40 jt');
    expect(t).toContain('Di atas laju plafon berjalan Rp4,19 jt');
    expect(t).toContain('Berapa agen yang bekerja normal?');
    expect(t).toContain('2 dari 5');
    expect(t).toContain('1 dijeda oleh manusia, 1 gagal, 1 mati');
    expect(t).toContain('1 agen belum dibangun');
    expect(t).toContain('Agen mana yang perlu dicek?');
    expect(t).toContain('2 agen');
    expect(t).toContain('Iklan, Proposal');
    expect(t).toContain('Lihat daftar di bawah');
    expect(t).toContain('Biaya: log platform agen, tanpa belanja iklan, 1 s.d. 18 Nov (hari ini belum lengkap). Persetujuan: inbox, 19 Okt s.d. 17 Nov. Data per 10.00 WIB.');
    expect(t).toContain('Seberapa sering hasil agen disetujui?');
    expect(t).toContain('Belum ada data kemarin');
    expect(document.querySelectorAll('section h2').length).toBe(4);
  });
  it('says "Di bawah laju" under the pace, and the headline from the facts', async () => {
    m.tim = tim({ teamSpentIdr: 2_000_000 });
    expect(await text(blocks.ListKpis())).toContain('Di bawah laju plafon berjalan Rp4,19 jt');
    expect(await text(blocks.ListHeadline())).toBe('Kerja terakhir Proposal gagal dan Iklan hampir mencapai plafon.');
    m.tim = tim({ rows: [row({ id: 'konten' })] });
    expect(await text(blocks.ListHeadline())).toBe('Semua agen bekerja normal.');
  });
});

describe('the briefing', () => {
  it('counts what waits for the reader and says the first-contact sentence only to readers of CRM counts', async () => {
    expect(await text(blocks.BriefingHeadline(b()))).toBe('Dua hal menunggu keputusan Anda pagi ini. Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja.');
    expect(await text(blocks.BriefingHeadline(b({ entities: null })))).toBe('Dua hal menunggu keputusan Anda pagi ini.');
  });
  it('counts only the kinds the reader may decide', async () => {
    expect(await text(blocks.BriefingHeadline(b({ kinds: ['TARGET'], entities: null })))).toBe('Satu hal menunggu keputusan Anda pagi ini.');
    expect(await text(blocks.BriefingHeadline(b({ kinds: [], entities: null })))).toBe('Tidak ada hal yang menunggu keputusan Anda pagi ini.');
  });
  it('shows four counters with CRM counts and two without them', async () => {
    await text(blocks.BriefingCounters(b()));
    expect([...document.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Perlu keputusan Anda', 'Agen perlu dicek', 'Lead kemarinLead baru kemarin', 'Dikontak dalam 2 jam kerja']);
    expect([...document.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['2', '2', '7', '5 dari 7']);
    // Only the decisions are blue and only the agents to check amber; the lead counts are ink; the fourth tile is not on a phone.
    const cls = [...document.querySelectorAll('dd')].map((d) => d.className);
    expect([cls[0]!.includes('text-data'), cls[1]!.includes('text-attention-text'), cls[2]!.includes('text-ink'), cls[3]!.includes('text-ink')]).toEqual([true, true, true, true]);
    expect([...document.querySelectorAll('dl > div')].map((d) => d.className.includes('hidden @min-[48rem]:flex'))).toEqual([false, false, false, true]);
    await text(blocks.BriefingCounters(b({ entities: null })));
    expect([...document.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Perlu keputusan Anda', 'Agen perlu dicek']);
  });
  it('adds up the reader\'s own legal entities, and a rekening only inside them', async () => {
    const E2 = '00000000-0000-4000-8000-000000000002';
    const two: Partial<Brief> = {
      ...body({ crm: { ...BODY.crm, [E2]: { scored: { n: 3, lastWeek: 1 }, onTime: { onTime: 1, of: 2, complete: false, lastWeek: { onTime: 0, of: 1 } }, perLead: null } }, decide: [...(BODY.decide ?? []), { kind: 'REKENING', id: 'r', title: 'Rekening resmi BCA', createdAt: BODY.composedAt, dueAt: '2026-11-20T00:00:00.000Z', entityId: E2 }] }),
      entities: [{ id: E1, name: 'PT Satu' }, { id: E2, name: 'PT Dua' }],
    };
    await text(blocks.BriefingCounters(b(two)));
    expect([...document.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['3', '2', '9', '6 dari 9']);
    await text(blocks.BriefingCounters(b({ ...two, entities: [{ id: E1, name: 'PT Satu' }] })));
    expect([...document.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['2', '2', '7', '5 dari 7']);
  });
  it('lists at most 3 decisions, the overdue one first, each with "Buka di inbox"', async () => {
    const at = (id: string, title: string, due: string) => ({ kind: 'PLAYBOOK' as const, id, title, createdAt: '2026-11-17T09:00:00.000Z', dueAt: due });
    const decide = [at('a', 'Satu', '2026-11-19T09:00:00.000Z'), at('b', 'Dua', '2026-11-18T09:00:00.000Z'), at('c', 'Tiga', '2026-11-17T09:00:00.000Z'), at('d', 'Empat', '2026-11-20T09:00:00.000Z')];
    const t = await text(blocks.BriefingDecide(b(body({ decide }))));
    expect(t).toContain('Perlu keputusan Anda');
    expect(t).toContain('Paling banyak 3, urut dari yang paling mendesak.');
    expect([...document.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Tiga', 'Dua', 'Satu']);
    expect([...document.querySelectorAll('a')].filter((a) => a.textContent?.startsWith('Buka di inbox')).length).toBe(3);
    expect(document.querySelector('a[href="/inbox"]')?.textContent).toContain('Lihat inbox');
    expect(t).toContain('Lewat jatuh tempo.');
  });
  it('says "Inbox AI belum bisa dibaca" when the inbox could not be read, not an empty list', async () => {
    expect(await text(blocks.BriefingDecide(b(body({ decide: null }))))).toContain('Inbox AI belum bisa dibaca');
  });
  it('gives one card per agent that needs a check, with its source and "Lihat tim agen"', async () => {
    const t = await text(blocks.BriefingAttention(b()));
    expect(t).toContain('Agen Iklan di 95% plafon bulan ini');
    expect(t).toContain('Rp1,42 jt dari Rp1,50 jt per 18 Nov.');
    expect(t).toContain('Dengan laju 7 hari terakhir, plafon terlewati sekitar 20 Nov dan agen berhenti otomatis.');
    expect(t).toContain('Kerja terakhir agen Proposal gagal, 18 Nov 07.40 WIB.');
    expect(t).toContain('Sumber: log biaya platform agen. Data per 07.00 WIB.');
    expect(t).toContain('Lihat tim agen');
    expect(document.querySelectorAll('li').length).toBe(2);
  });
  it('says all is normal when nothing needs a check, and that the list could not be read when it could not', async () => {
    expect(await text(blocks.BriefingAttention(b(body({ agents: [] }))))).toContain('Semua agen bekerja normal.');
    expect(await text(blocks.BriefingAttention(b(body({ agents: null }))))).toContain('Agen yang perlu dicek belum bisa dibaca. Ini bukan nol.');
  });
  it('shows the rows of yesterday that exist, each with its comparison and source', async () => {
    const t = await text(blocks.BriefingResults(b()));
    expect(t).toContain('Hasil kerja tim kemarin');
    expect(t).toContain('Lead baru disaring dan diberi skor');
    expect(t).toContain('7 lead');
    expect(t).toContain('Selasa lalu 5 lead');
    expect(t).toContain('Kontak pertama dalam 2 jam kerja');
    expect(t).toContain('5 dari 7');
    expect(t).toContain('71%; target 90%');
    expect(t).toContain('Biaya tim agen kemarin');
    expect(t).toContain('Rp310.000');
    expect(t).toContain('Rata-rata harian Nov Rp293.000');
    expect(t).toContain('Selasa, 17 Nov. Pembanding: Selasa sebelumnya atau target.');
    expect(t).toContain('Penerima Lead · CRM, 17 Nov');
    expect(t).toContain('Penerima Lead dan Sales · CRM, 17 Nov');
    expect(t).toContain('Log biaya platform agen, 17 Nov');
  });
  it('says the cost per lead as the Sumber page does (reused, not recomputed), and names what is missing', async () => {
    expect(await text(blocks.BriefingResults(b()))).toMatch(/Biaya per lead iklan.*Rp160\.000.*Okt rata-rata Rp142.000/s);
    const line = (perLead: string) => body({ crm: { [E1]: { ...BODY.crm[E1]!, perLead: [{ group: 'Iklan', count: 0, perLead }] } } });
    expect(await text(blocks.BriefingResults(b(line('Biaya belum diisi'))))).toContain('Isi biaya iklan mingguan di Setelan calon mitra.');
    expect(await text(blocks.BriefingResults(b(line('Belum ada lead'))))).toContain('Belum ada lead iklan bulan ini.');
    const text2 = await text(blocks.BriefingResults(b(body({ crm: { [E1]: { ...BODY.crm[E1]!, perLead: null } } }))));
    expect(text2).toContain('1 baris belum bisa dibaca, bukan nol');
    expect(text2).not.toContain('Biaya per lead iklan');
  });
  it('leaves the CRM rows out for a reader without CRM counts, and names a row that could not be read', async () => {
    const t = await text(blocks.BriefingResults(b({ entities: null })));
    expect(t).not.toContain('Lead baru disaring');
    expect(t).not.toContain('Biaya per lead iklan');
    expect(t).toContain('Biaya tim agen kemarin');
    expect(await text(blocks.BriefingResults(b(body({ crm: { [E1]: { scored: null, onTime: BODY.crm[E1]!.onTime, perLead: BODY.crm[E1]!.perLead } } }))))).toContain('1 baris belum bisa dibaca, bukan nol');
  });
  it('keeps the review row closed while Google Business Profile is off, and says it has no data (not 0) once it is on', async () => {
    const closed = await text(blocks.BriefingResults(b()));
    expect(closed).toContain('Ulasan dijawab');
    expect(closed).toContain('Ulasan Google belum dibuka');
    const open = await text(blocks.BriefingResults(b(body({ gbp: true }))));
    expect(open).toContain('Belum ada data');
    expect(open).not.toContain('Ulasan Google belum dibuka');
  });
  it('names the switched-off agents with the role and the day, then the two questions that stay closed', async () => {
    const t = await text(blocks.BriefingOther(b()));
    expect(t).toContain('Info lainnya');
    expect(t).toContain('Apa yang dikerjakan agen Follow-up kemarin?');
    expect(t).toContain('Belum ada data, bukan nol');
    expect(t).toContain('Agen ini dimatikan Kantor pusat sejak 12 Nov.');
    expect(t).toContain('Agen ini dimatikan Keuangan sejak 12 Nov.');
    expect(t).toContain('Apa isi ulasan yang diteruskan ke CS?');
    expect(t).toContain('Ulasan Google belum dibuka');
    expect(t).toContain('Pertanyaan untuk agen Kepala Tim');
    expect(t).toContain('Tanya jawab dengan Kepala Tim belum aktif.');
    // The switch's name is for whoever manages the team only.
    expect(t).toContain('LLM_ROUTES');
    expect(await text(blocks.BriefingOther(b({ manage: false })))).not.toContain('LLM_ROUTES');
    // No agent off: the card still stands for the two questions.
    expect(await text(blocks.BriefingOther(b(body({ off: [] }))))).toContain('Info lainnya');
  });
  it('stays closed while routed without a cap row (fails closed), and asks nothing', async () => {
    vi.stubEnv('LLM_ROUTES', 'assistant:kepala-tim=anthropic:claude-sonnet-5-5');
    try {
      const t = await text(blocks.BriefingOther(b()));
      expect(t).toContain('Belum aktif: plafon belum diisi');
      expect(t).not.toContain('Berapa lead baru kemarin?');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('shows the question as a form of buttons once routed with a cap row, and asks nothing by being opened', async () => {
    vi.stubEnv('LLM_ROUTES', 'assistant:kepala-tim=anthropic:claude-sonnet-5-5');
    m.db = { ...m.db, assistantSpendCap: { findUnique: async () => ({ monthlyCapMicroIdr: 50_000_000_000n }) }, $queryRaw: async () => [] };
    try {
      const open = await text(blocks.BriefingOther(b()));
      expect(open).toContain('Pilih satu pertanyaan.');
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('ul[aria-label="Pertanyaan yang bisa diajukan"] button')];
      expect(buttons.map((x) => [x.type, x.name])).toEqual(Array(5).fill(['submit', 'tanya']));
      expect(document.querySelector('ul[aria-label="Pertanyaan yang bisa diajukan"] a')).toBeNull(); // a link would be a GET, which a prefetch could spend
      expect(document.querySelector('form')?.getAttribute('method')).not.toBe('get');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('stays closed when routed but the cap is used up, as without a cap row', async () => {
    vi.stubEnv('LLM_ROUTES', 'assistant:kepala-tim=anthropic:claude-sonnet-5-5');
    m.db = { ...m.db, assistantSpendCap: { findUnique: async () => ({ monthlyCapMicroIdr: 50_000_000_000n }) }, $queryRaw: async () => [{ purpose: 'assistant:kepala-tim', spent: '50000000000' }] };
    try {
      const t = await text(blocks.BriefingOther(b()));
      expect(t).toContain('Belum aktif: plafon belum diisi');
      expect(t).not.toContain('Pilih satu pertanyaan.');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('shows the Ulasan row closed for a body without the gbp mark (an old row) and with it false', async () => {
    const old = { ...BODY } as Partial<BriefingBody>;
    delete old.gbp;
    for (const gbp of [false, undefined]) {
      const t = await text(blocks.BriefingResults(b({ body: { ...BODY, gbp } as BriefingBody })));
      expect(t).toContain('Ulasan dijawab');
      expect(t).toContain('Belum dibuka');
      expect(t).not.toContain('Belum ada data');
      expect(await text(blocks.BriefingOther(b({ body: { ...BODY, gbp } as BriefingBody })))).toContain('Ulasan Google belum dibuka');
    }
    expect(await text(blocks.BriefingResults(b({ body: old as BriefingBody })))).toContain('Belum dibuka');
  });
  it('never gives a reader the numbers of another legal entity: per lead, proposals and the CRM rows', async () => {
    const E2 = '00000000-0000-4000-8000-000000000002';
    const other = { scored: { n: 99, lastWeek: 98 }, onTime: { onTime: 97, of: 96, complete: true, lastWeek: { onTime: 1, of: 1 } }, perLead: [{ group: 'Iklan', count: 55, perLead: 'Biaya per lead Rp999.000' }], perLeadPrev: { month: '2026-10', perLead: [{ group: 'Iklan', count: 1, perLead: 'Biaya per lead Rp888.000' }] }, proposals: { sent: 77, withdrawn: 66, lastWeekSent: 44 } };
    const t = await text(blocks.BriefingResults(b(body({ crm: { ...BODY.crm, [E2]: other } }))));
    for (const leak of ['999.000', '888.000', '99 lead', '77 proposal', '97 dari']) expect(t, leak).not.toContain(leak);
    expect(t).toContain('Rp160.000');
    expect(t).toContain('1 proposal');
  });
  it('says the content and proposal rows, and "Belum ada data, bukan nol" when they could not be read', async () => {
    const t = await text(blocks.BriefingResults(b()));
    expect(t).toContain('Konten disetujui untuk terbit');
    expect(t).toContain('2 dari 3 draf');
    expect(t).toContain('1 diminta revisi; Selasa lalu 1 dari 2');
    expect(t).toContain('Konten · inbox persetujuan, 17 Nov');
    expect(t).toContain('Proposal terkirim');
    expect(t).toContain('1 ditarik; Selasa lalu 0 proposal');
    const lost = await text(blocks.BriefingResults(b(body({ content: null, crm: { [E1]: { ...BODY.crm[E1]!, proposals: null } } }))));
    expect(lost.match(/Belum ada data, bukan nol/g)?.length).toBe(2);
  });
  it('falls back to the lead count of this month when there is no month before to compare', async () => {
    const t = await text(blocks.BriefingResults(b(body({ crm: { [E1]: { ...BODY.crm[E1]!, perLeadPrev: null } } }))));
    expect(t).toContain('November, dari 5 lead iklan.');
  });
});

describe('the agent page', () => {
  it('writes the head, the switch caption and its facts', async () => {
    const t = await text(blocks.AgentHeadBlock({ id: 'iklan', access: m.access as never }));
    expect(t).toContain('Agen Iklan');
    expect(t).toContain('Atasan: Pemasaran.');
    expect(t).toContain('Agen Iklan berjalan. Biaya bulan ini 95% dari plafon. Kerja terakhir 18 Nov 07.55 WIB.');
    expect(t).toContain('Mematikan agen menolak panggilan model berikutnya milik agen ini. Panggilan yang sedang berjalan selesai dulu.');
    expect(document.querySelector('a[href="/tim-ai"]')?.textContent).toBe('Tim agen AI');
  });
  it('writes the cost: the share, the same period last month and the running cap', async () => {
    m.tim = tim({ rows: [row({ id: 'konten', spentIdr: 1_180_000 })] });
    const t = await text(blocks.CostBlock({ id: 'konten', now: NOW }));
    expect(t).toContain('Rp1,18 jt dari Rp1,50 jt');
    expect(t).toContain('79% plafon');
    expect(t).toContain('Okt periode sama Rp940.000.');
    expect(t).toContain('Plafon berjalan s.d. 17 Nov Rp850.000, jadi di atas laju.');
    expect(t).toContain('18 Nov belum lengkap');
    expect(t).toContain('Log biaya platform agen, 1 s.d. 18 Nov. Data per 10.00 WIB.');
  });
  it('lists the latest entries with an outcome chip, control entries included as they are', async () => {
    const t = await text(blocks.LogBlock({ id: 'konten', now: NOW, access: m.access as never, bossRole: 'MARKETING' }));
    expect(t).toContain('Apa saja yang dikerjakan agen ini, dari sumber apa?');
    expect(t).toContain('18 Nov 08.45 WIB');
    expect(t).toContain('Menyusun draf konten');
    expect(t).toContain('Agen dihentikan oleh seorang atasan');
    expect(t).toContain('Selesai');
    expect(t).toContain('Gagal');
    expect(t).toContain('3 entri terakhir');
  });
  it('lists the versions with "Berlaku sejak", and keeps the draft out of the list (its approve action is the page\'s)', async () => {
    const t = await text(blocks.PlaybookBlock({ id: 'konten' }));
    expect(t).toContain('Playbook apa yang dipakai, versi berapa?');
    expect(t).toContain('Playbook Konten v3');
    expect(t).toContain('Berlaku sejak 10 Nov 2026.');
    expect(t).toContain('v2');
    expect(t).not.toContain('Draf berikutnya');
  });
  it('shows the latest approved and rejected item with the note as the reason', async () => {
    const t = await text(blocks.ExamplesBlock({ id: 'konten' }));
    expect(t).toContain('Seperti apa hasil yang disetujui dan ditolak?');
    expect(t).toContain('Disetujui 17 Nov 11.40');
    expect(t).toContain('Jadwal konten 7 hari');
    expect(t).toContain('Ditolak 17 Nov 17.05');
    expect(t).toContain('Alasan ditolak: angka biaya diambil dari prospektus versi lama');
  });
});

describe('every block that cannot read is a state, not a crash', () => {
  const dead: [string, () => Promise<React.ReactNode>][] = [
    ['headline', () => blocks.BriefingHeadline(b({ body: null }))],
    ['counters', () => blocks.BriefingCounters(b({ body: null }))],
    ['decide', () => blocks.BriefingDecide(b({ body: null }))],
    ['attention', () => blocks.BriefingAttention(b({ body: null }))],
    ['other', () => blocks.BriefingOther({ ...b(), brief: brief({ body: null }) })],
    ['list headline', () => blocks.ListHeadline()],
    ['kpis', () => blocks.ListKpis()],
    ['table', () => blocks.ListTable({ access: m.access as never, filter: 'semua' })],
    ['head', () => blocks.AgentHeadBlock({ id: 'konten', access: m.access as never })],
    ['cost', () => blocks.CostBlock({ id: 'konten', now: NOW })],
    ['log', () => blocks.LogBlock({ id: 'konten', now: NOW, access: m.access as never, bossRole: 'MARKETING' })],
    ['playbook', () => blocks.PlaybookBlock({ id: 'konten' })],
    ['examples', () => blocks.ExamplesBlock({ id: 'konten' })],
  ];
  it.each(dead)('%s', async (name, make) => {
    m.tim = new Error('down');
    m.crm = new Error('down');
    m.db = new Proxy({}, { get: () => ({ findMany: fail, findFirst: fail, findUnique: fail, count: fail }) }) as Record<string, unknown>;
    const t = await text(blocks.Safe({ title: `Blok ${name}`, make }));
    expect(t).toContain(`Blok ${name} belum bisa dibaca sekarang. Ini bukan nol.`);
  });
  it('results with nothing readable say so', async () => {
    const t = await text(blocks.BriefingResults(b({ entities: [{ id: E1, name: 'PT Satu' }], ...body({ crm: {}, cost: null, gbp: true }) })));
    expect(t).toContain('baris belum bisa dibaca, bukan nol');
  });
});

describe('AI-AK9b on the agent page and the kit', () => {
  const rows = (rules: (string | null)[]) => rules.map((rejectRule) => ({ rejectRule }));
  const seed = (rules: (string | null)[], decided: unknown = null) => {
    m.db = {
      ...m.db,
      contentItem: { ...(m.db.contentItem as object), findMany: async () => rows(rules) },
      agentSuggestionDecision: { findFirst: async () => decided },
    };
  };
  const ago = (access: object) => ({ ...(m.access as object), ...access }) as never;

  it('shows the suggestion from the most frequent reject rule (3 or more), with its basis and both answers', async () => {
    seed(['numbers', 'numbers', 'numbers', 'wording', null]);
    const t = await text(blocks.SuggestionBlock({ id: 'konten', name: 'Konten', access: m.access as never, bossRole: 'MARKETING', now: NOW }));
    expect(t).toContain('Saran agen Konten, bukan keputusan');
    expect(t).toContain('Cocokkan versi prospektus otomatis sebelum draft masuk inbox.');
    expect(t).toContain('Dasar: 3 dari 5 penolakan dalam 30 hari karena versi prospektus. Sumber: inbox persetujuan, 19 Okt s.d. 17 Nov, data per 10.00 WIB.');
    expect(t).toContain('Menerima saran ini mengubah playbook, jadi tetap perlu persetujuan Direktur di inbox.');
    expect([...document.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['Terima', 'Abaikan']);
    expect(document.querySelector('input[name="catatan"]')?.getAttribute('form')).toBe('abaikan-konten');
  });
  it('shows nothing under 3 rejections of one rule, or after a person decided it within 30 days', async () => {
    seed(['numbers', 'numbers', 'wording', 'wording']);
    expect(await text(blocks.SuggestionBlock({ id: 'konten', name: 'Konten', access: m.access as never, bossRole: 'MARKETING', now: NOW }))).toBe('');
    seed(['numbers', 'numbers', 'numbers'], { id: 'x' });
    expect(await text(blocks.SuggestionBlock({ id: 'konten', name: 'Konten', access: m.access as never, bossRole: 'MARKETING', now: NOW }))).toBe('');
  });
  it('gives the buttons to whoever manages the team or is the boss, and the card alone to the rest', async () => {
    seed(['numbers', 'numbers', 'numbers']);
    await text(blocks.SuggestionBlock({ id: 'konten', name: 'Konten', access: ago({ manage: false, role: 'MARKETING' }), bossRole: 'MARKETING', now: NOW }));
    expect(document.querySelectorAll('button').length).toBe(2);
    expect(await text(blocks.SuggestionBlock({ id: 'konten', name: 'Konten', access: ago({ manage: false, role: 'HR' }), bossRole: 'MARKETING', now: NOW }))).toContain('Saran agen Konten');
    expect(document.querySelectorAll('button').length).toBe(0);
  });
  it('puts the suggestion slot on the page of konten and iklan only', async () => {
    expect(await text(AgentPage({ params: Promise.resolve({ id: 'konten' }) }))).toContain('Saran agen Konten, bukan keputusan');
    m.tim = tim({ rows: [...TEAM, row({ id: 'riset-pasar' })] });
    expect(await text(AgentPage({ params: Promise.resolve({ id: 'riset-pasar' }) }))).not.toContain('Saran agen');
  });
  it('writes the open cap proposal with its pace numbers and what approving does, and nothing without one', async () => {
    m.db = { ...m.db, capProposal: { findFirst: async () => ({ id: 'p', agentId: 'konten', month: '2026-11', capMicroIdr: 1_800_000_000_000n, previousCapMicroIdr: 1_500_000_000_000n, spentMicroIdr: 1_420_000_000_000n, weekMicroIdr: 400_000_000_000n, projectedMicroIdr: 1_750_000_000_000n }) } };
    const t = await text(blocks.CapProposalBlock({ id: 'konten', access: m.access as never }));
    expect(t).toContain('Usulan Kepala Tim untuk agen ini');
    expect(t).toContain('Naikkan plafon dari Rp1,50 jt ke Rp1,80 jt untuk sisa November.');
    expect(t).toContain('akhir bulan diperkirakan Rp1,75 jt');
    expect(t).toContain('Menyetujui tidak mengubah saklar atau kunci agen.');
    expect([...document.querySelectorAll('button')].map((x) => x.textContent)).toEqual(['Setujui plafon baru', 'Tolak']);
    await text(blocks.CapProposalBlock({ id: 'konten', access: { ...(m.access as object), manage: false } as never }));
    expect(document.querySelectorAll('button').length).toBe(0);
    m.db = { ...m.db, capProposal: { findFirst: async () => null } };
    expect(await text(blocks.CapProposalBlock({ id: 'konten', access: m.access as never }))).toBe('');
  });
  it('hands the playbook draft its switch-on mark, so the page can say what approving does', async () => {
    m.db = {
      ...m.db,
      playbookVersion: { findMany: async () => [{ id: 'd', agentId: 'konten', version: 4, body: 'Draf dari Kepala Tim', createdBy: 'x', createdAt: NOW, approvedBy: null, approvedAt: null, activateOnApproval: true }] },
    };
    const t = await text(blocks.PlaybookBlock({ id: 'konten', children: ({ drafts }) => <p>{drafts.map((d) => `v${d.version}:${String(d.activate)}`).join(',')}</p> }));
    expect(t).toContain('v4:true');
  });
  it('draws the kit screens with the PDF facts: the proposals among the decisions, the cost per lead, the suggestion and the two closed questions', () => {
    const brief = renderToStaticMarkup(<BriefingScreen navLabel="x" />).replace(/<[^>]*>/g, ' ');
    for (const t of ['Data per 06.30 WIB, sudah 3 jam', 'Naikkan plafon agen Iklan dari Rp1,5 jt ke Rp1,8 jt untuk sisa November?', 'Nyalakan lagi agen Tindak Lanjut', 'Biaya per lead iklan', 'Ulasan Google belum dibuka', 'Pertanyaan untuk agen Kepala Tim', 'Belum aktif']) expect(brief, t).toContain(t);
    const agent = renderToStaticMarkup(<AgentScreen navLabel="x" />).replace(/<[^>]*>/g, ' ');
    for (const t of ['Saran agen Konten, bukan keputusan', 'Terima', 'Abaikan', 'Dasar: 6 dari 9 penolakan dalam 30 hari']) expect(agent, t).toContain(t);
  });
});

describe('the review round: switch captions, unreadable reads, rows and links', () => {
  const sw = (n: string) => [...document.querySelectorAll('ul[aria-label="Daftar agen"] > li')].find((li) => li.querySelector('h3')?.textContent === n)!;
  const only = (r: TimRow[]) => {
    m.tim = tim({ rows: r });
  };
  const hr = { read: true, manage: false, stop: true, role: 'HEAD_OFFICE' };

  it('writes "Dikunci <peran>" only when a lock row exists: a stop by a person without a lock is disabled with no caption', async () => {
    only([row({ id: 'konten', chip: 'DIHENTIKAN', status: 'DIJEDA', lock: null, bossRole: 'MARKETING' })]);
    await text(blocks.ListTable({ access: hr, filter: 'semua' }));
    expect(sw('Konten').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(sw('Konten').textContent).not.toContain('Dikunci');
    only([row({ id: 'konten', chip: 'DIKUNCI_ATASAN', status: 'MATI', lock: { lockedByRole: 'MARKETING' }, bossRole: 'MARKETING' })]);
    await text(blocks.ListTable({ access: hr, filter: 'semua' }));
    expect(sw('Konten').textContent).toContain('Dikunci Pemasaran');
  });

  it('treats an unreadable lock table as locked: the switch is disabled, with no role invented', async () => {
    only([row({ id: 'konten', lockUnreadable: true })]);
    await text(blocks.ListTable({ access: m.access as never, filter: 'semua' }));
    expect(sw('Konten').querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(sw('Konten').textContent).not.toContain('Dikunci');
  });

  it('never lets the switch word contradict the chip', async () => {
    only([
      row({ id: 'konten', chip: 'AKTIF', status: 'BERJALAN' }),
      row({ id: 'iklan', chip: 'AKTIF', status: 'GAGAL', lastWork: FAILED }),
      row({ id: 'riset', name: 'Riset', chip: 'BELUM_AKTIF', status: 'BELUM_AKTIF' }),
      row({ id: 'plafon', name: 'Plafon', chip: 'PLAFON_TERCAPAI', status: 'PLAFON' }),
      row({ id: 'mati', name: 'Mati', chip: 'DIBANGUN_MATI', status: 'MATI' }),
      row({ id: 'jeda', name: 'Jeda', chip: 'DIHENTIKAN', status: 'DIJEDA', lock: { lockedByRole: 'DIREKTUR' } }),
      row({ id: 'kunci', name: 'Kunci', chip: 'DIKUNCI_ATASAN', status: 'MATI', lock: { lockedByRole: 'MARKETING' } }),
    ]);
    await text(blocks.ListTable({ access: m.access as never, filter: 'semua' }));
    const word = (n: string) => sw(n).querySelector('label')?.textContent?.replace('Agen ' + n + ': ', '');
    expect(word('Konten')).toContain('Aktif');
    expect(word('Iklan')).toContain('Aktif');
    expect(word('Riset')).toContain('Menyala');
    expect(word('Plafon')).toContain('Menyala');
    expect(word('Mati')).toContain('Menyala');
    expect(word('Jeda')).toContain('Dijeda');
    expect(word('Kunci')).toContain('Mati');
  });

  it('shows why an agent cannot run here in place of its switch, in the list and on its page', async () => {
    only([row({ id: 'reputasi', chip: 'DIBANGUN_MATI', status: 'MATI', offReason: 'Menunggu persetujuan Google untuk membaca ulasan.' })]);
    expect(await text(blocks.ListTable({ access: m.access as never, filter: 'semua' }))).toContain('Menunggu persetujuan Google');
    expect(document.querySelector('input[role="switch"]')).toBeNull();
    const head = await text(blocks.AgentHeadBlock({ id: 'reputasi', access: m.access as never }));
    expect(head).toContain('Menunggu persetujuan Google');
    expect(head).not.toContain('Mematikan agen');
  });

  it('says the last work could not be read, never "Belum ada kerja tercatat"', async () => {
    only([row({ id: 'konten', lastWork: null, lastUnreadable: true })]);
    const t = await text(blocks.ListTable({ access: m.access as never, filter: 'semua' }));
    expect(t).toContain('Kerja terakhir tidak terbaca');
    expect(t).not.toContain('Belum ada kerja tercatat');
    expect(await text(blocks.AgentHeadBlock({ id: 'konten', access: m.access as never }))).toContain('Kerja terakhir tidak terbaca.');
  });

  it('gives the agent page one state card ("Gagal memuat" with Muat ulang) when the team cannot be loaded', async () => {
    m.tim = new Error('down');
    const t = await text(AgentPage({ params: Promise.resolve({ id: 'konten' }) }));
    expect(t).toContain('Gagal memuat');
    expect(t).toContain('Muat ulang');
  });

  it('says the same period of last month could not be read, instead of dropping the line', async () => {
    only([row({ id: 'konten', spentIdr: 1_180_000 })]);
    m.db = { ...m.db, $queryRaw: fail };
    expect(await text(blocks.CostBlock({ id: 'konten', now: NOW }))).toContain('Periode sama bulan lalu tidak terbaca.');
  });

  it('writes no "null%" and no pace line for a cap of 0', async () => {
    only([row({ id: 'konten', capIdr: 0, spentIdr: 100_000 })]);
    const t = await text(blocks.CostBlock({ id: 'konten', now: NOW }));
    expect(t).not.toContain('null%');
    expect(t).not.toContain('Plafon berjalan');
    const list = await text(blocks.ListTable({ access: m.access as never, filter: 'semua' }));
    expect(list).not.toContain('null%');
    m.tim = tim({ teamCapIdr: 0 });
    const k = await text(blocks.ListKpis());
    expect(k).not.toContain('null%');
    expect(k).not.toContain('laju plafon berjalan');
  });

  it('gives each agent its icon, the phone header row as the link, and the end-of-page stop card only to those who may stop', async () => {
    only([row({ id: 'iklan' }), row({ id: 'tidak-dikenal' })]);
    await text(blocks.ListTable({ access: hr, filter: 'semua' }));
    expect(sw('Iklan').querySelector('a[href="/tim-ai/iklan"] svg')).not.toBeNull();
    expect(sw('Tidak-dikenal').querySelector('a[href="/tim-ai/tidak-dikenal"] svg')).not.toBeNull();
    expect(document.body.textContent).toContain('Perlu menghentikan semua agen?');
    expect(document.body.textContent).toContain('Anda akan diminta konfirmasi sekali lagi.');
    await text(blocks.ListTable({ access: { read: true, manage: false, stop: false, role: 'HR' }, filter: 'semua' }));
    expect(document.body.textContent).not.toContain('Perlu menghentikan semua agen?');
  });

  it('puts the filter pills in the phone words and the KPI icons in front of the questions', async () => {
    await text(blocks.ListTable({ access: m.access as never, filter: 'semua' }));
    expect(document.querySelector('nav[aria-label="Saring agen"]')?.textContent).toContain('Perlu dicek, 2');
    await text(blocks.ListKpis());
    expect([...document.querySelectorAll('section h2')].every((h) => h.querySelector('svg'))).toBe(true);
  });

  it('makes the whole attention row the link to the agent, with no separate "Lihat agen" link', async () => {
    const t = await text(blocks.BriefingAttention(b()));
    expect(t).not.toContain('Lihat agen');
    expect(document.querySelector('li > a[href="/tim-ai/iklan"] svg')).not.toBeNull();
    expect(document.querySelector('li > a[href="/tim-ai/proposal"]')).not.toBeNull();
  });

  it('puts the decision button beside its words from 48rem, with the arrow', async () => {
    await text(blocks.BriefingDecide(b()));
    expect(document.querySelector('li')?.className).toContain('@min-[48rem]:flex-row');
    expect(document.querySelector('li a svg')).not.toBeNull();
  });

  it('keeps the breadcrumb arrow and the cost bar narrow', async () => {
    await text(blocks.AgentHeadBlock({ id: 'iklan', access: m.access as never }));
    expect(document.querySelector('p svg')).not.toBeNull();
    await text(blocks.CostBlock({ id: 'iklan', now: NOW }));
    expect(document.querySelector('.max-w-\\[28rem\\]')).not.toBeNull();
  });
});

// AI-AK9a: the approval figures, the daily snapshot line, the work sentences and the hidden lines.
describe('the approval figures of the list and of an agent', () => {
  const access = (a: object) => ({ read: true, manage: false, stop: false, role: 'HR', ...a }) as never;
  const at = (day: string, h = 10) => new Date(`${day}T0${h - 7}:00:00Z`);
  const approval = (approved: number, rejected: number, before: number | null = null) => ({ counts: { approved, rejected, revisi: 0 }, percent: approved + rejected < 5 ? null : Math.round((approved / (approved + rejected)) * 100), before });

  it('says the percent and its counts, "Sering ditolak" under 70, and "Data belum cukup" under 5 decisions', async () => {
    m.tim = tim({ rows: [row({ id: 'konten', approval: approval(16, 9) }), row({ id: 'iklan', approval: approval(15, 2) }), row({ id: 'baru', approval: approval(1, 1) }), row({ id: 'sepi', approval: approval(0, 0) })] });
    const t = await text(blocks.ListTable({ access: access({}), filter: 'semua' }));
    expect(t).toContain('64%');
    expect(t).toContain('16 dari 25 hasil');
    expect(t).toContain('Sering ditolak');
    expect(t).toContain('88%');
    expect(t).toContain('2 hasil ditinjau');
    expect(t).toContain('belum ada hasil ditinjau');
    expect(t.match(/Sering ditolak/g)).toHaveLength(1);
  });
  it('names an agent under 70% in the headline', async () => {
    m.tim = tim({ rows: [row({ id: 'followup', name: 'Follow-up', approval: approval(14, 10), reasons: [{ kind: 'approval', percent: 58 }], needsCheck: true })] });
    expect(await text(blocks.ListHeadline())).toBe('Follow-up sering ditolak.');
  });
  it('the KPI: the team rate with its movement and "Kemarin 8 dari 11" from the snapshot', async () => {
    m.tim = tim({ approval: { counts: { approved: 197, rejected: 30, revisi: 0 }, percent: 87, before: 82 }, yesterday: { normal: 8, of: 11 } });
    const t = await text(blocks.ListKpis());
    expect(t).toContain('87%');
    expect(t).toContain('197 dari 227 hasil');
    expect(t).toContain('Naik 5 poin dari 30 hari sebelumnya');
    expect(t).toContain('Kemarin 8 dari 11');
  });
  it('an unreadable decisions read is not 0', async () => {
    m.tim = tim({ approval: null, decisions: null, rows: [row({ id: 'konten', approval: null })] });
    expect(await text(blocks.ListKpis())).toContain('Belum terbaca');
    expect(await text(blocks.ApprovalBlock({ id: 'konten' }))).toContain('bukan nol');
    expect(await text(blocks.TrendBlock({ id: 'konten' }))).toContain('bukan nol');
  });
  it('the agent card: percent, target, the 30 days before, the team average and its source days', async () => {
    m.tim = tim({ approval: approval(197, 30), rows: [row({ id: 'konten', approval: approval(16, 9, 71) })] });
    const t = await text(blocks.ApprovalBlock({ id: 'konten' }));
    expect(t).toContain('Hasil disetujui, 30 hari');
    expect(t).toContain('64%');
    expect(t).toContain('Target 85%. 30 hari sebelumnya 71%. Rata-rata tim 87%.');
    expect(t).toContain('Inbox persetujuan, 19 Okt s.d. 17 Nov.');
  });
  it('the trend: three weeks say "Data belum cukup" with the weeks that exist', async () => {
    const week = (day: string, ok: number, no: number) => [...Array(ok).fill('approved'), ...Array(no).fill('rejected')].map((result) => ({ agentId: 'konten', at: at(day), result }));
    m.tim = tim({ decisions: [...week('2026-11-04', 5, 4), ...week('2026-11-11', 6, 3), ...week('2026-11-16', 5, 2)] });
    const t = await text(blocks.TrendBlock({ id: 'konten' }));
    expect(t).toContain('Apakah persetujuan membaik per minggu?');
    expect(t).toContain('Data belum cukup');
    expect(t).toContain('Baru 3 minggu ditinjau: 56%, 67%, 71%. Tren dihitung setelah 6 minggu.');
  });
});

describe('the work log of an agent', () => {
  const access = (a: object) => ({ read: true, manage: false, stop: false, role: 'HR', ...a }) as never;
  const log = (rows: object[]) => (m.db = { ...m.db, agentWorkLog: { findMany: async () => rows } });
  const line = (o: object) => ({ id: 'l', agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', at: new Date('2026-11-18T01:45:00Z'), costMicroIdr: 0n, sources: null, sensitive: false, ...o });

  it('writes the sources of a line, and a neutral sentence for a kind it has no text for, never the raw summary', async () => {
    log([line({ sources: [{ label: 'Prospektus versi 3', ref: 'prospectus:3' }, { label: 'storyboard v2', ref: 'storyboard:2' }] }), line({ id: 'k', kind: 'SOMETHING_NEW', summary: 'secret=1234' })]);
    const t = await text(blocks.LogBlock({ id: 'konten', now: NOW, access: m.access as never, bossRole: 'MARKETING' }));
    expect(t).toContain('Sumber: Prospektus versi 3; storyboard v2.');
    expect(t).toContain('Mencatat pekerjaan');
    expect(t).not.toContain('secret');
  });
  it('hides a sensitive line from a reader without the agent\'s access, and counts it', async () => {
    log([line({ sensitive: true, kind: 'CONTENT_DRAFT', summary: 'n=1' }), line({ id: 'z', kind: 'CONTENT_CALENDAR' })]);
    m.access = { kind: 'ok', read: true, manage: false, stop: false, role: 'HEAD_OFFICE' };
    const t = await text(blocks.LogBlock({ id: 'konten', now: NOW, access: m.access as never, bossRole: 'MARKETING' }));
    expect(t).toContain('1 baris disembunyikan');
    expect(t).not.toContain('Menyusun draf konten');
    expect(t).toContain('Menyusun jadwal konten');
    // The boss, and whoever manages the team, see it.
    expect(await text(blocks.LogBlock({ id: 'konten', now: NOW, access: { ...(m.access as object), role: 'MARKETING' } as never, bossRole: 'MARKETING' }))).toContain('Menyusun draf konten');
    expect(await text(blocks.LogBlock({ id: 'konten', now: NOW, access: { ...(m.access as object), manage: true } as never, bossRole: 'MARKETING' }))).not.toContain('disembunyikan');
  });
  it('the list says "Isi kerja disembunyikan" for a sensitive last line', async () => {
    m.tim = tim({ rows: [row({ id: 'penagihan', bossRole: 'FINANCE', lastWork: { kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', at: new Date('2026-11-18T01:40:00Z'), sensitive: true } })] });
    const t = await text(blocks.ListTable({ access: access({ manage: false, stop: false, role: 'MARKETING' }), filter: 'semua' }));
    expect(t).toContain('Isi kerja disembunyikan');
    expect(t).toContain('hanya Keuangan yang melihat');
    expect(t).not.toContain('Menyusun draf konten');
  });
});

describe('the agent header: rejections of the last 30 days', () => {
  const ap = (approved: number, rejected: number, revisi = 0) => ({ counts: { approved, rejected, revisi }, percent: Math.round((approved / (approved + rejected + revisi)) * 100), before: null });
  const content = (rules: (string | null)[]) => (m.db = { ...m.db, contentItem: { findMany: async () => rules.map((rejectRule) => ({ rejectRule })) } });
  it('names the count and, when one rule covers more than half, the rule', async () => {
    m.tim = tim({ rows: [row({ id: 'konten', approval: ap(16, 3, 6) })] });
    content(['claims', 'claims', 'claims', 'claims', 'claims', 'wording']);
    const t = await text(blocks.AgentHeadBlock({ id: 'konten', access: m.access as never }));
    expect(t).toContain('9 dari 25 hasilnya ditolak dalam 30 hari, sebagian besar karena klaim yang dikutip.');
  });
  it('leaves the cause out when no rule covers more than half, or the rules cannot be read', async () => {
    m.tim = tim({ rows: [row({ id: 'konten', approval: ap(16, 3, 6) })] });
    content(['claims', 'wording', 'numbers']);
    expect(await text(blocks.AgentHeadBlock({ id: 'konten', access: m.access as never }))).toContain('9 dari 25 hasilnya ditolak dalam 30 hari. ');
    m.db = { ...m.db, contentItem: { findMany: async () => Promise.reject(new Error('down')) } };
    expect(await text(blocks.AgentHeadBlock({ id: 'konten', access: m.access as never }))).toContain('9 dari 25 hasilnya ditolak dalam 30 hari. ');
  });
  it('says nothing about rejections for an agent that is not "Sering ditolak"', async () => {
    m.tim = tim({ rows: [row({ id: 'konten', approval: ap(22, 3) })] });
    expect(await text(blocks.AgentHeadBlock({ id: 'konten', access: m.access as never }))).not.toContain('hasilnya ditolak');
  });
});

describe('the "Kerja terakhir" of a list row is never a bare time', () => {
  it('an unknown kind reads "Mencatat pekerjaan", an unreadable line says so', async () => {
    m.tim = tim({ rows: [row({ id: 'sales', lastWork: { kind: 'BRAND_NEW', summary: 'x=1', outcome: 'DONE', at: new Date('2026-11-18T02:00:00Z'), sensitive: false } })] });
    expect(await text(blocks.ListTable({ access: { read: true, manage: true, stop: true, role: 'DIREKTUR' } as never, filter: 'semua' }))).toContain('Mencatat pekerjaan');
    m.tim = tim({ rows: [row({ id: 'sales', lastWork: null, lastUnreadable: true })] });
    expect(await text(blocks.ListTable({ access: { read: true, manage: true, stop: true, role: 'DIREKTUR' } as never, filter: 'semua' }))).toContain('Kerja terakhir tidak terbaca');
  });
});
