import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { releaseCap, type Category } from './cap';
import type { WaConfig, WaLine } from './config';
import { pullOptOuts, pushOptOuts, type HdDeps, type PushItem } from './hd';
import { PURPOSES, type Purpose } from './keywords';
import { mergePull, newestByPurpose, pullAfter } from './optouts';

/**
 * AI-10: the STOP list between number 2 (this side) and number 1 (hydromart-digital).
 *
 * - `recordStop` / `recordResume`: a customer's STOP or MULAI on number 2, written to the ledger
 *   in ONE transaction (with the cancel of every queued template to that phone for a STOP).
 * - `pushDue`: sends the rows HD has not confirmed. HD's contract takes MARKETING only, so the
 *   UTILITY rows are born confirmed (they never leave this database). Oldest first, 200 a call.
 * - `pullPeer`: reads number 1's rows from `cursor - 1000` (HD's seq is not commit-ordered), skips
 *   what it has by item id, moves the cursor past every seq seen after storing the page.
 *
 * Phone numbers appear in no log line and no alarm.
 */
const PEER = 'HD_OPTOUTS';
const PUSH_BATCH = 200;
const MAX_PAGES = 5;
const PAGE = 500;
const UNPUSHED_ALARM_MS = 60_000;
const alarms = new AlarmThrottle(60 * 60_000);

type Tx = Prisma.TransactionClient;
type Ctx = { db: PrismaClient; cfg: Pick<WaConfig, 'legalEntityId'>; now?: () => Date; alarm?: (text: string) => Promise<unknown> } & HdDeps;

/** The newest ledger answer per purpose for a phone. */
export async function ledgerOf(tx: Tx, phone: string): Promise<Partial<Record<Purpose, boolean>>> {
  const rows = await tx.waOptout.findMany({ where: { phone }, select: { seq: true, purpose: true, granted: true } });
  return newestByPurpose(rows.map((r) => ({ seq: Number(r.seq), purpose: r.purpose, granted: r.granted })));
}

/**
 * Writes one answer per purpose for the phone, once per `ref` (a replayed wamid is a no-op).
 * UTILITY rows are born pushed: HD only takes the marketing list. On the SALES line every row is born
 * pushed: number 3's ledger never leaves this database (SA-2).
 */
async function write(tx: Tx, entity: string, phone: string, purposes: readonly Purpose[], granted: boolean, ref: string, now: Date, line: WaLine = 'CS'): Promise<void> {
  await tx.waOptout.createMany({
    data: purposes.map((purpose) => ({
      legalEntityId: entity,
      phone,
      purpose,
      granted,
      source: 'KEYWORD' as const,
      sourceRef: `${ref}:${purpose}`,
      recordedAt: now,
      pushedAt: purpose === 'UTILITY' || line === 'SALES' ? now : null,
    })),
    skipDuplicates: true,
  });
}

/** STOP: both purposes revoked, every queued template to the phone cancelled and its cap given back, in one transaction. */
export async function recordStop(tx: Tx, entity: string, phone: string, ref: string, now: Date, line: WaLine = 'CS'): Promise<void> {
  await write(tx, entity, phone, PURPOSES, false, ref, now, line);
  const queued = await tx.waMessage.findMany({ where: { direction: 'OUT', kind: 'TEMPLATE', status: 'QUEUED', conversation: { contact: { phone } } }, select: { id: true, monthKey: true, category: true } });
  for (const m of queued) {
    const done = await tx.waMessage.updateMany({ where: { id: m.id, status: 'QUEUED' }, data: { status: 'CANCELLED', errorCode: 'STOPPED' } });
    if (done.count === 1 && m.category) await releaseCap(tx, m.monthKey, m.category as Category, line);
  }
}

/** MULAI: restores the purposes whose newest row is a revoke. Returns false (and writes nothing) when there is none. */
export async function recordResume(tx: Tx, entity: string, phone: string, ref: string, now: Date, revoked: readonly Purpose[], line: WaLine = 'CS'): Promise<boolean> {
  if (revoked.length === 0) return false;
  await write(tx, entity, phone, revoked, true, ref, now, line);
  return true;
}

/** Pushes what HD has not confirmed. Returns how many rows were confirmed; a failure is stored and thrown nowhere. */
export async function pushDue(ctx: Ctx): Promise<number> {
  const now = ctx.now?.() ?? new Date();
  const rows = await withLegalEntities(ctx.db, [ctx.cfg.legalEntityId], (tx) =>
    tx.waOptout.findMany({ where: { pushedAt: null, source: { not: 'HD_SYNC' } }, orderBy: { seq: 'asc' }, take: PUSH_BATCH, select: { id: true, seq: true, phone: true, purpose: true, granted: true, recordedAt: true } }),
  );
  if (rows.length === 0) return 0;
  const items: PushItem[] = rows.filter((r) => r.purpose === 'MARKETING').map((r) => ({ eventId: `wa2:${r.seq}`, phone: r.phone, purpose: 'MARKETING', granted: r.granted, recordedAt: r.recordedAt.toISOString() }));
  const sent = items.length === 0 ? ({ ok: true } as const) : await pushOptOuts(items, ctx);
  if (!sent.ok) {
    console.error(`wa sync: push failed (${sent.error})`);
    const oldest = rows[0]!.recordedAt.getTime();
    if (now.getTime() - oldest > UNPUSHED_ALARM_MS && alarms.admit('wa-push') !== null) {
      await (ctx.alarm ?? sendAlarm)(`WhatsApp nomor 2: a STOP/MULAI has waited over a minute to reach hydromart-digital (${sent.error})`);
    }
    return 0;
  }
  await withLegalEntities(ctx.db, [ctx.cfg.legalEntityId], (tx) => tx.waOptout.updateMany({ where: { id: { in: rows.map((r) => r.id) }, pushedAt: null }, data: { pushedAt: now } }));
  return rows.length;
}

/** Pulls number 1's rows. Returns how many new rows it wrote. Stamps the sync state either way (fail closed for templates: send.ts reads `lastOkAt`). */
export async function pullPeer(ctx: Ctx): Promise<number> {
  const now = ctx.now?.() ?? new Date();
  const entity = ctx.cfg.legalEntityId;
  const state = await ctx.db.waSyncState.findUnique({ where: { peer: PEER } });
  let cursor = Number(state?.afterSeq ?? 0);
  let after = pullAfter(cursor);
  let written = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const got = await pullOptOuts(after, ctx);
    if (!got.ok) {
      await ctx.db.waSyncState.upsert({ where: { peer: PEER }, create: { peer: PEER, afterSeq: cursor, lastErrorAt: now, lastError: got.error }, update: { lastErrorAt: now, lastError: got.error } });
      console.error(`wa sync: peer unavailable (${got.error})`);
      return written;
    }
    // HD's nextAfter is never trusted past the largest seq of the rows we actually received; a cursor that jumps ahead would skip STOPs.
    const maxSeq = got.items.reduce((m, i) => Math.max(m, i.seq), after);
    const nextAfter = Math.min(got.nextAfter, maxSeq);
    if (got.nextAfter > maxSeq && alarms.admit('wa-cursor') !== null) {
      await (ctx.alarm ?? sendAlarm)('WhatsApp nomor 2: hydromart-digital answered a STOP list cursor ahead of the rows it sent; the cursor was held back');
    }
    const known = await withLegalEntities(ctx.db, [entity], (tx) => tx.waOptout.findMany({ where: { source: 'HD_SYNC', sourceRef: { in: got.items.map((i) => i.id) } }, select: { sourceRef: true } }));
    const merged = mergePull(got.items, new Set(known.map((k) => k.sourceRef ?? '')), cursor);
    await withLegalEntities(ctx.db, [entity], async (tx) => {
      const made = await tx.waOptout.createMany({
        data: merged.fresh.map((i) => ({ legalEntityId: entity, phone: i.phone, purpose: i.purpose, granted: i.granted, source: 'HD_SYNC' as const, sourceRef: i.id, recordedAt: new Date(i.recordedAt), pushedAt: now })),
        skipDuplicates: true,
      });
      written += made.count;
    });
    // The cursor moves only after the page is stored; a page never moves it backwards.
    cursor = Math.max(cursor, merged.cursor, nextAfter);
    await ctx.db.waSyncState.upsert({ where: { peer: PEER }, create: { peer: PEER, afterSeq: cursor, lastOkAt: now }, update: { afterSeq: cursor, lastOkAt: now, lastError: null } });
    if (got.items.length < PAGE || nextAfter <= after) break;
    after = nextAfter;
  }
  return written;
}
