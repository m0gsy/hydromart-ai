import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/llm/call', () => ({ askLlm: vi.fn() }));
import { askLlm } from '@/lib/llm/call';

import { generateVariants, writeWeekly, type GenerateDeps, type GenerateInput } from './agent';
import { HEADLINES, hookOf, llmWords, parseAnswer, templateWords } from './draft';
import { breaksAdRules, LIMITS } from './rules';

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const CAMPAIGN = ID(90);
const ENTITY = ID(80);
const NOW = new Date('2026-12-06T23:30:00Z');
const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' } as never;
const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' } as never;
const DIGIT = /[0-9]/;
const claim = (n: number, text: string, over: Record<string, unknown> = {}) => ({ id: ID(n), text, status: 'APPROVED', validFrom: '2026-12-01', validTo: null, ...over });
const CLAIMS = [claim(1, 'Air diisi ulang dari mesin yang dicek tiap bulan.'), claim(2, 'Tim HQ mendampingi depot sejak hari pertama.'), claim(3, 'Depot buka setiap hari pukul 07.00.')];

type Row = Record<string, unknown>;
function fakeDb(opts: { claims?: Row[]; existing?: number; clash?: boolean; objective?: string } = {}) {
  const created: Row[] = [];
  const logs: Row[] = [];
  const db = {
    adCampaign: { findUnique: vi.fn(async () => ({ id: CAMPAIGN, name: 'Meta Desember', code: 'meta-des', objective: opts.objective ?? 'FORMULIR' })) },
    claim: { findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => (opts.claims ?? CLAIMS).filter((c) => where.id.in.includes(c.id as string))) },
    adVariant: {
      count: vi.fn(async () => opts.existing ?? 0),
      findFirst: vi.fn(async () => (opts.clash ? { id: ID(70) } : null)),
      create: vi.fn(async ({ data }: { data: Row }) => created.push(data)),
    },
    playbookVersion: { findFirst: vi.fn(async () => ({ body: 'Nada ramah dan sederhana.' })) },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
  };
  return { db: db as never, created, logs, raw: db };
}
const input = (over: Partial<GenerateInput> = {}): GenerateInput => ({ campaignId: CAMPAIGN, claimIds: [ID(1), ID(2)], destination: 'FORMULIR', cta: 'DAFTAR', metaFormId: '', planStart: '2026-12-10', planEnd: '2026-12-31', count: 3, ...over });
const deps = (over: Partial<GenerateDeps> = {}): GenerateDeps => ({ now: NOW, stopped: false, llm: null, ...over });
const answer = (text: string) => vi.mocked(askLlm).mockResolvedValueOnce({ ok: true, text, model: 'stand-in:1', costMicroIdr: 1000n, usedPercent: 1, warn: false } as never);
const refuse = (reason: string) => vi.mocked(askLlm).mockResolvedValueOnce({ ok: false, reason, costMicroIdr: 0n } as never);
const GOOD = 'JUDUL: Jadi calon mitra\nTEKS: Kenali kemitraan Hydromart. <<A>> <<B>>\nDESKRIPSI: Kemitraan depot';

beforeEach(() => vi.mocked(askLlm).mockReset());

describe('the fixed template words', () => {
  it('has hooks and headlines with no digit, the words "calon mitra" in every hook, and nothing the ad rules refuse', () => {
    for (const objective of ['FORMULIR', 'LEAD_ADS', 'WHATSAPP']) {
      for (let n = 0; n < 3; n++) {
        const hook = hookOf(objective, n);
        expect(hook, hook).not.toMatch(DIGIT);
        expect(breaksAdRules(hook), hook).toBe(false);
      }
    }
    expect(new Set(HEADLINES).size).toBe(5);
    for (const h of HEADLINES) {
      expect(h.length).toBeLessThanOrEqual(LIMITS.headline);
      expect(h).not.toMatch(DIGIT);
      expect(breaksAdRules(h)).toBe(false);
    }
  });

  it('is hook + claim sentences verbatim + the call to action line, and never a claim as headline', () => {
    const w = templateWords('FORMULIR', 'DAFTAR', 0, CLAIMS.slice(0, 2))!;
    expect(w.primaryText).toBe(`${hookOf('FORMULIR', 0)} ${CLAIMS[0]!.text} ${CLAIMS[1]!.text} Daftar sebagai calon mitra Hydromart.`);
    expect(w.headline).toBe(HEADLINES[0]);
    expect(w.used).toBe(2);
  });

  it('trims by whole sentences to 500: the last claims first, then the hook, then the call to action', () => {
    const long = (n: number) => claim(n, `${'Kalimat panjang tentang mesin dan dukungan. '.repeat(4).trim()} ${n}`); // about 165 characters
    const w = templateWords('FORMULIR', 'DAFTAR', 0, [long(1), long(2), long(3), ])!;
    expect(w.primaryText.length).toBeLessThanOrEqual(500);
    const fat = claim(4, 'x'.repeat(440));
    expect(templateWords('FORMULIR', 'DAFTAR', 0, [fat])!.primaryText).toBe(`${fat.text} Daftar sebagai calon mitra Hydromart.`); // the hook goes, the claim stays whole, calon mitra stays
    expect(templateWords('FORMULIR', 'DAFTAR', 0, [claim(9, 'z'.repeat(480))])).toBeNull(); // nothing that keeps calon mitra fits
    expect(templateWords('FORMULIR', 'DAFTAR', 0, [claim(5, 'y'.repeat(501))])).toBeNull();
    const two = templateWords('FORMULIR', 'DAFTAR', 0, [claim(6, 'a'.repeat(200)), claim(7, 'b'.repeat(200)), claim(8, 'c'.repeat(200))])!;
    expect(two.used).toBe(2); // the third claim does not fit and is not cited
    expect(two.primaryText.includes('c'.repeat(200))).toBe(false);
  });

  it('keeps the words "calon mitra" in every objective x hook x call to action, trimmed or not', () => {
    for (const objective of ['FORMULIR', 'LEAD_ADS', 'WHATSAPP']) {
      for (let n = 0; n < 5; n++) {
        for (const cta of ['DAFTAR', 'HUBUNGI_KAMI', 'KIRIM_PESAN_WHATSAPP', 'PELAJARI_SELENGKAPNYA']) {
          for (const size of [10, 200, 330, 440]) {
            const w = templateWords(objective, cta, n, [claim(1, 'k'.repeat(size))]);
            if (w) expect(w.primaryText, `${objective} ${n} ${cta} ${size}`).toMatch(/calon mitra/i);
          }
        }
      }
    }
  });
});

describe('the model answer', () => {
  it('reads three labelled lines and nothing else', () => {
    expect(parseAnswer(GOOD)).toEqual({ headline: 'Jadi calon mitra', body: 'Kenali kemitraan Hydromart. <<A>> <<B>>', description: 'Kemitraan depot' });
    expect(parseAnswer('JUDUL: a\nTEKS: b')).toBeNull();
    expect(parseAnswer('TEKS: b\nJUDUL: a\nDESKRIPSI: c')).toBeNull();
  });

  it('asks with the claims, the objective key and the destination key only, no personal data, no numbers', async () => {
    answer(GOOD);
    const r = await llmWords(fakeDb().db, { objective: 'FORMULIR', destination: 'FORMULIR', cta: 'DAFTAR', claims: CLAIMS.slice(0, 2), playbook: null, entityId: ENTITY });
    expect(r).toMatchObject({ ok: true, model: 'stand-in:1' });
    const req = vi.mocked(askLlm).mock.calls[0]![1];
    expect(req).toMatchObject({ purpose: 'agent:iklan', personalData: false, numbers: {} });
    expect(req.messages[0]!.content).toBe(`Tujuan kampanye: FORMULIR\nTempat tujuan: FORMULIR\nKlaim yang boleh dikutip:\n<<A>> ${CLAIMS[0]!.text}\n<<B>> ${CLAIMS[1]!.text}`);
  });
});

describe('generateVariants without a key', () => {
  it('drafts the asked number as templates with no person author, each citing its claims, and logs ids and counts only', async () => {
    const { db, created, logs } = fakeDb();
    const r = await generateVariants(db, MARKETING, input(), deps());
    expect(r).toMatchObject({ ok: true, done: 'GENERATED', id: CAMPAIGN, made: 3, llm: 0, skipped: 0 });
    expect(created).toHaveLength(3);
    expect(created.every((c) => c.author === 'AGENT_TEMPLATE' && c.model === null && c.createdBy === null && c.format === 'GAMBAR' && !('status' in c))).toBe(true);
    expect(new Set(created.map((c) => c.headline)).size).toBe(3);
    expect(created[0]!.primaryText).toContain(CLAIMS[0]!.text);
    expect(created[0]).toMatchObject({ claims: { create: [{ claimId: ID(1) }, { claimId: ID(2) }] }, metaFormId: null, planStart: '2026-12-10', planEnd: '2026-12-31' });
    expect(String(created[0]!.visualBrief)).toMatch(/Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI\.$/);
    expect(String(created[0]!.code)).toMatch(/^a-[2-9a-hjkmnp-z]{6}$/);
    expect(logs).toEqual([expect.objectContaining({ agentId: 'iklan', kind: 'AD_DRAFT', outcome: 'DONE', summary: `campaign=${CAMPAIGN} asked=3 made=3 llm=0 skipped=0` })]);
    expect(askLlm).not.toHaveBeenCalled();
  });

  it('starts at a new hook and headline on a rerun, and skips a variant that repeats existing words', async () => {
    const a = fakeDb({ existing: 2 });
    await generateVariants(a.db, MARKETING, input({ count: 1 }), deps());
    expect(a.created[0]!.headline).toBe(HEADLINES[2]);
    const b = fakeDb({ clash: true });
    expect(await generateVariants(b.db, MARKETING, input({ count: 2 }), deps())).toEqual({ ok: false, error: 'DUPLICATE' });
    expect(b.created).toEqual([]);
  });

  it('refuses: a role that only reads, the stopped agent (not even a template), bad count, no claim, a claim not valid on both days, a full campaign', async () => {
    const f = fakeDb();
    expect(await generateVariants(f.db, FINANCE, input(), deps())).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await generateVariants(f.db, MARKETING, input(), deps({ stopped: true }))).toEqual({ ok: false, error: 'AGENT_STOPPED' });
    for (const count of [0, 6, 1.5, Number.NaN]) expect(await generateVariants(f.db, MARKETING, input({ count }), deps())).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await generateVariants(f.db, MARKETING, input({ claimIds: [] }), deps())).toEqual({ ok: false, error: 'NO_CLAIM' });
    expect(await generateVariants(f.db, MARKETING, input({ claimIds: [ID(1), ID(2), ID(3), ID(4)] }), deps())).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await generateVariants(f.db, MARKETING, input({ planStart: '2026-11-20' }), deps())).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await generateVariants(f.db, MARKETING, input({ destination: 'FORMULIR_META' }), deps())).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await generateVariants(fakeDb({ claims: [claim(1, 'x', { status: 'WITHDRAWN' })] }).db, MARKETING, input({ claimIds: [ID(1)] }), deps())).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await generateVariants(fakeDb({ existing: 20 }).db, MARKETING, input(), deps())).toEqual({ ok: false, error: 'TOO_MANY' });
    expect(f.created).toEqual([]);
    expect(f.logs).toEqual([]);
  });

  it('stops at 20 per campaign: 18 existing and 5 asked makes 2', async () => {
    const f = fakeDb({ existing: 18 });
    expect(await generateVariants(f.db, MARKETING, input({ count: 5 }), deps())).toMatchObject({ ok: true, made: 2 });
  });

  it('files a Meta form id only for the Meta form destination', async () => {
    const f = fakeDb({ objective: 'LEAD_ADS' });
    await generateVariants(f.db, MARKETING, input({ destination: 'FORMULIR_META', metaFormId: '123456789', count: 1 }), deps());
    expect(f.created[0]).toMatchObject({ destination: 'FORMULIR_META', metaFormId: '123456789' });
  });
});

describe('generateVariants with a key (stand-in vendor)', () => {
  const llm = { entityId: ENTITY };

  it('stores the model words with the claims put in verbatim, author AGENT_LLM and the model name', async () => {
    answer(GOOD);
    const { db, created, logs } = fakeDb();
    const r = await generateVariants(db, MARKETING, input({ count: 1 }), deps({ llm }));
    expect(r).toMatchObject({ ok: true, made: 1, llm: 1 });
    expect(created[0]).toMatchObject({ author: 'AGENT_LLM', model: 'stand-in:1', createdBy: null, headline: 'Jadi calon mitra', description: 'Kemitraan depot', primaryText: `Kenali kemitraan Hydromart. ${CLAIMS[0]!.text} ${CLAIMS[1]!.text}` });
    expect(logs).toEqual([expect.objectContaining({ kind: 'AD_DRAFT', outcome: 'DONE', costMicroIdr: 1000n, summary: `campaign=${CAMPAIGN} asked=1 made=1 llm=1 skipped=0` })]);
  });

  it.each([
    ['a missing marker', 'JUDUL: Jadi calon mitra\nTEKS: Kenali kemitraan. <<A>>\nDESKRIPSI: x', 'MARKER'],
    ['a stray digit', 'JUDUL: Jadi calon mitra\nTEKS: Untung 30 kali. <<A>> <<B>>\nDESKRIPSI: x', 'NUMBER'],
    ['a number word', 'JUDUL: Jadi calon mitra\nTEKS: Dua depot menanti. <<A>> <<B>>\nDESKRIPSI: x', 'NUMBER_WORD'],
    ['a banned phrase', 'JUDUL: Tanpa modal\nTEKS: Kenali kemitraan. <<A>> <<B>>\nDESKRIPSI: x', 'WORDING'],
    ['an urgency phrase', 'JUDUL: Jadi calon mitra\nTEKS: Kuota terbatas. <<A>> <<B>>\nDESKRIPSI: x', 'WORDING'],
    ['a headline over 40 characters', `JUDUL: ${'Jadi calon mitra '.repeat(3).trim()}\nTEKS: Kenali. <<A>> <<B>>\nDESKRIPSI: x`, 'LENGTH'],
    ['a text that is not three lines', 'Kenali kemitraan. <<A>> <<B>>', 'FORMAT'],
  ])('falls back to the template for %s', async (_name, text, why) => {
    answer(text);
    const { db, created, logs } = fakeDb();
    const r = await generateVariants(db, MARKETING, input({ count: 1 }), deps({ llm }));
    expect(r).toMatchObject({ ok: true, made: 1, llm: 0 });
    expect(created[0]).toMatchObject({ author: 'AGENT_TEMPLATE', model: null });
    expect(logs[0]).toMatchObject({ kind: 'AD_DRAFT', outcome: 'FALLBACK_TEMPLATE', summary: `campaign=${CAMPAIGN} n=1 why=${why}` });
  });

  it('falls back when the answer is capped or switched off by the guard, and still pays the cost it reports', async () => {
    refuse('CAPPED');
    const { db, created, logs } = fakeDb();
    expect(await generateVariants(db, MARKETING, input({ count: 1 }), deps({ llm }))).toMatchObject({ ok: true, made: 1, llm: 0 });
    expect(created[0]).toMatchObject({ author: 'AGENT_TEMPLATE' });
    expect(logs[0]).toMatchObject({ outcome: 'FALLBACK_TEMPLATE', summary: `campaign=${CAMPAIGN} n=1 why=CAPPED` });
  });

  it('answers TOO_MANY when the database cap trigger fires mid-run (another run got there first), keeping what was made and logging it', async () => {
    const f = fakeDb();
    let calls = 0;
    f.raw.adVariant.create.mockImplementation((async ({ data }: { data: Row }) => {
      if (++calls === 2) throw new Error('at most 20 variants per campaign');
      return f.created.push(data);
    }) as never);
    expect(await generateVariants(f.db, MARKETING, input({ count: 3 }), deps())).toEqual({ ok: false, error: 'TOO_MANY' });
    expect(f.created).toHaveLength(1);
    expect(f.logs.at(-1)).toMatchObject({ kind: 'AD_DRAFT', summary: `campaign=${CAMPAIGN} asked=3 made=1 llm=0 skipped=0 capped=1` });
  });

  it('runs on templates and says so once when a key is ready but no legal entity is set', async () => {
    const { db, created, logs } = fakeDb();
    await generateVariants(db, MARKETING, input({ count: 2 }), deps({ llm: { entityId: null } }));
    expect(askLlm).not.toHaveBeenCalled();
    expect(created).toHaveLength(2);
    expect(logs.filter((l) => l.outcome === 'FALLBACK_TEMPLATE')).toEqual([expect.objectContaining({ summary: `campaign=${CAMPAIGN} why=NO_ENTITY` })]);
  });
});

describe('writeWeekly', () => {
  const WEEK = '2026-12-07'; // NOW is Monday 7 Dec, 06.30 WIB
  const TODAY = '2026-12-07';
  const CAMP = (n: number) => ID(90 + n);
  const pattern = (campaignId: string, over: Row = {}): Row => ({
    id: ID(50),
    campaignId,
    headline: 'Pola',
    primaryText: 'Teks pola',
    destination: 'FORMULIR',
    cta: 'HUBUNGI_KAMI',
    metaFormId: null,
    planStart: '2026-12-01',
    planEnd: '2026-12-31',
    status: 'APPROVED',
    createdAt: 1,
    claims: [{ claimId: ID(2) }, { claimId: ID(1) }],
    ...over,
  });
  function weekDb(campaigns: { id: string; status: string }[], seed: Row[], opts: { editedMeanwhile?: boolean } = {}) {
    const rows = [...seed];
    const logs: Row[] = [];
    const notices = new Map<string, Row>();
    const of = (campaignId: unknown) => rows.filter((r) => r.campaignId === campaignId);
    const db = {
      $transaction: async (fn: (t: unknown) => unknown) => fn(db),
      $queryRaw: vi.fn(async () => []),
      adCampaign: {
        findMany: vi.fn(async ({ where }: { where: { status: { in: string[] } } }) => campaigns.filter((c) => where.status.in.includes(c.status))),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, objective: 'FORMULIR' })),
      },
      claim: { findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => CLAIMS.filter((c) => where.id.in.includes(c.id))) },
      adVariant: {
        count: vi.fn(async ({ where }: { where: Row }) => of(where.campaignId).length),
        // With a headline it is the duplicate check; without one, the newest variant of the campaign.
        findFirst: vi.fn(async ({ where }: { where: Row }) => {
          if (where.headline) return of(where.campaignId).find((r) => r.headline === where.headline && r.primaryText === where.primaryText) ?? null;
          const newest = of(where.campaignId).sort((a, b) => (b.createdAt as number) - (a.createdAt as number))[0];
          // A row this run created keeps the nested write; a read answers the rows of the join table.
          return newest ? { ...newest, claims: (newest.claims as { create?: Row[] }).create ?? newest.claims } : null;
        }),
        create: vi.fn(async ({ data }: { data: Row }) => {
          const row = { ...data, id: ID(10 + rows.length), status: 'DRAFT', lastEditedBy: opts.editedMeanwhile ? ID(3) : null, createdAt: 10 + rows.length };
          rows.push(row);
          return row;
        }),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const row = rows.find((r) => r.id === where.id)!;
          return { ...row, claims: (row.claims as { create: { claimId: string }[] }).create.map((c) => ({ claim: CLAIMS.find((x) => x.id === c.claimId) })) };
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
      },
      playbookVersion: { findFirst: vi.fn(async () => null) },
      agentWorkLog: {
        count: vi.fn(async ({ where }: { where: { kind: string; summary: { startsWith: string } } }) => logs.filter((l) => l.kind === where.kind && String(l.summary).startsWith(where.summary.startsWith)).length),
        create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)),
      },
      agent: { findUnique: vi.fn(async () => ({ id: 'iklan', name: 'Iklan', bossRole: 'MARKETING' })) },
      hdEvent: {
        createMany: vi.fn(async ({ data }: { data: Row[] }) => {
          const key = String(data[0]!.eventId);
          if (notices.has(key)) return { count: 0 };
          notices.set(key, data[0]!);
          return { count: 1 };
        }),
      },
    };
    const made = () => rows.filter((r) => !seed.includes(r));
    return { db: db as never, made, logs, notices, raw: db };
  }
  const running = [{ id: CAMP(0), status: 'LIVE' }];
  beforeEach(() => vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', ENTITY));
  afterEach(() => vi.unstubAllEnvs());

  it('writes 3 on the pattern of the newest variant, never starting before today, and submits them with no submitter', async () => {
    const f = weekDb(running, [pattern(CAMP(0), { createdAt: 0, cta: 'DAFTAR', planEnd: '2026-12-20' }), pattern(CAMP(0))]);
    expect(await writeWeekly(f.db, WEEK, deps())).toEqual({ weekStart: WEEK, campaigns: 1, made: 3, submitted: 3 });
    expect(f.made()).toHaveLength(3);
    for (const v of f.made()) {
      expect(v).toMatchObject({ destination: 'FORMULIR', cta: 'HUBUNGI_KAMI', planStart: TODAY, planEnd: '2026-12-31', createdBy: null, status: 'PENDING', submittedAt: NOW, claims: { create: [{ claimId: ID(2) }, { claimId: ID(1) }] } });
      expect(v.submittedBy ?? null).toBeNull();
    }
    expect(f.logs).toEqual([expect.objectContaining({ agentId: 'iklan', kind: 'AD_WEEKLY', outcome: 'DONE', summary: `week=${WEEK} campaign=${CAMP(0)} made=3 submitted=3` })]);
    expect([...f.notices.values()]).toEqual([expect.objectContaining({ eventId: `ai-agent-notice:ad-ready:${TODAY}`, data: { agentId: 'iklan', agentName: 'Iklan', kind: 'AD_READY', bossRole: 'MARKETING' } })]);
  });

  it('keeps a start day that is still ahead', async () => {
    const f = weekDb(running, [pattern(CAMP(0), { planStart: '2026-12-15' })]);
    await writeWeekly(f.db, WEEK, deps());
    expect(f.made().map((v) => v.planStart)).toEqual(['2026-12-15', '2026-12-15', '2026-12-15']);
  });

  it('writes nothing more on a second run of the same week, and again the week after', async () => {
    const f = weekDb(running, [pattern(CAMP(0))]);
    await writeWeekly(f.db, WEEK, deps());
    expect(await writeWeekly(f.db, WEEK, deps())).toEqual({ weekStart: WEEK, campaigns: 0, made: 0, submitted: 0 });
    expect(f.made()).toHaveLength(3);
    expect(f.notices.size).toBe(1);
    expect((await writeWeekly(f.db, '2026-12-14', deps())).campaigns).toBe(1);
  });

  it('two runs at once are one run', async () => {
    const f = weekDb(running, [pattern(CAMP(0))]);
    await Promise.all([writeWeekly(f.db, WEEK, deps()), writeWeekly(f.db, WEEK, deps())]);
    expect(f.made()).toHaveLength(3);
  });

  it('skips a campaign with no variant, a finished one and one whose plan ended', async () => {
    const campaigns = [{ id: CAMP(0), status: 'PLANNED' }, { id: CAMP(1), status: 'ENDED' }, { id: CAMP(2), status: 'LIVE' }];
    const f = weekDb(campaigns, [pattern(CAMP(1)), pattern(CAMP(2), { planEnd: '2026-12-06' })]);
    expect(await writeWeekly(f.db, WEEK, deps())).toEqual({ weekStart: WEEK, campaigns: 0, made: 0, submitted: 0 });
    expect(f.made()).toEqual([]);
    expect(f.logs).toEqual([]);
    expect(f.notices.size).toBe(0);
  });

  it('leaves a variant that fails a check as a draft, and queues no notice', async () => {
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', ''); // the lead form is not usable
    const f = weekDb(running, [pattern(CAMP(0))]);
    expect(await writeWeekly(f.db, WEEK, deps())).toEqual({ weekStart: WEEK, campaigns: 1, made: 3, submitted: 0 });
    expect(f.made().every((v) => v.status === 'DRAFT')).toBe(true);
    expect(f.notices.size).toBe(0);
  });

  it('does not submit a variant a person edited in the meantime', async () => {
    const f = weekDb(running, [pattern(CAMP(0))], { editedMeanwhile: true });
    expect((await writeWeekly(f.db, WEEK, deps())).submitted).toBe(0);
    expect(f.made().every((v) => v.status === 'DRAFT')).toBe(true);
  });

  it('does nothing at all while the agent is switched off', async () => {
    const f = weekDb(running, [pattern(CAMP(0))]);
    expect(await writeWeekly(f.db, WEEK, deps({ stopped: true }))).toEqual({ weekStart: WEEK, campaigns: 0, made: 0, submitted: 0 });
    expect(f.raw.adCampaign.findMany).not.toHaveBeenCalled();
    expect(f.made()).toEqual([]);
  });
});
