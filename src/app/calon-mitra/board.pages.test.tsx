// @vitest-environment jsdom
// AK-4c: the Calon mitra blocks against a fake transaction. A block is an async server component, so each is awaited on its
// own (a Suspense with an async child renders its fallback in static markup).
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const QUEUE = '00000000-0000-4000-8000-000000000014';
const PHONE = '+6281308122290';
const NOW = new Date('2026-11-18T03:00:00Z'); // Wed 18 Nov, 10.00 WIB

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
const access = vi.hoisted(() => vi.fn());
const team = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => team(...a) }));
vi.mock('@/lib/crm/access', () => ({ crmAccess: (...a: unknown[]) => access(...a) }));
vi.mock('@/lib/crm/pics', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/pics')>()), picCandidates: async () => [{ id: ME, fullName: 'Dimas' }] }));

const db = vi.hoisted(() => ({ down: false, costs: [] as { source: string; amountIdr: number }[], rows: [] as Record<string, unknown>[], phones: [] as Record<string, unknown>[], lost: [] as Record<string, unknown>[], summaryCalls: 0 }));
vi.mock('@/lib/legal-entity-scope', () => ({
  withLegalEntities: async (_db: unknown, _ids: unknown, fn: (tx: unknown) => unknown) => {
    if (db.down) throw new Error('db down');
    const stageOf = (where: { AND?: { stage?: string }[]; stage?: unknown }) => where?.AND?.find((a) => a.stage)?.stage;
    return fn({
      prospect: {
        count: async (a: { where?: { createdAt?: unknown; stage?: string } }) => (a?.where && 'createdAt' in a.where ? db.rows.length : db.rows.filter((r) => r.stage === stageOf(a.where as never)).length),
        findMany: async (a: { where?: { stage?: unknown; AND?: unknown[] }; select?: Record<string, unknown> }) => {
          if (a.where?.stage === 'LOST') return db.lost;
          if (a.select && 'phones' in a.select) return db.rows.filter((r) => r.stage === stageOf(a.where as never));
          return db.rows;
        },
        findFirst: async () => null,
        groupBy: async () => [{ picAccountId: ME, _count: { _all: 1 } }],
      },
      leadSourceCost: { findMany: async () => db.costs },
      prospectPhone: { findMany: async () => db.phones },
      prospectSuggestion: { count: async () => db.rows.filter((r) => (r.suggestions as unknown[]).length > 0).length },
    });
  },
}));

import { PeluangView } from './views';
import { peluangAllowed } from './blocks';
import { BoardBlock, CountersBlock, FiltersBlock, LostBlock, OnTimeBlock, SourcesBlock } from './blocks';
import CalonMitraPage from './page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const p = { ids: [ENTITY], now: NOW };
const filter = {};
const people = [{ id: ME, fullName: 'Dimas' }];

async function show(node: Promise<React.ReactNode> | React.ReactNode) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const row = (over: Record<string, unknown> = {}) => ({
  id: '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a', fullName: 'Ibu Sri Wahyuni', city: 'Cikarang', stage: 'NEW', source: 'LEAD_ADS', picAccountId: ME,
  scoreValue: 55, scoreLabel: 'WARM', scoreLabelOverride: null, scoreFactors: [{ key: 'lokasi', input: 'NONE', points: 4 }, { key: 'modal', input: 'UNKNOWN', points: 0 }],
  nextFollowUpAt: null, createdAt: new Date('2026-11-18T01:00:00Z'), wonAt: null, agreementSignedOn: null,
  legacyApplicationId: null, formConsentAt: new Date('2026-11-18T01:00:00Z'), phones: [{ e164: PHONE, isPrimary: true }], followUps: [], handovers: [], attributions: [], invoices: [], suggestions: [], _count: { followUps: 0 }, ...over,
});

beforeAll(() => {
  document.documentElement.lang = 'id';
  document.title = 'Calon mitra | HYDROMART AI';
});
beforeEach(() => {
  db.down = false;
  db.rows = [row()];
  db.phones = [];
  db.lost = [];
  db.costs = [];
  team.mockResolvedValue({ kind: 'ok' });
  access.mockResolvedValue({ kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT Satu' }] });
});

describe('the board', () => {
  it('shows the eight columns by the PDF names, the card words, and never the raw number', async () => {
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    for (const t of ['Lead Baru', 'Dihubungi', 'Terkualifikasi', 'Konsultasi', 'Presentasi & prospektus diserahkan', 'Negosiasi', 'Closing', 'Onboarding']) expect(text, t).toContain(t);
    for (const t of ['Tanda tangan perjanjian hanya setelah 14 hari sejak prospektus diserahkan. Tahap Closing terkunci sebelum itu.', 'Ibu Sri Wahyuni', 'Cikarang. Sumber: Iklan', 'PIC Anda', 'Masuk 2 jam lalu.', 'Nomor disamarkan: ', '0813 •••• 2290', 'Skor AI: Hangat', 'Alasan skor', 'belum punya lokasi', 'Berikutnya:', 'Pindah ke…', 'Belum ada mitra di tahap ini. Mitra masuk Onboarding setelah biaya waralaba dibayar.']) {
      expect(text, t).toContain(t);
    }
    // The 8 columns, each with its count.
    expect(document.querySelectorAll('[id^="tahap-"]').length).toBe(8);
    const html = document.body.innerHTML;
    expect(html).not.toContain(PHONE);
    expect(html).not.toContain('81308122290');
    expect(html).not.toContain('08130812');
    expect(html).not.toContain('Bpk.');
  });

  it('flags a lead past its SLA with no PIC, names the queue as Belum ditugaskan and links Tugaskan PIC', async () => {
    db.rows = [row({ picAccountId: QUEUE, source: 'FORM_WARALABA', createdAt: new Date('2026-11-17T01:00:00Z') })];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Lewat SLA kontak pertama');
    expect(text).toContain('PIC Belum ditugaskan');
    expect(document.querySelector('a[href$="#pic"]')?.textContent).toBe('Tugaskan PIC');
    expect(document.querySelector('form input[name="id"]')).not.toBeNull();
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Ambil')).toBe(true);
  });

  it('shows an open AI suggestion in place of "Berikutnya", with Terima and Abaikan (the note required)', async () => {
    db.rows = [row({ picAccountId: QUEUE, suggestions: [{ id: '7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b', kind: 'ASSIGN_PIC', picAccountId: ME, text: 'Tugaskan ke {PIC} (beban paling kecil)', basis: 'Lewat SLA kontak pertama 3 jam; beban {PIC}: 4 lead' }] })];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    for (const t of ['Saran AI, bukan keputusan', 'Tugaskan ke Anda (beban paling kecil).', 'Dasar: Lewat SLA kontak pertama 3 jam; beban Anda: 4 lead.', 'Terima', 'Abaikan']) expect(text, t).toContain(t);
    expect(text).not.toContain('Berikutnya:');
    expect(document.querySelectorAll('input[name="suggestionId"]').length).toBe(2);
    expect(document.querySelector('textarea[name="note"]')?.hasAttribute('required')).toBe(true);
    expect(document.querySelector('textarea[name="note"]')?.getAttribute('maxlength')).toBe('280');
    // The panel uses the shared buttons (48 px or more), no hand-rolled ones.
    expect(document.querySelector('.bg-info-bg')).not.toBeNull();
    // An account the viewer's own list does not hold is never shown by id.
    db.rows = [row({ picAccountId: QUEUE, suggestions: [{ id: 'x', kind: 'ASSIGN_PIC', picAccountId: '3f9a1c2d-0000-4000-8000-000000000001', text: 'Tugaskan ke {PIC} (beban paling kecil)', basis: 'beban {PIC}: 1 lead' }] })];
    const other = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(other).toContain('Tugaskan ke PIC yang disarankan (beban paling kecil).');
    expect(other).not.toContain('3f9a1c2d');
    // The queue lead can still be taken by hand.
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Ambil')).toBe(true);
  });

  it('counts the open suggestions on the third counter', async () => {
    db.rows = [row({ suggestions: [{ id: 'x', kind: 'SEND_AGREEMENT', text: 'Kirim draf perjanjian', basis: 'b' }] }), row({ id: '6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a' })];
    const text = await show(CountersBlock(p));
    expect(text).toContain('Saran AI menunggu');
    expect(document.body.textContent).toMatch(/Saran AI menunggu\s*1/);
  });

  it('marks a number shared with another lead as a duplicate, and defers the score', async () => {
    db.phones = [{ e164: PHONE, prospect: { id: 'z', fullName: 'L. Lestari', stage: 'CONSULTATION', createdAt: new Date('2026-11-01T00:00:00Z') } }];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Kemungkinan duplikat');
    expect(text).toContain('Nomor sama dengan L. Lestari (Konsultasi)');
    expect(text).toContain('Skor ditunda');
    expect(text).toContain('skor ditunda: nomor sama dengan lead lain');
    expect(text).not.toContain('Skor AI: Hangat');
  });

  it('defers only the newer record of a duplicate pair, the older keeps its score', async () => {
    db.phones = [{ e164: PHONE, prospect: { id: 'z', fullName: 'Ibu Lestari', stage: 'NEW', createdAt: new Date('2026-11-18T02:00:00Z') } }];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Kemungkinan duplikat');
    expect(text).toContain('Nomor sama dengan Ibu Lestari (Lead Baru)');
    expect(text).toContain('Skor AI: Hangat');
    expect(text).not.toContain('Skor ditunda');
    // On a tie of createdAt the larger id is the newer.
    db.phones = [{ e164: PHONE, prospect: { id: '0', fullName: 'Ibu Lestari', stage: 'NEW', createdAt: row().createdAt } }];
    expect(await show(BoardBlock({ ...p, filter, people, me: ME }))).toContain('Skor ditunda');
  });

  it('shows the cooling text, locks Closing before 14 days and asks for the date after', async () => {
    db.rows = [row({ stage: 'NEGOTIATION', handovers: [{ handedOn: '2026-11-12' }] })];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Prospektus diserahkan 12 Nov. Boleh tanda tangan mulai 26 Nov.');
    const closing = document.querySelector('select[name="to"] option[value="WON"]');
    expect(closing?.hasAttribute('disabled')).toBe(true);
    expect(closing?.textContent).toBe('Closing (terkunci s.d. 26 Nov)');
    // No list of locked reasons under the select.
    expect(text).not.toContain('Terkunci sampai Kamis');
    expect(document.querySelector('select[name="to"] option[value="ONBOARDING"]')).toBeNull();
    expect(document.querySelector('select[name="to"] option[value="LOST"]')?.hasAttribute('disabled')).toBe(false);
    db.rows = [row({ stage: 'NEGOTIATION', handovers: [{ handedOn: '2026-11-04' }] })];
    await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(document.querySelector('select[name="to"] option[value="WON"]')?.hasAttribute('disabled')).toBe(false);
  });

  it('shows the Menang chip and the waiting-for-payment line in Closing', async () => {
    db.rows = [row({ stage: 'WON', wonAt: new Date('2026-11-10T03:00:00Z'), invoices: [{ id: 'i' }], handovers: [{ handedOn: '2026-10-20' }] })];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Menang');
    expect(text).toContain('Menang 10 Nov, menunggu pembayaran biaya waralaba');
  });

  it('writes the referral code and takes the manual label over the computed one', async () => {
    db.rows = [row({ source: 'REFERRAL', scoreLabelOverride: 'HOT', attributions: [{ channel: 'FORM', sourceBand: 'REFERRAL', referralCode: { code: 'HM0187' } }] })];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Sumber: Referral (kode mitra HM0187)');
    expect(text).toContain('Skor AI: Panas');
    expect(text).not.toContain('(kode mitra) (kode mitra');
    db.rows = [row({ source: 'REFERRAL' })];
    expect(await show(BoardBlock({ ...p, filter, people, me: ME }))).toContain('Sumber: Referral (kode mitra)');
  });

  it('does not flag an imported or unconsented lead as past the SLA, as the sweep would not', async () => {
    const old = new Date('2026-11-17T01:00:00Z');
    db.rows = [row({ picAccountId: QUEUE, createdAt: old, legacyApplicationId: 'x' }), row({ id: 'b', picAccountId: QUEUE, createdAt: old, formConsentAt: null })];
    expect(await show(BoardBlock({ ...p, filter, people, me: ME }))).not.toContain('Lewat SLA kontak pertama');
  });

  it('writes the board address with the filter in force into each move form, and shows the queue link', async () => {
    const f = { stage: 'NEW', q: 'Sri W' } as never;
    await show(BoardBlock({ ...p, filter: f, people, me: ME }));
    expect(document.querySelector('input[name="next"]')?.getAttribute('value')).toBe('/calon-mitra?stage=NEW&q=Sri%20W');
    expect(await show(FiltersBlock({ ids: [ENTITY], filter: { antrean: true }, people, me: ME }))).toContain('Antrean formulir: 0');
  });

  it('is its own state when the read fails, never an empty board', async () => {
    db.down = true;
    for (const node of [BoardBlock({ ...p, filter, people, me: ME }), SourcesBlock(p), OnTimeBlock(p), LostBlock(p)]) {
      const text = await show(node);
      expect(text).toContain('belum bisa dibaca');
      expect(text).toContain('Ini bukan nol');
    }
    // The counters are a dash with its reason, not 0.
    await show(CountersBlock(p));
    expect(document.body.textContent).toContain('belum terbaca');
    expect(document.body.textContent).not.toMatch(/\b0\b/);
  });

  it('has nothing axe-core reports', async () => {
    db.rows = [row({ picAccountId: QUEUE, createdAt: new Date('2026-11-17T01:00:00Z') })];
    document.body.innerHTML = renderToStaticMarkup(
      <main>
        <h1>Calon mitra waralaba</h1>
        {await BoardBlock({ ...p, filter, people, me: ME })}
        {await FiltersBlock({ ids: [ENTITY], filter, people, me: ME })}
      </main>,
    );
    const { violations } = await axe.run(document, AXE);
    expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.html.slice(0, 160)}`)).toEqual([]);
  });
});

describe('the other blocks', () => {
  it('counts this month and the lost list shows the reason', async () => {
    db.lost = [{ id: 'l1', fullName: 'Ibu Maya Puspita', city: 'Bogor', source: 'LEAD_ADS', lostAt: new Date('2026-11-12T03:00:00Z'), lostReason: 'modal belum siap', attributions: [] }];
    const text = await show(LostBlock(p));
    expect(text).toContain('Lead mana yang kalah, dan kenapa?');
    expect(text).toContain('Bogor. Iklan. Kalah 12 Nov, modal belum siap');
    expect(await show(SourcesBlock(p))).toContain('Dari sumber mana lead datang, berapa biayanya?');
    // The link to /wilayah sits in the kecamatan card, behind its gate, not in the sources card.
    expect(document.body.textContent).not.toContain('Lihat wilayah');
    expect(await show(OnTimeBlock(p))).toContain('Apakah lead baru dikontak tepat waktu?');
  });
});

describe('contacted on time', () => {
  it('is Lengkap when every window of yesterday has ended, Belum lengkap while one is still open', async () => {
    // Yesterday 17 Nov: one lead at 08.00 WIB contacted at 08.30, one at 09.00 never contacted: both windows ended by 10.00 today.
    db.rows = [
      { createdAt: new Date('2026-11-17T01:00:00Z'), history: [{ at: new Date('2026-11-17T01:30:00Z') }] },
      { createdAt: new Date('2026-11-17T02:00:00Z'), history: [] },
    ];
    let text = await show(OnTimeBlock(p));
    expect(text).toContain('Lengkap');
    expect(text).toContain('1 dari 2');
    // A lead from 16.30 WIB yesterday has until 09.30 today; at 08.00 today its window is still open and it is left out.
    db.rows = [{ createdAt: new Date('2026-11-17T09:30:00Z'), history: [] }, { createdAt: new Date('2026-11-17T01:00:00Z'), history: [{ at: new Date('2026-11-17T01:30:00Z') }] }];
    text = await show(OnTimeBlock({ ids: [ENTITY], now: new Date('2026-11-18T01:00:00Z') }));
    expect(text).toContain('Belum lengkap');
    expect(text).toContain('1 dari 1');
  });
});

describe('who sees the board', () => {
  it('gives a person without the capability only the words, and an aggregate person no name', async () => {
    access.mockResolvedValue({ kind: 'none', reason: 'no-capability' });
    expect(await show(CalonMitraPage({ searchParams: Promise.resolve({}) }))).toContain('Anda belum punya akses ke CRM calon mitra.');
    expect(document.body.innerHTML).not.toContain('Ibu Sri Wahyuni');
  });

  it('gives a full reader the frame and every block at once, each inside its own Suspense', async () => {
    const text = await show(CalonMitraPage({ searchParams: Promise.resolve({}) }));
    expect(text).toContain('Calon mitra waralaba');
    expect(text).toContain('Saringan');
  });
});

describe('biaya per lead and the B2B card (AI-AK8b)', () => {
  it('writes the cost per lead under each group, and Biaya belum diisi when no week was entered', async () => {
    db.rows = [row(), row({ id: 'r2' }), row({ id: 'r3', source: 'B2B_RISET' })];
    db.costs = [{ source: 'LEAD_ADS', amountIdr: 284_000 }];
    const text = await show(SourcesBlock(p));
    expect(text).toContain('CRM dan laporan iklan, November 2026. Biaya pameran dibagi jumlah lead pameran. Minggu dihitung pada bulan hari Seninnya.');
    expect(text).toContain('Biaya per lead Rp142.000');
    expect(text).toContain('Riset B2B (badan usaha)');
    expect(text).toContain('Biaya belum diisi');
    expect(text).not.toContain('Biaya per lead Rp0 ');
  });

  it('shows a B2B_RISET card with the public-data words instead of a number, and the verify step', async () => {
    db.rows = [row({ source: 'B2B_RISET', phones: [{ e164: PHONE, isPrimary: true }] })];
    const text = await show(BoardBlock({ ...p, filter, people, me: ME }));
    expect(text).toContain('Sumber: Riset B2B (badan usaha)');
    expect(text).toContain('kontak dari data publik badan usaha');
    expect(text).toContain('Berikutnya: Verifikasi kontak dari data publik sebelum dihubungi');
    expect(text).not.toContain('0813');
    expect(document.body.innerHTML).not.toContain('81308122290');
  });
});

describe('Kecamatan mana yang paling berpeluang?', () => {
  it('writes the rank, the potential, the nearest depot, the active leads, the unranked and the sources', async () => {
    const r = (code: string, name: string, galonPerDay: number | null, km: number | null, leads: number) => ({ code, name, galonPerDay, km, leads });
    document.body.innerHTML = renderToStaticMarkup(
      <PeluangView p={{ ranked: [r('3201010', 'Cileungsi', 2400.4, 7.84, 1), r('3216010', 'Setu', 1900, null, 0)], waiting: [r('3215010', 'Klari', null, 14, 1)], source: 'Perkiraan model wilayah, data rumah tangga BPS, versi 17 Nov; perkiraan, bukan penjualan' }} />,
    );
    const text = document.body.textContent ?? '';
    expect(text).toContain('Kecamatan mana yang paling berpeluang?');
    expect(text).toContain('1. Cileungsi, Kab. Bogor');
    expect(text).toContain('2.400 galon per hari');
    expect(text).toContain('Depot terdekat 7,8 km. Lead aktif: 1');
    expect(text).toContain('2. Setu, Kab. Bekasi');
    expect(text).toContain('Jarak belum ada. Lead aktif: 0');
    expect(text).toContain('Data belum cukup');
    expect(text).toContain('Klari, Kab. Karawang');
    expect(text).toContain('Depot terdekat 14,0 km. Lead aktif: 1');
    expect(text).toContain('perkiraan, bukan penjualan');
    expect(document.querySelector('a[href="/wilayah"]')?.textContent).toBe('Lihat wilayah');
    expect(text).toContain('Jarak dari titik koordinat kecamatan (Wikidata) ke depot terdekat.');
  });
});

describe('who writes rule 3 suggestions', () => {
  it('only the roles that see every depot', async () => {
    const { writesInvites } = await import('./blocks');
    for (const r of ['HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN']) expect(writesInvites(r)).toBe(true);
    expect(writesInvites('KEPALA_DEPOT')).toBe(false);
    for (const r of ['MARKETING', 'KEPALA_DEPOT', 'MANAGER', 'FINANCE', '']) expect(writesInvites(r)).toBe(false);
  });
});

describe('who gets the kecamatan block', () => {
  it('only a reader who passes the /wilayah gate; anyone else, or an unreadable gate, gets none', async () => {
    team.mockResolvedValueOnce({ kind: 'ok' });
    expect(await peluangAllowed('jwt')).toBe(true);
    team.mockResolvedValueOnce({ kind: 'none' });
    expect(await peluangAllowed('jwt')).toBe(false);
    team.mockResolvedValueOnce({ kind: 'unavailable' });
    expect(await peluangAllowed('jwt')).toBe(false);
    team.mockRejectedValueOnce(new Error('down'));
    expect(await peluangAllowed('jwt')).toBe(false);
  });
});
