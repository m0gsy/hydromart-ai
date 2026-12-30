// AI-12b: everything waiting for the signed-in person's decision, read from the tables that already
// hold it (no generic approval table), and the hourly escalation of what is overdue. The decision
// itself stays on the existing Tim AI screens (control.ts): the inbox only links to them.
import type { RuleCheck } from '@/components/approval';
import type { PrismaClient } from '@/generated/prisma/client';
import { RULE } from '@/lib/agents/labels';
import { RULE_WORDS } from '@/lib/agents/reject-rules';
import { RULE_TEXT } from '@/lib/content/labels';
import { roleName } from '@/lib/role-name';
import { bossLocked, fromMicro, NOT_A_DECISION, type TeamAccess } from '@/lib/agents/rules';
import { adChecks, adsOn, destinationUsable } from '@/lib/ads/rules';
import { claimTextClean } from '@/lib/claims/rules';
import { contentChecks, withVideo } from '@/lib/content/rules';
import { invoicesEnabled, quotesEnabled } from '@/lib/docs/config';
import { gbpConfig } from '@/lib/gbp/config';
import { mayViewFlags } from '@/lib/agents/finance/view';
import { templateChecks } from '@/lib/docs/rules';
import { siteChecks } from '@/lib/site/rules';
import { parseBlocks } from '@/site/blocks';
import { isDepotOnHold, type HoldVerdict } from '@/lib/depot/hold';
import { monthLabel, rupiahKira, wibDate } from '@/lib/read/format';
import { stpwText, videoRuleChecks, videoRuleInput } from '@/lib/video/rules';

import { checksFor, dueAt, ESCALATE_TO, isOverdue, KINDS, mayDecide, type ApprovalKind } from './rules';

export type OpenItem = {
  kind: ApprovalKind;
  id: string;
  title: string;
  createdAt: Date;
  dueAt: Date;
  /** The existing screen where it is decided today. */
  href: string;
  depotId: string | null;
  /** AK-9b: the legal entity of a per-entity item (REKENING), so a stored list can be narrowed to a reader's entities later. */
  entityId?: string;
  /** A Google Business post: its screen is a 404 while GBP is off. */
  google?: boolean;
  /** Automatic checks computed from the item itself (a claim's wording, a post's citations), AI-30. */
  auto?: RuleCheck[];
  /** `auto` is the whole list (a video's 8 rules, with its own manual one): no generic manual check is added. */
  complete?: boolean;
};
export type InboxItem = OpenItem & { overdue: boolean; escalatedTo: string | null; checks: RuleCheck[] };

/** What is open now, for the given kinds. A playbook draft is open until approved or until a newer version of its agent exists. */
/** `entityIds` limits the per-entity kinds (REKENING) to the caller's legal entities; omitted (the escalation sweep) means all. */
export async function openItems(db: PrismaClient, kinds: readonly ApprovalKind[], entityIds?: readonly string[]): Promise<OpenItem[]> {
  const out: OpenItem[] = [];
  const team = await db.agent.findMany({ select: { id: true, name: true, bossRole: true } });
  const agents = new Map(team.map((a) => [a.id, a.name]));
  const bosses = new Map(team.map((a) => [a.id, a.bossRole]));
  const name = (id: string) => agents.get(id) ?? id;
  if (kinds.includes('PLAYBOOK')) {
    const drafts = await db.playbookVersion.findMany({ where: { approvedAt: null } });
    const newest = await db.playbookVersion.groupBy({ by: ['agentId'], where: { agentId: { in: drafts.map((d) => d.agentId) } }, _max: { version: true } });
    const top = new Map(newest.map((n) => [n.agentId, n._max.version]));
    const locks = drafts.some((d) => d.activateOnApproval) ? new Map((await db.agentLock.findMany()).map((l) => [l.agentId, l.lockedByRole])) : new Map<string, string>();
    for (const d of drafts) {
      if (top.get(d.agentId) !== d.version) continue; // superseded by a newer version
      // AK-9b: the Kepala Tim's draft for a paused agent: approving it also switches the agent on, unless its own boss locked it
      // (control.ts approvePlaybook). The lock of anyone else who stopped it goes with the approval, so it is not a check that fails.
      const lock = locks.get(d.agentId);
      const lockedBy = lock !== undefined && bossLocked({ lockedByRole: lock }, { bossRole: bosses.get(d.agentId) ?? '' }) ? lock : undefined;
      out.push({
        kind: 'PLAYBOOK',
        id: d.id,
        title: d.activateOnApproval ? `Nyalakan lagi agen ${name(d.agentId)} dengan ${RULE_WORDS[d.proposedRule ?? '']?.limit ?? `aturan baru: ${RULE_TEXT[d.proposedRule ?? ''] ?? 'aturan playbook'}`}?` : `Playbook ${name(d.agentId)}, versi ${d.version}`,
        createdAt: d.createdAt,
        dueAt: dueAt('PLAYBOOK', d.createdAt),
        href: `/tim-ai/${d.agentId}`,
        depotId: null,
        ...(d.activateOnApproval
          ? {
              auto: [
                { result: 'manual' as const, text: `Usulan agen Kepala Tim, ${NOT_A_DECISION}. Isi versi ${d.version} sudah dibaca.` },
                {
                  result: lockedBy ? ('fail' as const) : ('pass' as const),
                  text: lockedBy ? `Agen dikunci ${roleName(lockedBy)}: playbook tetap berlaku bila disetujui, tetapi agen tetap mati sampai atasan itu atau Direksi menyalakannya` : 'Tidak ada kunci atasan: agen menyala lagi setelah playbook disetujui',
                  automatic: true,
                },
              ],
            }
          : {}),
      });
    }
  }
  if (kinds.includes('TARGET')) {
    for (const t of await db.weeklyTarget.findMany({ where: { approvedAt: null, rejectedAt: null } })) {
      const due = dueAt('TARGET', t.weekStart);
      // A malformed weekStart gives an Invalid Date: never overdue (so never escalated); sorted last below.
      if (Number.isNaN(due.getTime())) console.warn(`approval inbox: target ${t.id} has an invalid weekStart`);
      out.push({ kind: 'TARGET', id: t.id, title: `Target mingguan ${name(t.agentId)}, pekan ${t.weekStart}`, createdAt: t.proposedAt, dueAt: due, href: `/tim-ai/${t.agentId}`, depotId: null });
    }
  }
  if (kinds.includes('FLAG')) {
    for (const f of await db.financeFlag.findMany({ where: { status: 'OPEN' } })) {
      out.push({ kind: 'FLAG', id: f.id, title: `Tanda Keuangan: ${RULE[f.rule] ?? f.rule} (${f.period})`, createdAt: f.createdAt, dueAt: dueAt('FLAG', f.createdAt), href: '/tim-ai/keuangan', depotId: f.depotId });
    }
  }
  if (kinds.includes('CLAIM')) {
    // Only a claim its writer submitted ("Ajukan") is open for approval.
    for (const c of await db.claim.findMany({ where: { status: 'DRAFT', submittedAt: { not: null } } })) {
      const clean = claimTextClean(c.text);
      out.push({
        kind: 'CLAIM',
        id: c.id,
        title: `Klaim: ${c.text.length > 80 ? `${c.text.slice(0, 80)}...` : c.text}`,
        createdAt: c.submittedAt!,
        dueAt: dueAt('CLAIM', c.submittedAt!),
        href: `/klaim/${c.id}`,
        depotId: null,
        auto: [{ result: clean ? 'pass' : 'fail', text: 'Teks klaim tidak memuat kata terlarang', automatic: true }],
      });
    }
  }
  if (kinds.includes('CONTENT')) {
    for (const p of await db.contentItem.findMany({ where: { status: 'PENDING' }, include: { claims: { include: { claim: true } }, videoAsset: true } })) {
      const cited = p.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));
      const r = contentChecks(withVideo(p, p.videoAsset), cited);
      // AI-AK7b: a video with frames is checked by its 8 rules; a post, or a video made before frames, by the four it always had.
      const hasFrames = Boolean(p.videoAsset?.frames);
      const video = hasFrames ? videoRuleInput(p, cited, await stpwText(db, p.scheduledOn)) : null;
      const at = p.submittedAt ?? p.createdAt;
      out.push({
        kind: 'CONTENT',
        id: p.id,
        title: `Naskah ${p.channel}, tayang ${p.scheduledOn}: ${p.title}`,
        createdAt: at,
        dueAt: dueAt('CONTENT', at, p.scheduledOn),
        href: `/konten/${p.id}`,
        depotId: null,
        google: p.channel === 'GOOGLE_BUSINESS',
        complete: hasFrames,
        auto: video ? videoRuleChecks(video) : hasFrames ? [{ result: 'fail', text: 'Frame video tidak terbaca', automatic: true }] : [
          { result: r.claims ? 'pass' : 'fail', text: 'Semua klaim yang dikutip disetujui dan berlaku pada tanggal tayang', automatic: true, code: 'claims' },
          { result: r.wording ? 'pass' : 'fail', text: 'Tidak ada kata terlarang', automatic: true, code: 'wording' },
          { result: r.numbers ? 'pass' : 'fail', text: 'Semua angka berasal dari klaim yang dikutip', automatic: true, code: 'numbers' },
          ...(r.fits === undefined ? [] : [{ result: r.fits ? ('pass' as const) : ('fail' as const), text: 'Narasi muat dalam durasi video', automatic: true, code: 'fits' }]),
        ],
      });
    }
  }
  if (kinds.includes('SITUS')) {
    const day = wibDate(new Date());
    for (const p of await db.sitePageVersion.findMany({ where: { status: 'PENDING' }, include: { page: true, claims: { include: { claim: true } } } })) {
      const cited = p.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }));
      const parsed = parseBlocks(p.blocks);
      const r = siteChecks({ ...p, blocks: parsed.ok ? parsed.blocks : [] }, cited, day);
      const at = p.submittedAt ?? p.createdAt;
      out.push({
        kind: 'SITUS',
        id: p.id,
        title: `Halaman situs ${p.page.slug}, versi ${p.number}: ${p.title}`,
        createdAt: at,
        dueAt: dueAt('SITUS', at),
        href: `/kelola-situs/${p.page.slug}`,
        depotId: null,
        auto: [
          { result: parsed.ok && r.claims ? 'pass' : 'fail', text: 'Semua klaim dan angka resmi yang dikutip disetujui dan berlaku hari ini', automatic: true },
          { result: r.wording ? 'pass' : 'fail', text: 'Tidak ada kata terlarang', automatic: true },
          { result: r.numbers ? 'pass' : 'fail', text: 'Semua angka berasal dari klaim yang dikutip', automatic: true },
          { result: 'manual', text: 'Klaim wajib tinjauan hukum sudah lolos (bila belum, versi ini baru bisa ditayangkan setelah lolos)' },
        ],
      });
    }
  }
  if (kinds.includes('TEMPLAT')) {
    const day = wibDate(new Date());
    for (const p of await db.quoteTemplate.findMany({ where: { status: 'PENDING' }, include: { claims: { include: { claim: true } } } })) {
      const cited = p.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }));
      const parsed = parseBlocks(p.blocks);
      const r = templateChecks({ title: p.title, blocks: parsed.ok ? parsed.blocks : [] }, cited, day);
      const at = p.submittedAt ?? p.createdAt;
      out.push({
        kind: 'TEMPLAT',
        id: p.id,
        title: `Templat ${p.kind === 'QUOTE' ? 'penawaran' : 'proposal'} ${p.number}: ${p.title}`,
        createdAt: at,
        dueAt: dueAt('TEMPLAT', at),
        href: `/dokumen/templat/${p.id}`,
        depotId: null,
        auto: [
          { result: parsed.ok && r.claims ? 'pass' : 'fail', text: 'Semua klaim dan angka resmi yang dikutip disetujui dan berlaku hari ini', automatic: true },
          { result: r.wording ? 'pass' : 'fail', text: 'Tidak ada kata terlarang', automatic: true },
          { result: r.numbers ? 'pass' : 'fail', text: 'Semua angka berasal dari klaim yang dikutip', automatic: true },
          { result: 'manual', text: 'Klaim wajib tinjauan hukum sudah lolos (bila belum, templat tidak bisa disetujui)' },
        ],
      });
    }
  }
  if (kinds.includes('REKENING')) {
    // AI-25a: official bank accounts waiting for a second person. The rows are per legal entity; the owner-run function
    // reads them for every entity and hands back the bank and the dates only (the number is read on the decision page).
    const rows = await db.$queryRaw<{ id: string; legal_entity_id: string; bank_name: string; submitted_at: Date | null; created_at: Date }[]>`SELECT * FROM official_accounts_pending()`;
    for (const r of rows) {
      if (entityIds && !entityIds.includes(r.legal_entity_id)) continue;
      const at = r.submitted_at ?? r.created_at;
      out.push({
        kind: 'REKENING',
        id: r.id,
        title: `Rekening resmi ${r.bank_name}`,
        createdAt: at,
        dueAt: dueAt('REKENING', at),
        href: `/dokumen/rekening/${r.id}`,
        depotId: null,
        entityId: r.legal_entity_id,
      });
    }
  }
  if (kinds.includes('PLAFON_AGEN')) {
    // AK-9b: the Kepala Tim's proposal to raise one agent's cap to the end of its month (decided on the agent's page).
    const team = await db.spendCap.findUnique({ where: { scope: 'agent-team' } });
    for (const p of await db.capProposal.findMany({ where: { decidedAt: null } })) {
      const within = !team || p.capMicroIdr <= team.monthlyCapMicroIdr;
      out.push({
        kind: 'PLAFON_AGEN',
        id: p.id,
        title: `Naikkan plafon agen ${name(p.agentId)} dari ${rupiahKira(fromMicro(p.previousCapMicroIdr))} ke ${rupiahKira(fromMicro(p.capMicroIdr))} untuk sisa ${monthLabel(`${p.month}-01`).split(' ')[0]}?`,
        createdAt: p.proposedAt,
        dueAt: dueAt('PLAFON_AGEN', p.proposedAt),
        href: `/tim-ai/${p.agentId}`,
        depotId: null,
        auto: [
          { result: 'manual', text: `Usulan agen Kepala Tim, ${NOT_A_DECISION}. Biaya bulan ini ${rupiahKira(fromMicro(p.spentMicroIdr))}, 7 hari terakhir ${rupiahKira(fromMicro(p.weekMicroIdr))}, akhir bulan diperkirakan ${rupiahKira(fromMicro(p.projectedMicroIdr))}` },
          { result: within ? 'pass' : 'fail', text: 'Plafon baru tidak melebihi plafon tim', automatic: true },
        ],
      });
    }
  }
  if (kinds.includes('IKLAN') && adsOn()) {
    for (const p of await db.adVariant.findMany({ where: { status: 'PENDING' }, include: { claims: { include: { claim: true } } } })) {
      const cited = p.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));
      const r = adChecks(p, cited, destinationUsable(p.destination, p.metaFormId));
      const at = p.submittedAt ?? p.createdAt;
      out.push({
        kind: 'IKLAN',
        id: p.id,
        title: `Iklan ${p.code}, mulai ${p.planStart}: ${p.headline}`,
        createdAt: at,
        dueAt: dueAt('IKLAN', at, p.planStart),
        href: `/iklan/${p.campaignId}/varian/${p.id}`,
        depotId: null,
        auto: [
          { result: r.claims ? 'pass' : 'fail', text: 'Semua klaim yang dikutip disetujui dan berlaku dari hari mulai sampai hari akhir iklan', automatic: true, code: 'claims' },
          { result: r.wording ? 'pass' : 'fail', text: 'Tidak ada kata terlarang atau janji dan desakan yang tidak bersumber', automatic: true, code: 'wording' },
          { result: r.numbers ? 'pass' : 'fail', text: 'Semua angka berasal dari klaim yang dikutip', automatic: true, code: 'numbers' },
          { result: r.limits ? 'pass' : 'fail', text: 'Judul paling banyak 40, teks utama 500, deskripsi 30 karakter', automatic: true, code: 'limits' },
          { result: r.brief ? 'pass' : 'fail', text: 'Brief visual berakhir dengan aturan foto asli tanpa orang buatan AI', automatic: true, code: 'brief' },
          { result: r.destination ? 'pass' : 'fail', text: 'Tujuan iklan (formulir, WhatsApp 3, atau formulir Meta) bisa dipakai sekarang', automatic: true, code: 'destination' },
          { result: 'manual', text: 'Pendapat hukum (atau risiko diterima pemilik) dan akun bisnis Meta dicek terpisah di Gerbang iklan; iklan baru bisa ditandai tayang setelah keduanya terbuka' },
        ],
      });
    }
  }
  const when = (i: OpenItem) => (Number.isNaN(i.dueAt.getTime()) ? Infinity : i.dueAt.getTime());
  return out.sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? -1 : 1)); // Infinity - Infinity would be NaN
}

/** HYDROMART's Q-02 as the page read it: `holds` = the depots on hold (null when not read or only remembered), `remembered` = the answer is an old one. */
export type HoldRead = { holds: ReadonlyMap<string, unknown> | null; remembered: boolean };

/** Q-02 first: a fresh answer says HELD / NOT_HELD, a remembered one UNKNOWN (a check must not pass on an old answer), an unread one falls back to this app's own record. */
export async function holdVerdict(db: Pick<PrismaClient, 'depotHoldState'>, depotId: string, q02?: HoldRead): Promise<HoldVerdict> {
  if (q02?.holds) {
    const id = depotId.toLowerCase();
    return [...q02.holds.keys()].some((k) => k.toLowerCase() === id) ? 'HELD' : 'NOT_HELD';
  }
  return q02?.remembered ? 'UNKNOWN' : isDepotOnHold(db, depotId);
}

/** Each item with its overdue mark, escalation mark and checks. `q02` is read once by the caller for the whole build. */
async function marked(db: PrismaClient, items: OpenItem[], now: Date, q02?: HoldRead): Promise<InboxItem[]> {
  const marks = await db.approvalEscalation.findMany({ where: { itemId: { in: items.map((i) => i.id) } } });
  const escalated = new Map(marks.map((m) => [`${m.kind}:${m.itemId}`, m.escalatedTo]));
  return Promise.all(
    items.map(async (i) => ({
      ...i,
      overdue: isOverdue(i.dueAt, now),
      escalatedTo: escalated.get(`${i.kind}:${i.id}`) ?? null,
      checks: i.complete && i.auto ? i.auto : checksFor(i.kind, i.depotId ? await holdVerdict(db, i.depotId, q02) : null, i.auto),
    })),
  );
}

export const decidable = async (db: PrismaClient, access: TeamAccess) => {
  const keuangan = await db.agent.findUnique({ where: { id: 'keuangan' }, select: { bossRole: true } });
  return KINDS.filter((k) => mayDecide(k, access, keuangan?.bossRole ?? null));
};

/** The inbox of one person: only the kinds they may decide, each with its checks and escalation mark. */
export async function loadInbox(db: PrismaClient, access: TeamAccess, now: Date = new Date(), entityIds: readonly string[] = [], q02?: HoldRead): Promise<InboxItem[]> {
  return marked(db, await openItems(db, await decidable(db, access), entityIds), now, q02);
}

/**
 * AK-4b: every open item this person may see, `mine` = they may decide it ("Menunggu Anda"); the rest is "Semua".
 * An item a reader could not open on its own screen is not listed: flags need mayViewFlags (tim-ai/[id]), rekening and
 * templat their feature switch (rekening also the CRM entity, via `entityIds`), a Google post the GBP switch, an ad ADS_ENABLED
 * (openItems). Claims, posts, site pages, playbooks and targets are open to every team reader.
 */
export async function loadSeen(db: PrismaClient, access: TeamAccess, now: Date = new Date(), entityIds: readonly string[] = [], q02?: HoldRead): Promise<(InboxItem & { mine: boolean })[]> {
  const mine = new Set(await decidable(db, access));
  const seen = (i: OpenItem) =>
    mine.has(i.kind) ||
    (i.kind === 'FLAG' ? mayViewFlags(access.role) : i.kind === 'REKENING' ? invoicesEnabled() : i.kind === 'TEMPLAT' ? quotesEnabled() : !i.google || gbpConfig().enabled);
  const open = (await openItems(db, KINDS, entityIds)).filter(seen);
  return (await marked(db, open, now, q02)).map((i) => ({ ...i, mine: mine.has(i.kind) }));
}

export type RevisedItem = { kind: 'CONTENT' | 'IKLAN'; id: string; title: string; version: number; decidedAt: Date; href: string };

/**
 * AK-7a: posts and ads asked to be revised in the last `days` days. They wait for no decision, so they are never
 * "Menunggu Anda"; the "Semua" list shows them with the "Revisi diminta" chip. An ad needs ADS_ENABLED, a Google post the GBP switch.
 */
export async function recentRevisions(db: PrismaClient, now: Date = new Date(), days = 30): Promise<RevisedItem[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const where = { status: 'REVISI' as const, decidedAt: { gte: since } };
  const [posts, ads] = await Promise.all([
    db.contentItem.findMany({ where, orderBy: { decidedAt: 'desc' }, take: 50, select: { id: true, title: true, channel: true, scheduledOn: true, version: true, decidedAt: true } }),
    adsOn() ? db.adVariant.findMany({ where, orderBy: { decidedAt: 'desc' }, take: 50, select: { id: true, code: true, headline: true, planStart: true, campaignId: true, version: true, decidedAt: true } }) : [],
  ]);
  const out: RevisedItem[] = [
    ...posts
      .filter((p) => p.channel !== 'GOOGLE_BUSINESS' || gbpConfig().enabled)
      .map((p) => ({ kind: 'CONTENT' as const, id: p.id, title: `Naskah ${p.channel}, tayang ${p.scheduledOn}: ${p.title}`, version: p.version, decidedAt: p.decidedAt!, href: `/konten/${p.id}` })),
    ...ads.map((a) => ({ kind: 'IKLAN' as const, id: a.id, title: `Iklan ${a.code}, mulai ${a.planStart}: ${a.headline}`, version: a.version, decidedAt: a.decidedAt!, href: `/iklan/${a.campaignId}/varian/${a.id}` })),
  ];
  return out.sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime());
}

/**
 * Marks every overdue item not yet escalated (once: kind + item id is unique) with the role it goes
 * to. The notice is in-app ("dieskalasi ke ..." on /inbox): hydromart's ai-agent-notice route only
 * carries agent events, not this. Returns how many were newly marked.
 */
export async function escalateOverdue(db: PrismaClient, now: Date = new Date()): Promise<{ escalated: number }> {
  const overdue = (await openItems(db, KINDS)).filter((i) => isOverdue(i.dueAt, now));
  if (overdue.length === 0) return { escalated: 0 };
  const { count } = await db.approvalEscalation.createMany({
    data: overdue.map((i) => ({ kind: i.kind, itemId: i.id, escalatedAt: now, escalatedTo: ESCALATE_TO[i.kind] })),
    skipDuplicates: true,
  });
  return { escalated: count };
}
