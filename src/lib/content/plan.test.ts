import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/llm/call', () => ({ askLlm: vi.fn() }));
import { askLlm } from '@/lib/llm/call';

import { fillMarkers, SYSTEM, templateDraft } from './draft';
import { planContent, POSTS_PER_WEEK } from './plan';
import { breaksContentRules, numbersFromClaims } from './rules';

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ENTITY = ID(80);
const WEEK = '2026-12-07'; // a Monday
const NOW = new Date('2026-12-06T23:30:00Z'); // 07:30 WIB, Monday 7 Dec

const claim = (n: number, category: string, text: string, over: Record<string, unknown> = {}) => ({ id: ID(n), category, text, status: 'APPROVED', validFrom: '2026-12-01', validTo: null, createdAt: new Date(2026, 11, n), ...over });
const CLAIMS = [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.'), claim(2, 'DUKUNGAN', 'Tim HQ mendampingi depot sejak hari pertama.'), claim(3, 'KEMITRAAN', 'Calon mitra memilih paket sesuai modal.')];

type Row = Record<string, unknown>;
function fakeDb(opts: { claims?: Row[]; target?: Row | null; existing?: Row[]; logged?: number; last?: Row[]; takenMeanwhile?: boolean; drafts?: Row[] } = {}) {
  const created: Row[] = [];
  const logs: Row[] = [];
  const executeRaw = vi.fn(async () => 1);
  // The drafts the auto approval finds; one it approves leaves the list. A notice is stored once per key.
  const drafts = [...(opts.drafts ?? [])];
  const notices = new Map<string, Row>();
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: vi.fn(async () => []),
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
    contentItem: { count: vi.fn(async () => (opts.takenMeanwhile ? 1 : 0)), create: vi.fn(async ({ data }: { data: Row }) => created.push(data)),
      findFirst: vi.fn(async ({ where }: { where: Row }) => drafts.find((d) => d.id === where.id) ?? null),
      update: vi.fn(async ({ where }: { where: Row }) => drafts.splice(drafts.findIndex((d) => d.id === where.id), 1)),
    },
  };
  const db = {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    weeklyTarget: { findUnique: vi.fn(async () => opts.target ?? null) },
    contentItem: {
      // The auto approval asks for DRAFT rows: none here (service.test.ts covers it).
      findMany: vi.fn(async ({ where }: { where: Row }) => (where.status ? drafts.map((d) => ({ id: d.id })) : (opts.existing ?? []))),
      groupBy: vi.fn(async () => opts.last ?? []),
    },
    agent: { findUnique: vi.fn(async () => ({ id: 'konten', name: 'Konten', bossRole: 'MARKETING' })) },
    hdEvent: {
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        const key = String(data[0]!.eventId);
        if (notices.has(key)) return { count: 0 };
        notices.set(key, data[0]!);
        return { count: 1 };
      }),
    },
    claim: { findMany: vi.fn(async () => opts.claims ?? CLAIMS) },
    contentClaim: { groupBy: vi.fn(async () => []) },
    playbookVersion: { findFirst: vi.fn(async () => ({ body: 'Nada ramah dan sederhana.' })) },
    agentWorkLog: { count: vi.fn(async () => opts.logged ?? 0), create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
  };
  return { db: db as never, created, logs, executeRaw, weeklyTarget: db.weeklyTarget, drafts, notices };
}
const deps = (over: Record<string, unknown> = {}) => ({ now: NOW, formOpen: false, llm: null, ...over }) as never;

beforeEach(() => vi.mocked(askLlm).mockReset());

describe('how many posts a week', () => {
  it('is a fixed 3, whatever a weekly target says (its runs count work-log lines, not posts)', async () => {
    expect(POSTS_PER_WEEK).toBe(3);
    const { db, weeklyTarget } = fakeDb({ target: { approvedAt: NOW, proposal: { runs: 9 } } });
    const r = await planContent(db, WEEK, deps());
    expect(r.slots).toBe(6);
    expect(weeklyTarget.findUnique).not.toHaveBeenCalled();
  });
});

describe('planContent without a key', () => {
  it('drafts 3 posts a week for two weeks on Monday, Wednesday and Friday, rotating channel and topic', async () => {
    const { db, created, logs } = fakeDb();
    const r = await planContent(db, WEEK, deps());
    expect(r).toMatchObject({ weekStart: WEEK, slots: 6 });
    expect(created.map((c) => c.scheduledOn)).toEqual(['2026-12-07', '2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18']);
    expect(created.every((c) => c.author === 'AGENT_TEMPLATE' && c.model === null && !('createdBy' in c))).toBe(true);
    expect(created.slice(0, 3).map((c) => c.channel)).toEqual(['INSTAGRAM', 'FACEBOOK', 'WHATSAPP_STATUS']);
    expect(created.slice(3, 6).map((c) => c.channel)).toEqual(['INSTAGRAM', 'FACEBOOK', 'WHATSAPP_STATUS']);
    expect(new Set(created.slice(0, 4).map((c) => c.topic)).size).toBeGreaterThan(1);
    expect(logs).toEqual([expect.objectContaining({ agentId: 'konten', kind: 'CONTENT_PLAN', outcome: 'DONE', summary: expect.stringMatching(/^week=2026-12-07 slots=6 drafts=\d llm=0 skipped_no_claim=\d$/) })]);
  });

  it('puts the claim sentences in verbatim, cites them, and every draft passes the content rules', async () => {
    const { db, created } = fakeDb();
    await planContent(db, WEEK, deps());
    for (const c of created) {
      const cited = (c.claims as { create: { claimId: string }[] }).create.map((x) => CLAIMS.find((k) => k.id === x.claimId)!);
      expect(cited.length).toBeGreaterThan(0);
      for (const k of cited) expect(String(c.body)).toContain(k.text);
      expect(breaksContentRules(`${c.title} ${c.body}`)).toBe(false);
      expect(numbersFromClaims(`${c.title} ${c.body}`, cited)).toBe(true);
      expect(String(c.visualBrief)).toMatch(/tanpa orang, depot, atau testimoni buatan AI\.$/);
    }
  });

  it('skips a slot whose topic has no approved claim and says so, inventing nothing', async () => {
    const { db, created, logs } = fakeDb({ claims: [] });
    const r = await planContent(db, WEEK, deps());
    expect(r).toMatchObject({ drafts: 0, skippedNoClaim: 6 });
    expect(created).toEqual([]);
    expect(logs[0]!.summary).toBe(`week=${WEEK} slots=6 drafts=0 llm=0 skipped_no_claim=6`);
  });

  it('does not cite a claim that is expired or not yet valid on the slot day', async () => {
    const { db, created } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang tiap bulan dicek.', { validTo: '2026-12-08' }), claim(2, 'PRODUK', 'Mulai kelak.', { validFrom: '2026-12-20' })] });
    await planContent(db, WEEK, deps());
    expect(created.map((c) => c.scheduledOn)).toEqual(['2026-12-07']);
  });

  it('leaves a day that already has an agent draft alone, so a rerun changes nothing', async () => {
    const all = ['2026-12-07', '2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18'].map((scheduledOn) => ({ scheduledOn }));
    const { db, created, logs } = fakeDb({ existing: all, logged: 1 });
    const r = await planContent(db, WEEK, deps());
    expect(created).toEqual([]);
    expect(r.drafts).toBe(0);
    expect(logs).toEqual([]);
  });

  it('takes the advisory lock before each draft, and a day another run drafted meanwhile is not drafted twice', async () => {
    const mine = fakeDb();
    await planContent(mine.db, WEEK, deps());
    expect(mine.executeRaw.mock.calls.length).toBe(mine.created.length);
    const racing = fakeDb({ takenMeanwhile: true });
    const r = await planContent(racing.db, WEEK, deps());
    expect(racing.executeRaw).toHaveBeenCalled();
    expect(racing.created).toEqual([]);
    expect(r.drafts).toBe(0);
  });
});

describe('the notice that posts are ready', () => {
  const draft = (n: number) => ({ id: ID(n), title: 'Jam buka', body: 'Buka setiap hari.', visualBrief: '', scheduledOn: '2026-12-10', topic: 'KABAR_HYDROMART', claims: [] });

  it('is queued once when a run approved something, and not again the same day', async () => {
    const f = fakeDb({ drafts: [draft(60), draft(61)] });
    await planContent(f.db, WEEK, deps());
    expect([...f.notices.values()]).toEqual([expect.objectContaining({ eventId: 'ai-agent-notice:content-ready:2026-12-07', data: { agentId: 'konten', agentName: 'Konten', kind: 'CONTENT_READY', bossRole: 'MARKETING' } })]);
    f.drafts.push(draft(62));
    await planContent(f.db, WEEK, deps());
    expect(f.notices.size).toBe(1);
  });

  it('is not queued when nothing was approved', async () => {
    const none = fakeDb();
    await planContent(none.db, WEEK, deps());
    const failing = fakeDb({ drafts: [{ ...draft(60), body: 'Ada 9 depot.' }] });
    await planContent(failing.db, WEEK, deps());
    expect(none.notices.size + failing.notices.size).toBe(0);
  });
});

describe('planContent with a key', () => {
  const ask = (text: string, extra: Record<string, unknown> = {}) =>
    vi.mocked(askLlm).mockResolvedValue({ ok: true, text, model: 'claude-haiku-5-5', tokensIn: 10, tokensOut: 10, costMicroIdr: 1000n, latencyMs: 5, usedPercent: 1, warn: false, ...extra } as never);
  const llm = { entityId: ENTITY };

  it('asks with no personal data, no number slots and the playbook, never CRM text, then puts each claim in verbatim', async () => {
    ask('Kenali dulu air Anda. <<A>> Yuk kenali lebih jauh.');
    const { db, created } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.')] });
    const r = await planContent(db, WEEK, deps({ llm }));
    expect(r.llm).toBeGreaterThan(0);
    const req = vi.mocked(askLlm).mock.calls[0]![1];
    expect(req).toMatchObject({ purpose: 'agent:konten', personalData: false, numbers: {}, trail: { legalEntityIds: [ENTITY], actorRole: 'SYSTEM' } });
    expect(req.system).toContain('Nada ramah dan sederhana.');
    expect(req.system).toContain('Jangan menulis angka');
    expect(JSON.stringify(req.messages)).not.toMatch(/prospect|calon mitra .* \+62/i);
    const first = created[0]!;
    expect(first).toMatchObject({ author: 'AGENT_LLM', model: 'claude-haiku-5-5' });
    expect(String(first.body)).toContain('Air diisi ulang dari mesin yang dicek tiap bulan.');
    expect(String(first.body)).not.toContain('<<');
  });

  it.each([
    ['a marker missing', 'Tidak ada penanda sama sekali.', 'MARKER'],
    ['a marker twice', 'Air <<A>> bersih <<A>>.', 'MARKER'],
    ['a banned phrase', 'Pasti untung! <<A>>', 'WORDING'],
    ['a stray digit', 'Sudah 100 depot. <<A>>', 'NUMBER'],
  ])('falls back to the template for %s and logs why', async (_n, text, why) => {
    ask(text);
    const { db, created, logs } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.')] });
    await planContent(db, WEEK, deps({ llm }));
    expect(created[0]).toMatchObject({ author: 'AGENT_TEMPLATE', model: null });
    expect(logs).toContainEqual(expect.objectContaining({ kind: 'CONTENT_DRAFT', outcome: 'FALLBACK_TEMPLATE', summary: expect.stringContaining(`why=${why}`) }));
  });

  it.each(['CAPPED', 'SWITCHED_OFF', 'STRAY_NUMBER', 'VENDOR_REFUSED'])('falls back to the template when the vendor answer is %s', async (reason) => {
    vi.mocked(askLlm).mockResolvedValue({ ok: false, reason } as never);
    const { db, created, logs } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.')] });
    await planContent(db, WEEK, deps({ llm }));
    expect(created[0]).toMatchObject({ author: 'AGENT_TEMPLATE' });
    expect(logs).toContainEqual(expect.objectContaining({ outcome: 'FALLBACK_TEMPLATE', summary: expect.stringContaining(`why=${reason}`) }));
  });

  it('files nothing under a model call without a legal entity: templates, and one NO_ENTITY line per run', async () => {
    const { db, created, logs } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.')] });
    await planContent(db, WEEK, deps({ llm: { entityId: null } }));
    expect(askLlm).not.toHaveBeenCalled();
    expect(created.every((c) => c.author === 'AGENT_TEMPLATE')).toBe(true);
    expect(logs.filter((l) => l.kind === 'CONTENT_DRAFT')).toEqual([expect.objectContaining({ outcome: 'FALLBACK_TEMPLATE', summary: 'why=NO_ENTITY' })]);
  });

  it.each(['Ada dua puluh depot. <<A>>', 'Hemat lima puluh persen! <<A>>', 'Ribuan pelanggan puas. <<A>>', 'Kualitas dua kali lipat. <<A>>', 'Sepuluh alasan. <<A>>', 'Hanya seribu langkah. <<A>>', 'Separuh jalan. <<A>>'])('falls back to the template, with its own reason, when the model writes a number in words: %s', async (text) => {
    ask(text);
    const { db, created, logs } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.')] });
    await planContent(db, WEEK, deps({ llm }));
    expect(created[0]).toMatchObject({ author: 'AGENT_TEMPLATE' });
    expect(logs).toContainEqual(expect.objectContaining({ outcome: 'FALLBACK_TEMPLATE', summary: expect.stringContaining('why=NUMBER_WORD') }));
  });

  it('lets number words inside a claim sentence inserted verbatim through', async () => {
    ask('Kenali air Anda. <<A>>');
    const { db, created } = fakeDb({ claims: [claim(1, 'PRODUK', 'Mesin dicek dua kali sebulan oleh tim.')] });
    await planContent(db, WEEK, deps({ llm }));
    expect(created[0]).toMatchObject({ author: 'AGENT_LLM' });
    expect(String(created[0]!.body)).toContain('dua kali sebulan');
  });

  it('records what the calls cost on the plan line', async () => {
    ask('Air bersih. <<A>>');
    const { db, logs } = fakeDb({ claims: [claim(1, 'PRODUK', 'Air diisi ulang dari mesin yang dicek tiap bulan.')] });
    await planContent(db, WEEK, deps({ llm }));
    const plan = logs.find((l) => l.kind === 'CONTENT_PLAN')!;
    expect(plan.costMicroIdr).toBeGreaterThan(0n);
  });
});

describe('the pieces of a draft', () => {
  it('fills every marker once and refuses anything else', () => {
    const cs = [{ id: 'a', text: 'Satu.' }, { id: 'b', text: 'Dua.' }];
    expect(fillMarkers('X <<A>> Y <<B>>', cs)).toBe('X Satu. Y Dua.');
    expect(fillMarkers('X <<A>>', cs)).toBeNull();
    expect(fillMarkers('<<B>> <<A>> <<C>>', cs)).toBeNull();
  });

  it('inserts a claim in one pass: a dollar-ampersand or another marker inside it is plain text', () => {
    const cs = [{ id: 'a', text: 'Harga $& tetap <<B>> ya.' }, { id: 'b', text: 'Dua.' }];
    expect(fillMarkers('X <<A>> Y <<B>>', cs)).toBe('X Harga $& tetap <<B>> ya. Y Dua.');
  });

  it('writes the same template for the same input, with the call to action by the form state', () => {
    const cs = [{ id: 'a', text: 'Depot melayani antar.' }];
    expect(templateDraft('LAYANAN_DEPOT', cs, true)).toEqual(templateDraft('LAYANAN_DEPOT', cs, true));
    expect(templateDraft('LAYANAN_DEPOT', cs, true).body).toContain('/daftar-mitra');
    expect(templateDraft('LAYANAN_DEPOT', cs, false).body).toContain('Hubungi tim kemitraan Hydromart.');
  });

  it('tells the model every rule, the banned ones included', () => {
    expect(SYSTEM).toContain('calon mitra');
    expect(SYSTEM).toContain('testimoni');
  });
});
