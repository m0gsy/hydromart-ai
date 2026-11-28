// AI-24b: what the public link does to a quote: open (with the claim re-check and the counters), accept (the receipt), and the
// two housekeeping jobs (expiry, retention). The link names only the quote, so the entity comes from quote_entity() (the
// migration) and every read and write after that runs inside withLegalEntities for that one entity. No LLM here.
import type { PrismaClient, Quote } from '@/generated/prisma/client';
import { liveClaims } from '@/lib/claims/read';
import { history } from '@/lib/crm/service';
import { reportEntities } from '@/lib/crm/weekly';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { wibDate } from '@/lib/read/format';

import { docsConfig } from './config';
import { parseToken, sigMatches } from './link';

/** An accepted quote stays readable this long after the acceptance (spec 2.7). */
export const ACCEPTED_READABLE_DAYS = 180;
/** Wrong last-4 tries before the link locks (spec 2.6). */
export const MAX_WRONG = 5;
const SHORT = 8;
const DAY_MS = 86_400_000;

type Env = Record<string, string | undefined>;

// quote_entity runs before the HMAC check because link_version (what the signature binds) lives in the row. Ids are random UUIDs and
// every failure, here and below, is the same null, so the 404 does not tell a missing quote from a bad signature.
/** Runs `work` on the quote the token names, or returns null: not configured, malformed, unknown, revoked or locked are all the same. */
async function withQuote<T>(db: PrismaClient, token: unknown, env: Env, work: (tx: Parameters<Parameters<typeof withLegalEntities>[2]>[0], q: Quote) => Promise<T>): Promise<T | null> {
  if (!docsConfig(env).links) return null;
  const t = parseToken(token);
  if (!t) return null;
  const rows = await db.$queryRaw<{ e: string | null }[]>`SELECT quote_entity(${t.id}::uuid)::text AS e`;
  const entity = rows[0]?.e;
  if (!entity) return null;
  return withLegalEntities(db, [entity], async (tx) => {
    await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${t.id}::uuid FOR UPDATE`;
    const q = await tx.quote.findUnique({ where: { id: t.id } });
    if (!q || q.lockedAt !== null || !sigMatches(q.id, q.linkVersion, t.sig, env)) return null;
    return work(tx, q);
  });
}

/** Whether the document may still be shown: sent and inside its validity, or accepted and inside the reading period. */
function readable(q: Quote, at: Date): boolean {
  if (q.status === 'SENT') return q.validUntil >= wibDate(at);
  if (q.status === 'ACCEPTED') return q.acceptedAt !== null && at.getTime() - q.acceptedAt.getTime() <= ACCEPTED_READABLE_DAYS * DAY_MS;
  return false;
}

export type OpenResult = { kind: 'GONE' } | { kind: 'WITHDRAWN'; justNow: boolean } | { kind: 'OK'; quote: Quote };

// `count` is false for the redirect back from the receipt form (?s=...), so a submit is not counted as another open.
/** The human page: re-checks every cited claim on every open; `count` is false for a redirect back from the form. */
export async function openQuote(db: PrismaClient, token: unknown, at: Date, count = true, env: Env = process.env): Promise<OpenResult> {
  const r = await withQuote<OpenResult>(db, token, env, async (tx, q) => {
    if (q.status === 'WITHDRAWN') return { kind: 'WITHDRAWN', justNow: false };
    if (!readable(q, at)) return { kind: 'GONE' };
    const live = await liveClaims(tx, { day: wibDate(at), legal: 'CLEARED', ids: q.claimIds });
    if (live.length < new Set(q.claimIds).size) {
      await tx.quote.update({ where: { id: q.id }, data: { status: 'WITHDRAWN', withdrawnAt: at, withdrawReason: 'CLAIM_WITHDRAWN' } });
      await history(tx, { id: q.prospectId, legalEntityId: q.legalEntityId }, 'QUOTE', null, { from: q.status, to: 'WITHDRAWN', note: `${q.id.slice(0, SHORT)} CLAIM_WITHDRAWN` }, at);
      return { kind: 'WITHDRAWN', justNow: true };
    }
    if (!count) return { kind: 'OK', quote: q };
    const row = await tx.quote.update({ where: { id: q.id }, data: { openCount: { increment: 1 }, lastOpenedAt: at, firstOpenedAt: q.firstOpenedAt ?? at } });
    return { kind: 'OK', quote: row };
  });
  return r ?? { kind: 'GONE' };
}

export type AcceptResult = 'GONE' | 'INVALID' | 'WRONG' | 'LOCKED' | 'OK';
const NAME = /^[^\u0000-\u001f<>]{2,120}$/;

// Accepting twice is the same as once: an ACCEPTED quote answers OK and changes nothing (the DB also freezes the receipt).
/** The receipt: the typed name and the last four digits of a number on file. Accepting twice is the same as once. */
export async function acceptQuote(db: PrismaClient, token: unknown, nameRaw: unknown, last4: unknown, at: Date, env: Env = process.env): Promise<AcceptResult> {
  const r = await withQuote<AcceptResult>(db, token, env, async (tx, q) => {
    if (q.status === 'ACCEPTED') return readable(q, at) ? 'OK' : 'GONE';
    if (!readable(q, at)) return 'GONE';
    const name = typeof nameRaw === 'string' ? nameRaw.replace(/\s+/g, ' ').trim() : '';
    if (!NAME.test(name) || typeof last4 !== 'string' || !/^[0-9]{4}$/.test(last4)) return 'INVALID';
    const phones = await tx.prospectPhone.findMany({ where: { prospectId: q.prospectId, withdrawnAt: null }, select: { e164: true } });
    if (!phones.some((p) => p.e164.replace(/\D/g, '').endsWith(last4))) {
      const tries = q.wrongTries + 1;
      const lock = tries >= MAX_WRONG;
      await tx.quote.update({ where: { id: q.id }, data: { wrongTries: tries, ...(lock ? { lockedAt: at } : {}) } });
      return lock ? 'LOCKED' : 'WRONG';
    }
    await tx.quote.update({ where: { id: q.id }, data: { status: 'ACCEPTED', acceptedAt: at, acceptedName: name } });
    await history(tx, { id: q.prospectId, legalEntityId: q.legalEntityId }, 'QUOTE', null, { from: 'SENT', to: 'ACCEPTED', note: `${q.id.slice(0, SHORT)} ${q.snapshotSha256.slice(0, 12)}` }, at);
    return 'OK';
  });
  return r ?? 'GONE';
}

/** SENT -> EXPIRED once the validity day is past, in every entity. Returns how many. */
export async function expireQuotes(db: PrismaClient, at: Date): Promise<number> {
  const day = wibDate(at);
  let n = 0;
  for (const id of await reportEntities(db)) {
    n += await withLegalEntities(db, [id], async (tx) => (await tx.quote.updateMany({ where: { status: 'SENT', validUntil: { lt: day } }, data: { status: 'EXPIRED' } })).count);
  }
  return n;
}

/** Retention (24 months after valid_until), by the owner-run function of the migration. */
export async function purgeQuotes(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>`SELECT quotes_purge_expired() AS n`;
  return rows[0]?.n ?? 0;
}

