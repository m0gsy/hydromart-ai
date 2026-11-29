// AI-25d: WhatsApp reminders for the open HD-23 bill of an ACTIVE partner (D-3, D+1, D+7 of its due day), inside the daily doc-reminders
// run. The bill is the partner's invoice and lives in hydromart-digital: amount, month and due day come from there only (never typed);
// the AI web reads the open ones with its machine token, matches `depotCodes` to a prospect by `onboardedDepotCode` and reminds the
// consented primary phone through the same gate and template as the invoice reminders (reminders.ts `sendKind`). A bill paid in HD
// leaves the open list and is not reminded again (the list is read afresh every run). Counts only, no names, no numbers, never an LLM.
import type { PrismaClient } from '@/generated/prisma/client';
import { machineToken, withTokenRetry } from '@/lib/agents/machine';
import { apiUrlFor } from '@/lib/crm/access';
import { lockProspect } from '@/lib/crm/service';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { isUuid, longDate, wibDate } from '@/lib/read/format';
import { lockLine } from '@/lib/wa/sales/gate';
import { deliver, type WaDeps } from '@/lib/wa/send';

import { docsConfig } from './config';
import { idr } from './invoice-rules';
import { flagsOf, isSunday, planBillKinds, type Planned, type Reason, type ReminderFlag } from './reminder-rules';
import { sendKind, zero, type Counts, type Status, type Tx } from './reminders';

const PATH = '/payout/api/v1/external/partner-bills/open';
const TIMEOUT_MS = 10_000;
type Env = Record<string, string | undefined>;

export type OpenBill = { id: string; month: string; monthLabel: string; legalEntityName: string; totalIdr: number; dueOn: string; depotCodes: string[] };
export type OpenBills = { kind: 'ok'; bills: OpenBill[]; invalid: number } | { kind: 'not_granted' } | { kind: 'unavailable' };

const CLEAN = /^[^\x00-\x1f\x7f]+$/;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max && CLEAN.test(v);
const realDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

function billOf(v: unknown): OpenBill | null {
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const codes = o.depotCodes;
  if (typeof o.id !== 'string' || !isUuid(o.id) || typeof o.dueOn !== 'string' || !realDay(o.dueOn)) return null;
  if (!text(o.month, 7) || !/^\d{4}-\d{2}$/.test(o.month) || !text(o.monthLabel, 40) || !text(o.legalEntityName, 200)) return null;
  if (typeof o.totalIdr !== 'number' || !Number.isSafeInteger(o.totalIdr) || o.totalIdr < 0 || o.totalIdr > 1e12) return null;
  if (!Array.isArray(codes) || codes.length > 50 || !codes.every((c) => text(c, 40))) return null;
  return { id: o.id, month: o.month, monthLabel: o.monthLabel, legalEntityName: o.legalEntityName, totalIdr: o.totalIdr, dueOn: o.dueOn, depotCodes: codes as string[] };
}

/** The open partner bills as HD answers them: one attempt, no retry (only a 401 gets a fresh token); 403 = the scope `partnerBillRemind` is not granted yet. Never throws. */
export async function fetchOpenBills(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<OpenBills> {
  const token = env.HYDROMART_API_URL ? await machineToken(env, fetchImpl) : null;
  if (!env.HYDROMART_API_URL || !token) return { kind: 'unavailable' };
  try {
    const res = await withTokenRetry(env, fetchImpl)(apiUrlFor(env.HYDROMART_API_URL, PATH), { headers: { accept: 'application/json', authorization: `Bearer ${token}` }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { kind: res.status === 403 ? 'not_granted' : 'unavailable' };
    }
    const body: unknown = await res.json().catch(() => null);
    if (!Array.isArray(body)) return { kind: 'unavailable' };
    const bills = body.slice(0, 200).map(billOf).filter((b): b is OpenBill => b !== null);
    return { kind: 'ok', bills, invalid: Math.min(body.length, 200) - bills.length };
  } catch (error) {
    console.error(`partner bills: the read failed (${(error as Error)?.name})`);
    return { kind: 'unavailable' };
  }
}

/** The prospect behind a bill: LOST ones dropped; exactly one left = it, more than one = ambiguous (nobody is written to on a guess). */
export async function contactOf(tx: Tx, codes: readonly string[]): Promise<{ prospectId: string | null; consented: boolean; ambiguous: boolean }> {
  const found = await tx.prospect.findMany({ where: { onboardedDepotCode: { in: [...codes] }, stage: { not: 'LOST' } }, select: { id: true }, orderBy: { id: 'asc' } });
  if (found.length > 1) return { prospectId: null, consented: false, ambiguous: true };
  const id = found[0]?.id ?? null;
  return { prospectId: id, consented: id !== null && (await tx.prospectPhone.count({ where: { prospectId: id, consent: true, withdrawnAt: null } })) > 0, ambiguous: false };
}

/** hd: what HD answered (IDLE = not asked, a Sunday). */
export type PartnerCounts = Counts & { hd: 'IDLE' | 'OK' | 'NOT_GRANTED' | 'UNAVAILABLE'; bills: number; invalid: number; matched: number; unmatched: number; ambiguous: number };

/** The partner part of the daily run. null = off (switches, or number 3 not ready): HD is not even called. */
export async function runPartnerReminders(d: WaDeps, env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<PartnerCounts | null> {
  const cfg = docsConfig(env);
  if (!cfg.invoices || !cfg.partnerReminders || !d.cfg.ready || d.cfg.line !== 'SALES') return null;
  const now = d.now?.() ?? new Date();
  const today = wibDate(now);
  const counts: PartnerCounts = { ...zero(today), hd: 'IDLE', bills: 0, invalid: 0, matched: 0, unmatched: 0, ambiguous: 0 };
  if (isSunday(today)) return counts;
  const open = await fetchOpenBills(env, fetchImpl);
  if (open.kind === 'not_granted') return { ...counts, hd: 'NOT_GRANTED' };
  if (open.kind === 'unavailable') return { ...counts, hd: 'UNAVAILABLE', errors: 1 };
  counts.hd = 'OK';
  counts.bills = open.bills.length;
  counts.invalid = open.invalid;
  const entity = d.cfg.legalEntityId;
  for (const b of open.bills) {
    const toDeliver: string[] = [];
    // A failed bill rolls back whole (nothing queued, nothing written) and is tried again by the next run.
    const mine = zero(today);
    let who: 'matched' | 'unmatched' | 'ambiguous';
    try {
      who = await withLegalEntities(d.db, [entity], (tx) => one(d, entity, tx, b, today, now, mine, toDeliver));
    } catch (error) {
      counts.errors += 1;
      console.error('partner reminders: one bill failed', (error as Error)?.name);
      continue;
    }
    counts[who] += 1;
    for (const key of ['planned', 'sent', 'skipped', 'missed', 'waited', 'errors'] as const) counts[key] += mine[key];
    for (const m of toDeliver) await deliver(d, m).catch((error: unknown) => console.error('partner reminders: delivery failed', (error as Error)?.name));
  }
  return counts;
}

/** One bill inside its own transaction (the bill is, by construction, still in this run's open list). A bill with no single prospect writes no row (only counts and the Finance list), so its slots stay usable once the depot code is linked. */
async function one(d: WaDeps, entity: string, tx: Tx, b: OpenBill, today: string, now: Date, counts: Counts, toDeliver: string[]): Promise<'matched' | 'unmatched' | 'ambiguous'> {
  await lockLine(tx, 'SALES');
  const c = await contactOf(tx, b.depotCodes);
  const who = c.ambiguous ? 'ambiguous' : c.consented ? 'matched' : 'unmatched';
  if (c.ambiguous || !c.prospectId) return who;
  const have = new Set((await tx.docReminder.findMany({ where: { source: 'PARTNER_BILL', refId: b.id }, select: { kind: true } })).map((r) => r.kind));
  const owed = planBillKinds(b.dueOn, today).filter((k) => !have.has(k.kind));
  if (owed.length === 0) return who;
  counts.planned += owed.length;
  const p = await lockProspect(tx, c.prospectId);
  const write = (k: Planned, status: Status, reason: Reason | null, waMessageId: string | null = null) =>
    tx.docReminder.create({ data: { legalEntityId: entity, source: 'PARTNER_BILL', refId: b.id, kind: k.kind, dueDay: k.day, prospectId: p?.id ?? null, status, reason, waMessageId } });
  const skip = async (k: Planned, reason: Reason) => {
    await write(k, 'SKIPPED', reason);
    counts[reason === 'MISSED' ? 'missed' : 'skipped'] += 1;
  };
  const params = [b.monthLabel, idr(b.totalIdr).slice(2), longDate(b.dueOn)];
  for (const k of owed) {
    if (k.missed) await skip(k, 'MISSED');
    else if (!p) await skip(k, 'NO_CONTACT');
    else if (p.stage === 'LOST') await skip(k, 'STOPPED');
    else await sendKind(d, tx, p, k, now, params, counts, toDeliver, write, skip);
  }
  return who;
}

export type BillRow = { bill: OpenBill; contact: boolean; ambiguous: boolean; flags: ReminderFlag[]; sent: string[] };

/** The Finance view: each open bill, whether a consented number exists, and what the reminders did. */
export async function billRows(db: PrismaClient, entityIds: readonly string[], bills: readonly OpenBill[]): Promise<BillRow[]> {
  return withLegalEntities(db, entityIds, async (tx) => {
    const out: BillRow[] = [];
    for (const bill of bills) {
      const { consented, ambiguous } = await contactOf(tx, bill.depotCodes);
      const rows = await tx.docReminder.findMany({ where: { source: 'PARTNER_BILL', refId: bill.id }, select: { kind: true, reason: true, status: true } });
      out.push({ bill, contact: consented, ambiguous, flags: flagsOf('ISSUED', rows), sent: rows.filter((r) => r.status === 'SENT').map((r) => r.kind) });
    }
    return out;
  });
}
