// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CID = '33333333-3333-4333-8333-333333333333';
const PID = '44444444-4444-4444-8444-444444444444';
const AID = '55555555-5555-4555-8555-555555555555';
const CAMP = '66666666-6666-4666-8666-666666666666';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'DIREKTUR', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
vi.mock('@/lib/crm/access', () => ({ crmAccess: async () => ({ kind: 'none' }) }));
const db = vi.hoisted(() => ({
  claim: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
  contentItem: { findUnique: vi.fn() },
  adVariant: { findUnique: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma: db }));
const loadSeen = vi.hoisted(() => vi.fn());
const recentRevisions = vi.hoisted(() => vi.fn());
vi.mock('@/lib/approvals/inbox', () => ({ loadSeen, recentRevisions }));
const config = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/config', () => ({ authConfig: config }));
const pending = vi.hoisted(() => vi.fn());
vi.mock('@/lib/read/load', () => ({ readerFor: () => ({ reader: {}, webOrigin: 'https://hm.test' }), Run: class { pending = pending } }));
const readHolds = vi.hoisted(() => vi.fn(async () => ({ holds: new Map([['d-1', {}]]), view: { remembered: false } })));
vi.mock('@/lib/ringkasan/reads', () => ({ readHolds }));
// AI-18d: the made videos of a post, read only with VIDEO_RENDER_ENABLED.
const rendersOf = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
vi.mock('@/lib/video/render', async (orig) => ({ ...(await orig<typeof import('@/lib/video/render')>()), rendersOf }));

import InboxPage from './page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MANAGE = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
const READ = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);

async function show(props: Parameters<typeof InboxPage>[0] = {}) {
  document.body.innerHTML = renderToStaticMarkup(<>{await InboxPage(props)}</>);
  return document.body.textContent ?? '';
}
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const created = new Date('2026-12-01T09:40:00Z');
const item = (over: Record<string, unknown> = {}) => ({
  kind: 'CLAIM',
  id: CID,
  title: 'Klaim: Depot buka',
  createdAt: created,
  dueAt: new Date('2026-12-04T09:40:00Z'),
  href: `/klaim/${CID}`,
  depotId: null,
  mine: true,
  overdue: false,
  escalatedTo: null,
  checks: [{ result: 'manual', text: 'Sumber klaim sudah dibuka dan isinya cocok' }],
  ...over,
});
const claim = { id: CID, text: 'Prospektus 14 hari sebelum perjanjian.', category: 'KEMITRAAN', sourceKind: 'PROSPEKTUS', sourceRef: 'Bab cara kerja', status: 'APPROVED', validFrom: '2026-01-01', validTo: null, prospectusVersion: { label: '2026-11' } };
const post = (over: Record<string, unknown> = {}) => ({
  id: PID,
  scheduledOn: '2026-12-10',
  channel: 'INSTAGRAM',
  title: 'Video franchise 15 detik',
  body: 'Ingin punya depot?',
  visualBrief: '',
  status: 'PENDING',
  author: 'AGENT_TEMPLATE',
  topic: 'LAYANAN_DEPOT',
  createdBy: null,
  submittedBy: null,
  lastEditedBy: null,
  submittedAt: created,
  claims: [{ claim }],
  videoAsset: { shotList: 'Adegan 1: pembuka\nAdegan 2: lima tahap', onScreenText: 'Lima tahap', durationSec: 15 },
  ...over,
});
const content = (over: Record<string, unknown> = {}) =>
  item({
    kind: 'CONTENT',
    id: PID,
    title: 'Naskah INSTAGRAM, tayang 2026-12-10: Video franchise 15 detik',
    href: `/konten/${PID}`,
    checks: [
      { result: 'pass', text: 'Tidak ada kata terlarang', automatic: true },
      { result: 'fail', text: 'Semua angka berasal dari klaim yang dikutip', automatic: true, code: 'numbers' },
      { result: 'manual', text: 'Naskah sudah dibaca dan sesuai aturan' },
    ],
    ...over,
  });
const ad = (over: Record<string, unknown> = {}) => ({
  id: AID,
  campaignId: CAMP,
  campaign: { name: 'Kampanye Desember' },
  code: 'IK-1',
  format: 'GAMBAR',
  headline: 'Punya depot sendiri?',
  primaryText: 'Konsultasi gratis.',
  description: '',
  cta: 'DAFTAR',
  destination: 'FORMULIR',
  metaFormId: null,
  visualBrief: '',
  planStart: '2026-12-10',
  planEnd: '2026-12-20',
  status: 'PENDING',
  createdBy: null,
  submittedBy: null,
  lastEditedBy: null,
  submittedAt: created,
  claims: [{ claim }],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T03:00:00Z'));
  access.mockResolvedValue(MANAGE);
  config.mockReturnValue(null); // no hydromart-digital: no HD queues unless a test turns them on
  db.contentItem.findUnique.mockResolvedValue(post());
  db.adVariant.findUnique.mockResolvedValue(ad());
  recentRevisions.mockResolvedValue([]);
  loadSeen.mockResolvedValue([item(), content(), item({ kind: 'FLAG', id: OTHER, title: 'Tanda Keuangan: selisih kas', mine: false, href: '/tim-ai/keuangan' })]);
});

describe('/inbox list', () => {
  it('says how many wait for the reader, since when, and counts the two tabs', async () => {
    const text = await show();
    expect(text).toContain('Inbox persetujuan');
    expect(text).toContain('2 permintaan menunggu Anda. Yang tertua dari 1 Des 16.40.');
    expect(text).toContain('Data per 10.00 WIB');
    expect(text).toContain('Menunggu Anda, 2');
    expect(text).toContain('Semua, 3');
    expect(document.querySelector('nav[aria-label="Saring permintaan"] [aria-current="page"]')?.getAttribute('href')).toBe('/inbox');
  });

  it('lists only what the reader may decide, and every open item under ?tampil=semua', async () => {
    await show();
    const mine = [...document.querySelectorAll('ul[aria-label="Permintaan persetujuan"] a')].map((a) => a.getAttribute('href'));
    expect(mine).toEqual([`/inbox?item=CLAIM%3A${CID}`, `/inbox?item=CONTENT%3A${PID}`]);
    const text = await show({ searchParams: q({ tampil: 'semua' }) });
    expect(text).toContain('Tanda Keuangan: selisih kas');
    expect(text).toContain('Menunggu pemegang hak');
    expect(document.querySelector('nav[aria-label="Saring permintaan"] [aria-current="page"]')?.getAttribute('href')).toBe('/inbox?tampil=semua');
    expect(document.querySelectorAll('ul[aria-label="Permintaan persetujuan"] a').length).toBe(3);
  });

  it('writes the kind, the time and the chip on each row', async () => {
    const text = await show();
    expect(text).toContain('Klaim, diajukan 1 Des 16.40, jatuh tempo 4 Des 16.40');
    expect(text).toContain('Menunggu Anda');
  });

  it('says so when nothing waits', async () => {
    loadSeen.mockResolvedValue([]);
    const text = await show();
    expect(text).toContain('Tidak ada permintaan yang menunggu Anda.');
    expect(text).toContain('Tidak ada yang menunggu keputusan Anda');
  });

  it('shows a state, never a crash, when the list cannot be read', async () => {
    loadSeen.mockRejectedValue(new Error('db down'));
    const text = await show();
    expect(text).toContain('Daftar persetujuan tidak bisa dibaca sekarang');
    expect(button('Setujui')).toBeUndefined();
  });
});

describe('/inbox HYDROMART queues', () => {
  beforeEach(() => {
    config.mockReturnValue({ apiUrl: 'https://api.test', webOrigin: 'https://hm.test' });
    loadSeen.mockResolvedValue([]);
  });

  it('shows each queue as one row that links out, with no Tolak', async () => {
    pending.mockResolvedValue({ status: { state: 'normal' }, data: { queues: [{ key: 'refunds', count: 3, oldestAt: '2026-12-01T09:40:00Z', href: '/refunds' }, { key: 'leave', count: 0, oldestAt: null, href: '/leave' }] }, asOf: 0, remembered: false });
    const text = await show({ searchParams: q({ item: 'HD:refunds' }) });
    expect(text).toContain('3 permintaan refund');
    expect(text).toContain('Menunggu Anda, 3');
    expect(text).not.toContain('permintaan pengajuan cuti');
    expect([...document.querySelectorAll('a')].find((a) => a.textContent === 'Setujui di HYDROMART')?.getAttribute('href')).toBe('https://hm.test/refunds');
    expect(button('Tolak')).toBeUndefined();
  });

  it('reads Q-02 once and hands its answer to the AI inbox build', async () => {
    pending.mockResolvedValue({ status: { state: 'normal' }, data: { queues: [] }, asOf: 0, remembered: false });
    readHolds.mockClear();
    await show();
    expect(readHolds).toHaveBeenCalledTimes(1);
    expect(loadSeen.mock.calls.at(-1)?.[4]).toEqual({ holds: new Map([['d-1', {}]]), remembered: false });
  });

  it('lists each waiting item as its own row (source HYDROMART, amount, role, time), counted in the totals, linking to the item', async () => {
    const it = (id: string, title: string, amountRp: number | null) => ({ id, title, amountRp, requesterRole: 'PURCHASING', createdAt: '2026-12-01T09:40:00Z', depotId: null, href: `/dashboard/approvals/${id}` });
    pending.mockResolvedValue({ status: { state: 'normal' }, data: { queues: [{ key: 'approvals', count: 3, oldestAt: '2026-12-01T09:40:00Z', href: '/dashboard/approvals', items: [it('a1', 'Tutup galon darurat 6.000 pcs', 2_100_000), it('a2', 'Uji lab ulang jalur cepat', 1_800_000)] }] }, asOf: 0, remembered: false });
    const text = await show({ searchParams: q({ item: 'HD:approvals:a1' }) });
    expect(text).toContain('Tutup galon darurat 6.000 pcs');
    expect(text).toContain('Uji lab ulang jalur cepat');
    expect(text).toContain('HYDROMART, Rp2,10 jt, Purchasing, 1 Des');
    // 2 listed items plus the 1 the queue holds beyond them.
    expect(text).toContain('Menunggu Anda, 3');
    expect(text).toContain('1 permintaan persetujuan lain');
    expect([...document.querySelectorAll('a')].find((a) => a.textContent === 'Setujui di HYDROMART')?.getAttribute('href')).toBe('https://hm.test/dashboard/approvals/a1');
  });

  it('says the queues cannot be read instead of leaving them out silently', async () => {
    pending.mockRejectedValue(new Error('down'));
    expect(await show()).toContain('Antrean HYDROMART belum bisa dibaca');
  });
});

describe('/inbox detail', () => {
  it('opens the first waiting item when none is chosen, and the chosen one by ?item', async () => {
    const first = await show();
    expect(first).toContain('Setujui Klaim: Depot buka?');
    const chosen = await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(chosen).toContain('Setujui Video franchise 15 detik?');
    expect(chosen).not.toContain('Setujui Klaim: Depot buka?');
  });

  it('sends the kinds decided on their own screen there, with a button', async () => {
    await show({ searchParams: q({ item: `CLAIM:${CID}` }) });
    expect([...document.querySelectorAll('a')].find((a) => a.textContent === 'Buka dan putuskan')?.getAttribute('href')).toBe(`/klaim/${CID}`);
    expect(button('Setujui')).toBeUndefined();
  });

  it('draws a video post as the design does: the shots, where each figure comes from, the checks, the locked Setujui and Tolak', async () => {
    const text = await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    for (const t of ['Seperti apa videonya?', 'Adegan 2: lima tahap', 'Teks di layar', 'Dari mana angka di video ini?', 'Prospektus 14 hari sebelum perjanjian.', 'Prospektus: Bab cara kerja, prospektus versi 2026-11', 'Apakah sudah memenuhi aturan iklan?', '1 lolos, 1 cek manual, 1 belum lolos.', 'Belum bisa disetujui: 1 butir aturan iklan belum lolos', 'Catatan untuk revisi', 'Tombol Setujui aktif setelah semua butir otomatis lolos dan butir manual sudah dicek.', '3 permintaan di inbox']) {
      expect(text, t).toContain(t);
    }
    expect(button('Setujui')?.disabled).toBe(true);
    expect(button('Tolak')?.disabled).toBe(false);
    expect(document.querySelector('textarea[name="catatan"]')).not.toBeNull();
    expect(await axe.run(document.body, AXE).then((r) => r.violations.map((v) => v.id))).toEqual([]);
  });

  it('posts Tolak to the same action as the post screen, with the post id, and Setujui with the version token', async () => {
    await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    const forms = [...document.querySelectorAll('form:not([role="search"])')];
    expect(forms.length).toBe(2);
    for (const f of forms) expect(f.querySelector('input[name="id"]')?.getAttribute('value')).toBe(PID);
    expect(forms.some((f) => f.querySelector('input[name="v"]')?.getAttribute('value'))).toBe(true);
  });

  it('offers "Minta revisi" next to Tolak, posted with the note form, naming only the checks that failed (AK-7a)', async () => {
    await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    const revise = button('Minta revisi');
    expect(revise).not.toBeUndefined();
    const labels = [...document.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(labels.indexOf('Minta revisi')).toBeLessThan(labels.indexOf('Setujui')); // a failed rule blocks approval: revision comes first
    expect(revise?.getAttribute('form')).toBe(button('Tolak')?.getAttribute('form'));
    expect([...document.querySelectorAll('select[name="aturan"] option')].map((o) => o.getAttribute('value'))).toEqual(['', 'numbers']);
  });

  it('lists a revised item only under Semua, with the "Revisi diminta" chip, and opens it with its note and the link to v2 (AK-7a)', async () => {
    const NEXT = '77777777-7777-4777-8777-777777777777';
    loadSeen.mockResolvedValue([item()]);
    recentRevisions.mockResolvedValue([{ kind: 'CONTENT', id: PID, title: 'Naskah INSTAGRAM, tayang 2026-12-10: Video franchise 15 detik', version: 1, decidedAt: new Date('2026-12-01T10:00:00Z'), href: `/konten/${PID}` }]);
    expect(await show()).not.toContain('Revisi diminta');
    const all = await show({ searchParams: q({ tampil: 'semua' }) });
    expect(all).toContain('Revisi diminta');
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'REVISI', version: 1, revisionNote: 'Tambahkan sumber angka.', rejectRule: 'numbers', previous: null, next: { id: NEXT, version: 2 } }));
    const text = await show({ searchParams: q({ tampil: 'semua', item: `CONTENT:${PID}` }) });
    expect(text).toContain('Tambahkan sumber angka.');
    expect(text).toContain('Aturan yang belum lolos: Angka dari klaim');
    expect(document.querySelector(`a[href="/konten/${NEXT}"]`)?.textContent).toBe('Lihat v2');
    expect(button('Setujui')).toBeUndefined();
  });

  it('does not count a revised item in the tab badges (AK-7a)', async () => {
    const before = await show({ searchParams: q({ tampil: 'semua' }) });
    recentRevisions.mockResolvedValue([{ kind: 'IKLAN', id: AID, title: 'Iklan IK-1', version: 1, decidedAt: new Date('2026-12-01T10:00:00Z'), href: `/iklan/${CAMP}/varian/${AID}` }]);
    const after = await show({ searchParams: q({ tampil: 'semua' }) });
    expect(after).toContain('Iklan IK-1');
    expect(after.match(/Semua, \d+/)?.[0]).toBe(before.match(/Semua, \d+/)?.[0]);
    expect(after.match(/Menunggu Anda, \d+/)?.[0]).toBe(before.match(/Menunggu Anda, \d+/)?.[0]);
  });

  it('shows a text post as a post, not a video', async () => {
    db.contentItem.findUnique.mockResolvedValue(post({ videoAsset: null }));
    const text = await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(text).toContain('Seperti apa naskahnya?');
    expect(text).not.toContain('Seperti apa videonya?');
  });

  it('shows a video with frames as a frame list with a link to its storyboard, and an old one as text (AK-7b)', async () => {
    const frames = [
      { n: 1, name: 'Pembuka', startSec: 0, endSec: 4, subtitle: 'Ingin punya depot air minum isi ulang?', motion: [], aspect: 'VERTICAL' },
      { n: 2, name: 'Penutup', startSec: 4, endSec: 15, subtitle: 'Jadwalkan konsultasi di hydromart.id', motion: [], aspect: 'VERTICAL' },
    ];
    db.contentItem.findUnique.mockResolvedValue(post({ videoAsset: { shotList: 'Adegan 1: pembuka', onScreenText: '', durationSec: 15, frames } }));
    const text = await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(text).toContain('Ingin punya depot air minum isi ulang?');
    expect(text).toContain('2. Penutup');
    expect(text).not.toContain('Adegan 1: pembuka');
    expect([...document.querySelectorAll('a')].some((a) => a.getAttribute('href') === `/video/${PID}` && a.textContent?.includes('Buka storyboard'))).toBe(true);
    db.contentItem.findUnique.mockResolvedValue(post());
    const old = await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(old).toContain('Adegan 2: lima tahap');
    expect(old).not.toContain('Buka storyboard');
  });

  it('AI-18d: plays the made video of each aspect above the frames, with VIDEO_RENDER_ENABLED only', async () => {
    const R = '88888888-8888-4888-8888-888888888888';
    const frames = [
      { n: 1, name: 'Pembuka', startSec: 0, endSec: 4, subtitle: 'Ingin punya depot air minum isi ulang?', motion: [], aspect: 'VERTICAL' },
      { n: 2, name: 'Penutup', startSec: 4, endSec: 15, subtitle: 'Jadwalkan konsultasi di hydromart.id', motion: [], aspect: 'VERTICAL' },
    ];
    db.contentItem.findUnique.mockResolvedValue(post({ videoAsset: { shotList: 'Adegan 1: pembuka', onScreenText: '', durationSec: 15, frames } }));
    const made = { id: R, aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: true };
    rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: made, done: made }]);
    await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(document.querySelector('video')).toBeNull();
    expect(rendersOf).not.toHaveBeenCalled();
    vi.stubEnv('VIDEO_ENABLED', 'true');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    try {
      await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
      const player = document.querySelector('video')!;
      expect(player.getAttribute('src')).toBe(`/api/video/${PID}/renders/${R}`);
      expect(player.getAttribute('aria-label')).toBe('Video 9:16');
      expect(player.compareDocumentPosition(document.querySelector('ol[aria-label="Frame video"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(rendersOf).toHaveBeenCalledWith(db, PID);
      // Nothing made (render switched on after it was submitted): the frames alone, as before.
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: { ...made, status: 'FAILED', errorCode: 'STALLED' }, done: null }]);
      await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
      expect(document.querySelector('video')).toBeNull();
      // A video of other frames, or of an aspect the frames do not have, is never the one shown for approval.
      rendersOf.mockResolvedValue([
        { aspect: 'VERTICAL', latest: { ...made, current: false }, done: { ...made, current: false } },
        { aspect: 'WIDE', latest: { ...made, id: R.replace('8888-4', '9999-4'), aspect: 'WIDE' }, done: { ...made, id: R.replace('8888-4', '9999-4'), aspect: 'WIDE' } },
      ]);
      await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
      expect(document.querySelector('video')).toBeNull();
      // Two aspects play in the frames' order, whatever order the renders were made in.
      const both = [...frames, { n: 3, name: 'Pembuka', startSec: 0, endSec: 15, subtitle: 'Versi lebar.', motion: [], aspect: 'WIDE' }];
      db.contentItem.findUnique.mockResolvedValue(post({ videoAsset: { shotList: 'Adegan 1: pembuka', onScreenText: '', durationSec: 15, frames: both } }));
      const wide = { ...made, id: R.replace('8888-4', '9999-4'), aspect: 'WIDE' };
      rendersOf.mockResolvedValue([{ aspect: 'WIDE', latest: wide, done: wide }, { aspect: 'VERTICAL', latest: made, done: made }]);
      await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
      expect([...document.querySelectorAll('video')].map((v) => v.getAttribute('aria-label'))).toEqual(['Video 9:16', 'Video 16:9']);
    } finally {
      vi.unstubAllEnvs();
      rendersOf.mockResolvedValue([]);
    }
  });

  it('draws an ad with its figures and both answers', async () => {
    loadSeen.mockResolvedValue([item({ kind: 'IKLAN', id: AID, title: 'Iklan IK-1', href: `/iklan/${CAMP}/varian/${AID}`, checks: [{ result: 'pass', text: 'Semua angka berasal dari klaim yang dikutip', automatic: true }] })]);
    const text = await show({ searchParams: q({ item: `IKLAN:${AID}` }) });
    expect(text).toContain('Setujui Punya depot sendiri?');
    expect(text).toContain('Diajukan agen Iklan.');
    expect(text).toContain('Dari mana angka di iklan ini?');
    expect(button('Setujui')?.disabled).toBe(false);
    const forms = [...document.querySelectorAll('form:not([role="search"])')];
    expect(forms.every((f) => f.querySelector('input[name="kampanye"]')?.getAttribute('value') === CAMP)).toBe(true);
    expect(button('Tolak')).not.toBeUndefined();
  });

  it('gives no answer buttons to a reader who may not decide, and says who does', async () => {
    access.mockResolvedValue(READ);
    loadSeen.mockResolvedValue([content({ mine: false })]);
    const text = await show({ searchParams: q({ tampil: 'semua', item: `CONTENT:${PID}` }) });
    expect(text).toContain('Menunggu persetujuan pemegang hak aiTeamManage.');
    expect(button('Setujui')).toBeUndefined();
    expect(button('Tolak')).toBeUndefined();
    expect(document.querySelector('textarea')).toBeNull();
    expect(text).toContain('Seperti apa videonya?');
  });

  it('gives no answer buttons to the person who wrote it', async () => {
    db.contentItem.findUnique.mockResolvedValue(post({ createdBy: ME }));
    const text = await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(text).toContain('Anda penulis, pengaju, atau penyunting item ini');
    expect(button('Setujui')).toBeUndefined();
  });

  it('sends a Google Business post to its own screen, which picks the places', async () => {
    db.contentItem.findUnique.mockResolvedValue(post({ channel: 'GOOGLE_BUSINESS' }));
    await show({ searchParams: q({ item: `CONTENT:${PID}` }) });
    expect(button('Setujui')).toBeUndefined();
    expect([...document.querySelectorAll('a')].some((a) => a.textContent === 'Buka dan putuskan')).toBe(true);
  });

  it('says an item is gone when it was decided meanwhile, and a state when its content cannot be read', async () => {
    db.contentItem.findUnique.mockResolvedValue(post({ status: 'APPROVED' }));
    expect(await show({ searchParams: q({ item: `CONTENT:${PID}` }) })).toContain('Item ini sudah tidak menunggu keputusan');
    db.contentItem.findUnique.mockRejectedValue(new Error('db down'));
    expect(await show({ searchParams: q({ item: `CONTENT:${PID}` }) })).toContain('Isi item ini tidak bisa dibaca sekarang');
  });

  it('says so, and offers the list, when ?item names nothing; never another item', async () => {
    const text = await show({ searchParams: q({ item: 'CLAIM:00000000-0000-4000-8000-000000000000' }) });
    expect(text).toContain('Permintaan tidak ditemukan atau sudah diputuskan');
    expect(text).not.toContain('Setujui Klaim: Depot buka?');
    expect([...document.querySelectorAll('a')].some((a) => a.textContent === 'Kembali ke daftar' && a.getAttribute('href') === '/inbox')).toBe(true);
  });

  it('opens nothing from the other tab when none of mine is left', async () => {
    loadSeen.mockResolvedValue([item({ kind: 'FLAG', id: OTHER, title: 'Tanda Keuangan: selisih kas', mine: false })]);
    const text = await show();
    expect(text).not.toContain('Setujui Tanda Keuangan');
    expect(text).toContain('Tidak ada yang menunggu keputusan Anda');
  });

  it('shows a flag only the loader hands over: a reader the loader filters out cannot open one by ?item', async () => {
    loadSeen.mockResolvedValue([item()]);
    const text = await show({ searchParams: q({ tampil: 'semua', item: `FLAG:${OTHER}` }) });
    expect(text).toContain('Permintaan tidak ditemukan atau sudah diputuskan');
    expect(text).not.toContain('Tanda Keuangan');
  });
});
