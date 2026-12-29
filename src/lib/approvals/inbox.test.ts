import { afterEach, describe, expect, it, vi } from 'vitest';

import { canApprove } from '@/components/approval';

import { escalateOverdue, holdVerdict, loadInbox, loadSeen, recentRevisions } from './inbox';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const DEPOT = ID(9);
const NOW = new Date('2026-12-01T00:00:00Z');
const OLD = new Date('2026-11-20T00:00:00Z');

type ClaimRow = { id: string; text: string; submittedAt: Date };
type PostRow = { id: string; channel: string; scheduledOn: string; title: string; body: string; topic: string; submittedAt: Date; createdAt: Date; claims: { claim: { id: string; text: string; status: string; validFrom: string; validTo: string | null } }[] };

function fakeDb(over: { claims?: ClaimRow[]; posts?: PostRow[]; versions?: unknown[]; templates?: unknown[]; accounts?: unknown[]; ads?: unknown[]; targets?: { id: string; agentId: string; weekStart: string; proposedAt: Date }[]; escalations?: { kind: string; itemId: string; escalatedTo: string }[]; hold?: 'ACTIVE' | 'ENDED' | null; drafts?: unknown[]; locks?: unknown[]; caps?: unknown[]; teamCapMicro?: bigint | null } = {}) {
  const createMany = vi.fn(async ({ data }: { data: unknown[]; skipDuplicates?: boolean }) => ({ count: data.length }));
  const db = {
    agent: {
      findMany: vi.fn(async () => [{ id: 'kepala-tim', name: 'Kepala Tim', bossRole: 'DIREKTUR' }, ...(over.drafts ? [{ id: 'konten', name: 'Konten', bossRole: 'MARKETING' }] : [])]),
      findUnique: vi.fn(async () => ({ bossRole: 'FINANCE' })),
    },
    playbookVersion: {
      // version 1 is superseded by version 2 of the same agent
      findMany: vi.fn(async () => [
        { id: ID(1), agentId: 'kepala-tim', version: 1, createdAt: OLD },
        { id: ID(2), agentId: 'kepala-tim', version: 2, createdAt: OLD },
        ...(over.drafts ?? []),
      ]),
      groupBy: vi.fn(async () => [{ agentId: 'kepala-tim', _max: { version: 2 } }, ...(over.drafts ? [{ agentId: 'konten', _max: { version: 3 } }] : [])]),
    },
    agentLock: { findMany: vi.fn(async () => over.locks ?? []) },
    capProposal: { findMany: vi.fn(async () => over.caps ?? []) },
    spendCap: { findUnique: vi.fn(async () => (over.teamCapMicro === undefined || over.teamCapMicro === null ? null : { monthlyCapMicroIdr: over.teamCapMicro })) },
    weeklyTarget: { findMany: vi.fn(async () => over.targets ?? [{ id: ID(3), agentId: 'kepala-tim', weekStart: '2026-11-30', proposedAt: NOW }]) },
    financeFlag: { findMany: vi.fn(async () => [{ id: ID(4), rule: 'LARGE_SHORTFALL', period: '2026-11-20..2026-11-26', depotId: DEPOT, createdAt: OLD }]) },
    claim: { findMany: vi.fn(async () => over.claims ?? []), findFirst: vi.fn(async () => null) },
    contentItem: { findMany: vi.fn(async () => over.posts ?? []) },
    sitePageVersion: { findMany: vi.fn(async () => over.versions ?? []) },
    quoteTemplate: { findMany: vi.fn(async () => over.templates ?? []) },
    $queryRaw: vi.fn(async () => over.accounts ?? []),
    adVariant: { findMany: vi.fn(async () => over.ads ?? []) },
    approvalEscalation: { findMany: vi.fn(async () => over.escalations ?? []), createMany },
    depotHoldState: { findUnique: vi.fn(async () => (over.hold ? { status: over.hold } : null)) },
  };
  return { db: db as never, createMany };
}

const me = (role: string, manage: boolean) => ({ read: true, manage, stop: false, role });

describe('loadSeen', () => {
  it('gives a reader every open item, and marks the ones they may decide', async () => {
    const boss = await loadSeen(fakeDb().db, me('FINANCE', false), NOW);
    expect(boss.length).toBe(3);
    expect(boss.filter((i) => i.mine).map((i) => i.kind)).toEqual(['FLAG']);
    expect((await loadSeen(fakeDb().db, me('HEAD_OFFICE', false), NOW)).some((i) => i.mine)).toBe(false);
    expect((await loadSeen(fakeDb().db, me('DIREKTUR', true), NOW)).every((i) => i.mine)).toBe(true);
  });
});

describe('loadSeen gates', () => {
  it('lists a flag only to the roles that may view flags, or who decide it', async () => {
    const kinds = async (role: string, manage: boolean) => (await loadSeen(fakeDb().db, me(role, manage), NOW)).map((i) => i.kind);
    expect(await kinds('MARKETING', false)).not.toContain('FLAG');
    expect(await kinds('SALES', false)).not.toContain('FLAG');
    for (const role of ['FINANCE', 'HEAD_OFFICE', 'DIREKTUR']) expect(await kinds(role, false)).toContain('FLAG');
    expect(await kinds('MARKETING', true)).toContain('FLAG');
  });
});

describe('loadInbox', () => {
  it('lists a manager every open kind, hides a superseded playbook version, and marks what is overdue', async () => {
    const { db } = fakeDb();
    const items = await loadInbox(db, me('DIREKTUR', true), NOW);
    expect(items.map((i) => `${i.kind}:${i.id}`).sort()).toEqual([`FLAG:${ID(4)}`, `PLAYBOOK:${ID(2)}`, `TARGET:${ID(3)}`]);
    const by = Object.fromEntries(items.map((i) => [i.kind, i]));
    expect(by.PLAYBOOK!.overdue).toBe(true);
    expect(by.FLAG!.overdue).toBe(true);
    // Target of Monday 30 Nov is due 12.00 WIB that day: 1 Dec 00:00Z is after it.
    expect(by.TARGET!.overdue).toBe(true);
    expect(by.PLAYBOOK!.href).toBe('/tim-ai/kepala-tim');
  });

  it('shows the Keuangan boss only the flags, and a person with neither right nothing', async () => {
    const boss = await loadInbox(fakeDb().db, me('FINANCE', false), NOW);
    expect(boss.map((i) => i.kind)).toEqual(['FLAG']);
    expect(await loadInbox(fakeDb().db, me('HEAD_OFFICE', false), NOW)).toEqual([]);
  });

  it('shows who an item was escalated to', async () => {
    const { db } = fakeDb({ escalations: [{ kind: 'PLAYBOOK', itemId: ID(2), escalatedTo: 'SUPER_ADMIN' }] });
    const items = await loadInbox(db, me('DIREKTUR', true), NOW);
    expect(items.find((i) => i.kind === 'PLAYBOOK')!.escalatedTo).toBe('SUPER_ADMIN');
    expect(items.find((i) => i.kind === 'FLAG')!.escalatedTo).toBeNull();
  });

  it.each([
    ['ACTIVE', 'fail'],
    ['ENDED', 'pass'],
    [null, 'manual'],
  ] as const)('checks the flag depot hold: %s gives %s', async (hold, result) => {
    const items = await loadInbox(fakeDb({ hold }).db, me('DIREKTUR', true), NOW);
    expect(items.find((i) => i.kind === 'FLAG')!.checks[0]!.result).toBe(result);
    expect(items.find((i) => i.kind === 'PLAYBOOK')!.checks.map((c) => c.result)).toEqual(['manual']);
  });
});

describe('holdVerdict (Q-02 first)', () => {
  const db = (hold: 'ACTIVE' | 'ENDED' | null) => fakeDb({ hold }).db as never;
  it('a fresh Q-02 answer decides: on the map is HELD, off it NOT_HELD, whatever the own record says', async () => {
    expect(await holdVerdict(db('ENDED'), DEPOT, { holds: new Map([[DEPOT.toUpperCase(), {}]]), remembered: false })).toBe('HELD');
    expect(await holdVerdict(db('ACTIVE'), DEPOT, { holds: new Map(), remembered: false })).toBe('NOT_HELD');
  });
  it('a remembered answer is UNKNOWN, not the own record', async () => {
    expect(await holdVerdict(db('ENDED'), DEPOT, { holds: null, remembered: true })).toBe('UNKNOWN');
  });
  it('an unreadable Q-02 (or none given) falls back to the own record', async () => {
    expect(await holdVerdict(db('ACTIVE'), DEPOT, { holds: null, remembered: false })).toBe('HELD');
    expect(await holdVerdict(db(null), DEPOT)).toBe('UNKNOWN');
  });
  it('loadInbox reads the flag check from the Q-02 it was given', async () => {
    const items = await loadInbox(fakeDb({ hold: 'ENDED' }).db, me('DIREKTUR', true), NOW, [], { holds: new Map([[DEPOT, {}]]), remembered: false });
    expect(items.find((i) => i.kind === 'FLAG')!.checks[0]!.result).toBe('fail');
  });
});

describe('a target with a malformed weekStart', () => {
  const bad = [{ id: ID(5), agentId: 'kepala-tim', weekStart: 'not-a-date', proposedAt: NOW }];

  it('is listed last, never overdue, and warned about once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const items = await loadInbox(fakeDb({ targets: bad }).db, me('DIREKTUR', true), NOW);
    expect(items.at(-1)).toMatchObject({ kind: 'TARGET', id: ID(5), overdue: false });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('is not escalated', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db, createMany } = fakeDb({ targets: bad });
    await escalateOverdue(db, NOW);
    const data = (createMany.mock.calls[0]![0] as { data: { itemId: string }[] }).data;
    expect(data.some((d) => d.itemId === ID(5))).toBe(false);
    warn.mockRestore();
  });
});

const CLAIM_TEXT = 'Depot buka setiap hari pukul 07.00.';
const post = (status: string, over: Partial<PostRow> = {}): PostRow => ({
  id: ID(7),
  channel: 'INSTAGRAM',
  scheduledOn: '2026-12-10',
  title: 'Jam buka',
  body: 'Buka pukul 07.00.',
  topic: 'LAYANAN_DEPOT',
  submittedAt: new Date('2026-12-01T03:00:00Z'),
  createdAt: new Date('2026-12-01T01:00:00Z'),
  claims: [{ claim: { id: ID(8), text: CLAIM_TEXT, status, validFrom: '2026-12-01', validTo: null } }],
  ...over,
});

describe('claims and posts in the inbox (AI-30)', () => {
  const claim: ClaimRow = { id: ID(6), text: CLAIM_TEXT, submittedAt: new Date('2026-12-01T03:00:00Z') };

  it('lists a submitted claim and a pending post for a manager, with their screens and automatic checks', async () => {
    const items = await loadInbox(fakeDb({ claims: [claim], posts: [post('APPROVED')] }).db, me('DIREKTUR', true), new Date('2026-12-02T00:00:00Z'));
    const by = Object.fromEntries(items.filter((i) => i.kind === 'CLAIM' || i.kind === 'CONTENT').map((i) => [i.kind, i]));
    expect(by.CLAIM).toMatchObject({ href: '/klaim/' + ID(6), overdue: false });
    expect(by.CLAIM!.checks.map((c) => c.result)).toEqual(['pass', 'manual']);
    expect(by.CONTENT).toMatchObject({ href: '/konten/' + ID(7), overdue: false });
    expect(by.CONTENT!.checks.map((c) => c.result)).toEqual(['pass', 'pass', 'pass', 'manual']);
  });

  it('checks a video with frames by its 8 rules, and one with unreadable frames by a failed check, never the old four (AK-7b)', async () => {
    const asset = (frames: unknown) => ({ durationSec: 10, shotList: 'Adegan 1: grafik.', onScreenText: '', frames });
    const good = [{ n: 1, name: 'Pembuka', startSec: 0, endSec: 10, subtitle: 'Halo.', motion: [], aspect: 'VERTICAL' }];
    const checks = async (frames: unknown) => {
      const items = await loadInbox(fakeDb({ posts: [post('APPROVED', { videoAsset: asset(frames) } as never)] }).db, me('DIREKTUR', true), NOW);
      return items.find((i) => i.kind === 'CONTENT')!.checks;
    };
    expect(await checks(good)).toHaveLength(8);
    expect(await checks([{ n: 9 }])).toEqual([{ result: 'fail', text: 'Frame video tidak terbaca', automatic: true }]);
  });

  it('shows neither to someone who may not decide them', async () => {
    const items = await loadInbox(fakeDb({ claims: [claim], posts: [post('APPROVED')] }).db, me('MARKETING', false), NOW);
    expect(items).toEqual([]);
  });

  it('fails the citation check of a post when a claim it cites was withdrawn, so the approval is blocked', async () => {
    const items = await loadInbox(fakeDb({ posts: [post('WITHDRAWN')] }).db, me('DIREKTUR', true), new Date('2026-12-02T00:00:00Z'));
    const c = items.find((i) => i.kind === 'CONTENT')!.checks;
    expect(c[0]).toMatchObject({ result: 'fail', automatic: true, text: 'Semua klaim yang dikutip disetujui dan berlaku pada tanggal tayang' });
    expect(canApprove(c, new Set([3]))).toBe(false);
  });

  it('fails the wording and number checks on their own, and a claim with forbidden wording', async () => {
    const bad = await loadInbox(fakeDb({ claims: [{ ...claim, text: 'Pasti untung bagi calon mitra.' }], posts: [post('APPROVED', { body: 'Pasti untung 99 persen.' })] }).db, me('DIREKTUR', true), NOW);
    expect(bad.find((i) => i.kind === 'CLAIM')!.checks[0]!.result).toBe('fail');
    expect(bad.find((i) => i.kind === 'CONTENT')!.checks.map((c) => c.result)).toEqual(['pass', 'fail', 'fail', 'manual']);
  });

  it('is overdue 3 days after a claim and 2 days after a post were submitted, and escalated once each to DIREKTUR', async () => {
    const f = fakeDb({ claims: [claim], posts: [post('APPROVED')] });
    const before = await loadInbox(f.db, me('DIREKTUR', true), new Date('2026-12-03T02:00:00Z'));
    expect(before.find((i) => i.kind === 'CLAIM')!.overdue).toBe(false);
    expect(before.find((i) => i.kind === 'CONTENT')!.overdue).toBe(false);
    const after = await loadInbox(f.db, me('DIREKTUR', true), new Date('2026-12-04T04:00:00Z'));
    expect(after.filter((i) => i.kind === 'CLAIM' || i.kind === 'CONTENT').every((i) => i.overdue)).toBe(true);
    await escalateOverdue(f.db, new Date('2026-12-04T04:00:00Z'));
    const data = f.createMany.mock.calls.at(-1)![0] as { data: { kind: string; escalatedTo: string }[]; skipDuplicates: boolean };
    expect(data.skipDuplicates).toBe(true);
    expect(data.data.filter((d) => d.kind === 'CLAIM' || d.kind === 'CONTENT').map((d) => d.kind + '>' + d.escalatedTo).sort()).toEqual(['CLAIM>DIREKTUR', 'CONTENT>DIREKTUR']);
  });
});

describe('site page versions in the inbox (AI-15)', () => {
  const version = (claimText: string, over: Record<string, unknown> = {}) => ({
    id: ID(5),
    number: 2,
    title: 'Peluang dan paket',
    metaTitle: 'Peluang',
    metaDescription: 'Paket kemitraan.',
    blocks: [{ type: 'CLAIM', claimId: ID(8) }],
    submittedAt: new Date('2026-12-01T03:00:00Z'),
    createdAt: new Date('2026-12-01T00:00:00Z'),
    page: { slug: 'peluang' },
    claims: [{ claim: { id: ID(8), text: claimText, status: 'APPROVED', validFrom: '2026-01-01', validTo: null, figureKey: null } }],
    ...over,
  });

  it('lists a pending version for a manager with its page, three automatic checks and the legal reminder', async () => {
    const items = await loadInbox(fakeDb({ versions: [version('Depot buka setiap hari.')] }).db, me('DIREKTUR', true), new Date('2026-12-02T00:00:00Z'));
    const v = items.find((i) => i.kind === 'SITUS')!;
    expect(v).toMatchObject({ href: '/kelola-situs/peluang', overdue: false, escalatedTo: null });
    expect(v.checks.map((c) => c.result)).toEqual(['pass', 'pass', 'pass', 'manual', 'manual']);
    expect(await loadInbox(fakeDb({ versions: [version('Depot buka setiap hari.')] }).db, me('MARKETING', false), NOW)).toEqual([]);
  });

  it('fails the citation check when a cited claim was withdrawn, and is overdue 2 days after submission, escalated to DIREKTUR', async () => {
    const f = fakeDb({ versions: [version('Depot buka setiap hari.', { claims: [{ claim: { id: ID(8), text: 'Depot buka setiap hari.', status: 'WITHDRAWN', validFrom: '2026-01-01', validTo: null, figureKey: null } }] })] });
    const items = await loadInbox(f.db, me('DIREKTUR', true), new Date('2026-12-03T04:00:00Z'));
    const v = items.find((i) => i.kind === 'SITUS')!;
    expect(v.checks[0]).toMatchObject({ result: 'fail', automatic: true });
    expect(v.overdue).toBe(true);
    await escalateOverdue(f.db, new Date('2026-12-03T04:00:00Z'));
    const data = f.createMany.mock.calls.at(-1)![0] as { data: { kind: string; escalatedTo: string }[] };
    expect(data.data.filter((d) => d.kind === 'SITUS').map((d) => d.escalatedTo)).toEqual(['DIREKTUR']);
  });
});

describe('a pending quote template (AI-24)', () => {
  const template = (over: Record<string, unknown> = {}) => ({
    id: ID(9),
    kind: 'QUOTE',
    number: 2,
    title: 'Penawaran paket',
    blocks: [{ type: 'CLAIM', claimId: ID(8) }],
    submittedAt: new Date('2026-12-01T03:00:00Z'),
    createdAt: new Date('2026-12-01T00:00:00Z'),
    claims: [{ claim: { id: ID(8), text: 'Depot buka setiap hari.', status: 'APPROVED', validFrom: '2026-01-01', validTo: null, figureKey: null } }],
    ...over,
  });

  it('lists for a manager with three automatic checks and the legal reminder, and links to the template screen', async () => {
    const items = await loadInbox(fakeDb({ templates: [template()] }).db, me('DIREKTUR', true), new Date('2026-12-02T00:00:00Z'));
    const t = items.find((i) => i.kind === 'TEMPLAT')!;
    expect(t).toMatchObject({ href: `/dokumen/templat/${ID(9)}`, title: 'Templat penawaran 2: Penawaran paket', overdue: false });
    expect(t.checks.map((c) => c.result)).toEqual(['pass', 'pass', 'pass', 'manual', 'manual']);
    expect(await loadInbox(fakeDb({ templates: [template()] }).db, me('MARKETING', false), NOW)).toEqual([]);
  });

  it('fails the citation check when a cited claim was withdrawn, and is overdue 2 days after submission', async () => {
    const f = fakeDb({ templates: [template({ claims: [{ claim: { id: ID(8), text: 'Depot buka setiap hari.', status: 'WITHDRAWN', validFrom: '2026-01-01', validTo: null, figureKey: null } }] })] });
    const t = (await loadInbox(f.db, me('DIREKTUR', true), new Date('2026-12-03T04:00:00Z'))).find((i) => i.kind === 'TEMPLAT')!;
    expect(t.checks[0]).toMatchObject({ result: 'fail', automatic: true });
    expect(t.overdue).toBe(true);
  });
});

describe('a pending official account (AI-25a)', () => {
  const account = { id: ID(7), legal_entity_id: ID(5), bank_name: 'Bank Contoh', submitted_at: new Date('2026-12-01T03:00:00Z'), created_at: new Date('2026-12-01T00:00:00Z') };

  it('lists for a manager only, with the manual comparison check, due 2 days after submission', async () => {
    const t = (await loadInbox(fakeDb({ accounts: [account] }).db, me('DIREKTUR', true), new Date('2026-12-02T00:00:00Z'), [ID(5)])).find((i) => i.kind === 'REKENING')!;
    expect(t).toMatchObject({ href: `/dokumen/rekening/${ID(7)}`, title: 'Rekening resmi Bank Contoh', overdue: false });
    expect(t.dueAt.toISOString()).toBe('2026-12-03T03:00:00.000Z');
    expect(t.checks.map((c) => c.result)).toEqual(['manual']);
    // Another entity's pending account, or no entity list, leaks nothing.
    expect((await loadInbox(fakeDb({ accounts: [account] }).db, me('DIREKTUR', true), NOW, [ID(6)])).some((i) => i.kind === 'REKENING')).toBe(false);
    expect((await loadInbox(fakeDb({ accounts: [account] }).db, me('DIREKTUR', true), NOW)).some((i) => i.kind === 'REKENING')).toBe(false);
    expect((await loadInbox(fakeDb({ accounts: [account] }).db, me('FINANCE', false), NOW)).some((i) => i.kind === 'REKENING')).toBe(false);
  });
});

describe('a pending ad variant (AI-30c)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const ad = (over: Record<string, unknown> = {}) => ({
    id: ID(9),
    code: 'a-k7m2xq',
    campaignId: ID(5),
    headline: 'Jadi calon mitra',
    primaryText: 'Depot buka setiap hari pukul 07.00. Hubungi tim kemitraan Hydromart.',
    description: '',
    visualBrief: 'Foto depot. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.',
    planStart: '2026-12-10',
    planEnd: '2026-12-31',
    destination: 'WHATSAPP',
    metaFormId: null,
    submittedAt: new Date('2026-12-01T03:00:00Z'),
    createdAt: new Date('2026-12-01T00:00:00Z'),
    claims: [{ claim: { id: ID(8), text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null } }],
    ...over,
  });

  it('is absent while ADS_ENABLED is blank, and never queried', async () => {
    const f = fakeDb({ ads: [ad()] });
    expect((await loadInbox(f.db, me('DIREKTUR', true), NOW)).some((i) => i.kind === 'IKLAN')).toBe(false);
    expect((f.db as unknown as { adVariant: { findMany: ReturnType<typeof vi.fn> } }).adVariant.findMany).not.toHaveBeenCalled();
  });

  it('lists for a manager with the ad checklist (destination fails with no number 3), links to the variant, and is hidden from Marketing', async () => {
    vi.stubEnv('ADS_ENABLED', 'true');
    const items = await loadInbox(fakeDb({ ads: [ad()] }).db, me('DIREKTUR', true), new Date('2026-12-02T00:00:00Z'));
    const t = items.find((i) => i.kind === 'IKLAN')!;
    expect(t).toMatchObject({ href: `/iklan/${ID(5)}/varian/${ID(9)}`, overdue: false });
    expect(t.checks.map((c) => c.result)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'fail', 'manual', 'manual']);
    expect(canApprove(t.checks, new Set([6, 7]))).toBe(false);
    expect((await loadInbox(fakeDb({ ads: [ad()] }).db, me('MARKETING', false), NOW)).some((i) => i.kind === 'IKLAN')).toBe(false);
  });

  it('fails the claim check when the cited claim was withdrawn, and is overdue 2 days after submission', async () => {
    vi.stubEnv('ADS_ENABLED', 'true');
    const gone = ad({ claims: [{ claim: { id: ID(8), text: 'Depot buka setiap hari pukul 07.00.', status: 'WITHDRAWN', validFrom: '2026-12-01', validTo: null } }] });
    const t = (await loadInbox(fakeDb({ ads: [gone] }).db, me('DIREKTUR', true), new Date('2026-12-03T04:00:00Z'))).find((i) => i.kind === 'IKLAN')!;
    expect(t.checks[0]).toMatchObject({ result: 'fail', automatic: true });
    expect(t.overdue).toBe(true);
  });
});

describe('escalateOverdue', () => {
  it('marks only what is overdue, each to its next approver', async () => {
    const { db, createMany } = fakeDb();
    // 30 Nov 11.00 WIB: the target (due 12.00 WIB) is still on time; the playbook and the flag are overdue.
    const res = await escalateOverdue(db, new Date('2026-11-30T04:00:00Z'));
    expect(res.escalated).toBe(2);
    const data = (createMany.mock.calls[0]![0] as { data: { kind: string; itemId: string; escalatedTo: string }[]; skipDuplicates: boolean });
    expect(data.skipDuplicates).toBe(true);
    expect(data.data.map((d) => `${d.kind}>${d.escalatedTo}`).sort()).toEqual(['FLAG>DIREKTUR', 'PLAYBOOK>SUPER_ADMIN']);
  });

  it('asks the table to skip what is already marked, so a second run adds nothing', async () => {
    const { db, createMany } = fakeDb();
    createMany.mockResolvedValueOnce({ count: 3 }).mockResolvedValueOnce({ count: 0 });
    expect((await escalateOverdue(db, NOW)).escalated).toBe(3);
    expect((await escalateOverdue(db, NOW)).escalated).toBe(0);
    expect(createMany.mock.calls.every(([a]) => (a as { skipDuplicates: boolean }).skipDuplicates)).toBe(true);
  });
});

describe('recentRevisions (AK-7a)', () => {
  it('lists posts asked to be revised in the last 30 days, newest first, with their screen', async () => {
    const decidedAt = new Date('2026-11-30T00:00:00Z');
    const db = {
      contentItem: { findMany: vi.fn(async () => [{ id: ID(1), title: 'Jam buka', channel: 'INSTAGRAM', scheduledOn: '2026-12-10', version: 2, decidedAt }]) },
      adVariant: { findMany: vi.fn(async () => []) },
    };
    const rows = await recentRevisions(db as never, NOW);
    expect(rows).toEqual([{ kind: 'CONTENT', id: ID(1), title: 'Naskah INSTAGRAM, tayang 2026-12-10: Jam buka', version: 2, decidedAt, href: `/konten/${ID(1)}` }]);
    expect((db.contentItem.findMany.mock.calls as unknown[][])[0]![0]).toMatchObject({ where: { status: 'REVISI', decidedAt: { gte: new Date('2026-11-01T00:00:00Z') } } });
    expect(db.adVariant.findMany).not.toHaveBeenCalled(); // ADS_ENABLED is off
  });
});

describe('the Kepala Tim proposals (AK-9b)', () => {
  const ago = new Date('2026-11-30T23:00:00Z');
  const cap = { id: ID(5), agentId: 'kepala-tim', month: '2026-12', capMicroIdr: 1_800_000_000_000n, previousCapMicroIdr: 1_500_000_000_000n, spentMicroIdr: 1_420_000_000_000n, weekMicroIdr: 400_000_000_000n, projectedMicroIdr: 1_750_000_000_000n, proposedAt: ago };
  const activate = { id: ID(6), agentId: 'konten', version: 3, createdAt: ago, activateOnApproval: true, proposedRule: 'wording' };

  it('lists a cap proposal with its words, the pace numbers and the team-cap check, for a manager only', async () => {
    const { db } = fakeDb({ caps: [cap], teamCapMicro: 7_400_000_000_000n });
    const items = await loadInbox(db, me('DIREKTUR', true), NOW);
    const p = items.find((i) => i.kind === 'PLAFON_AGEN')!;
    expect(p.title).toBe('Naikkan plafon agen Kepala Tim dari Rp1,5 jt ke Rp1,8 jt untuk sisa Desember?');
    expect(p.href).toBe('/tim-ai/kepala-tim');
    expect(p.checks.map((c) => c.text)).toEqual(expect.arrayContaining(['Plafon baru tidak melebihi plafon tim']));
    expect(p.checks.find((c) => c.automatic)?.result).toBe('pass');
    expect(p.checks.find((c) => c.result === 'manual' && c.text.includes('bukan keputusan'))?.text).toContain('akhir bulan diperkirakan Rp1,8 jt');
    // Due a day after the Kepala Tim made it: at 1 Dec 00:00Z it was proposed 1 h ago, so not yet overdue.
    expect(p.overdue).toBe(false);
    expect((await loadInbox(fakeDb({ caps: [cap] }).db, me('FINANCE', false), NOW)).some((i) => i.kind === 'PLAFON_AGEN')).toBe(false);
  });

  it('fails the team-cap check when the proposed cap passes the team cap', async () => {
    const { db } = fakeDb({ caps: [cap], teamCapMicro: 1_600_000_000_000n });
    const p = (await loadInbox(db, me('DIREKTUR', true), NOW)).find((i) => i.kind === 'PLAFON_AGEN')!;
    expect(p.checks.find((c) => c.automatic)?.result).toBe('fail');
  });

  it('words the playbook that switches an agent on, and says why when a boss locked it', async () => {
    const free = (await loadInbox(fakeDb({ drafts: [activate] }).db, me('DIREKTUR', true), NOW)).find((i) => i.id === ID(6))!;
    expect(free.title).toBe('Nyalakan lagi agen Konten dengan aturan baru: Kata terlarang?');
    expect(free.checks.find((c) => c.automatic)).toMatchObject({ result: 'pass', text: 'Tidak ada kunci atasan: agen menyala lagi setelah playbook disetujui' });
    const locked = (await loadInbox(fakeDb({ drafts: [activate], locks: [{ agentId: 'konten', lockedByRole: 'MARKETING' }] }).db, me('DIREKTUR', true), NOW)).find((i) => i.id === ID(6))!;
    expect(locked.checks.find((c) => c.automatic)).toMatchObject({ result: 'fail' });
    expect(locked.checks.find((c) => c.automatic)?.text).toContain('agen tetap mati');
  });

  it('does not count the lock of whoever else stopped the agent: only its boss keeps it off', async () => {
    // Konten's boss is Pemasaran. A stop by Direksi or head office (or "Hentikan semua agen") leaves their own lock, which the approver may lift.
    for (const lockedByRole of ['DIREKTUR', 'HEAD_OFFICE', 'SUPER_ADMIN']) {
      const item = (await loadInbox(fakeDb({ drafts: [activate], locks: [{ agentId: 'konten', lockedByRole }] }).db, me('DIREKTUR', true), NOW)).find((i) => i.id === ID(6))!;
      expect(item.checks.find((c) => c.automatic)).toMatchObject({ result: 'pass', text: 'Tidak ada kunci atasan: agen menyala lagi setelah playbook disetujui' });
    }
  });

  it('keeps a plain playbook draft as it was', async () => {
    const items = await loadInbox(fakeDb().db, me('DIREKTUR', true), NOW);
    expect(items.find((i) => i.kind === 'PLAYBOOK')?.title).toBe('Playbook Kepala Tim, versi 2');
  });
});
