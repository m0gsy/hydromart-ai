// AI-28: which active partners may be offered something more (D10). ONE query reads the facts of every candidate; the rules
// that exclude a partner are the pure `exclusion` below, so each of them is tested without a database. Nothing here reaches an LLM.
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { wibDate } from '@/lib/read/format';

const DAY = 86_400_000;
/** A partner is offered something only this long after the depot went live. */
export const ONBOARDED_DAYS = 90;
/** At most one UPSELL quote per partner in this many days. */
export const OFFER_GAP_DAYS = 90;
/** Quiet for this long after a STOP, or after two offers nobody opened. */
export const QUIET_DAYS = 180;
/** A LATE partner-bill reminder counts as "still behind" for this long (HD gives no "paid" signal back, a paid bill stops being reminded). */
export const LATE_BILL_DAYS = 45;
export const LIMIT = 500;

export type PartnerFacts = {
  id: string;
  fullName: string;
  stage: string;
  depotCode: string | null;
  onboardedAt: Date | null;
  /** The primary number, only when it holds the person's consent and is not withdrawn. */
  phone: string | null;
  /** Newest MARKETING ledger row of the number: true = the "Boleh" tap, null = never asked. */
  marketing: boolean | null;
  /** The newest STOP (any revoked ledger row) of the number. */
  lastStopAt: Date | null;
  hold: boolean;
  financeFlag: boolean;
  overdueInvoice: boolean;
  lateBill: boolean;
  /** The newest UPSELL quote that was sent. */
  lastOfferAt: Date | null;
  /** The two newest sent UPSELL quotes were both never opened. */
  unopenedTwo: boolean;
};

export type Exclusion = 'STAGE' | 'NO_DEPOT' | 'TOO_NEW' | 'NO_CONSENT' | 'NO_BOLEH' | 'STOPPED' | 'HOLD' | 'FINANCE_FLAG' | 'OVERDUE' | 'BILL_LATE' | 'RECENT_OFFER' | 'UNOPENED';

const within = (at: Date | null, days: number, now: Date) => at !== null && now.getTime() - at.getTime() < days * DAY;

/** The first reason a partner may not be offered anything now, or null when they may. */
export function exclusion(f: PartnerFacts, now: Date): Exclusion | null {
  if (f.stage !== 'ONBOARDING' && f.stage !== 'WON') return 'STAGE';
  if (!f.depotCode) return 'NO_DEPOT';
  if (!f.onboardedAt || now.getTime() - f.onboardedAt.getTime() < ONBOARDED_DAYS * DAY) return 'TOO_NEW';
  if (!f.phone) return 'NO_CONSENT';
  if (within(f.lastStopAt, QUIET_DAYS, now)) return 'STOPPED';
  // The franchise contract is not a marketing consent: only the person's own "Boleh" counts.
  if (f.marketing !== true) return 'NO_BOLEH';
  if (f.hold) return 'HOLD';
  if (f.financeFlag) return 'FINANCE_FLAG';
  if (f.overdueInvoice) return 'OVERDUE';
  if (f.lateBill) return 'BILL_LATE';
  if (within(f.lastOfferAt, OFFER_GAP_DAYS, now)) return 'RECENT_OFFER';
  if (f.unopenedTwo && within(f.lastOfferAt, QUIET_DAYS, now)) return 'UNOPENED';
  return null;
}

type Row = Omit<PartnerFacts, 'financeFlag' | 'overdueInvoice' | 'lateBill'> & { flag: boolean; overdue: boolean; billLate: boolean };

/** The one query: the facts of every ONBOARDING or WON prospect with a depot (or of one prospect), inside the caller's entity scope. */
async function facts(tx: Prisma.TransactionClient, now: Date, only?: string, except?: string): Promise<PartnerFacts[]> {
  const today = wibDate(now);
  const not = except ? Prisma.sql`AND q."id" <> ${except}::uuid` : Prisma.empty;
  const lateSince = new Date(now.getTime() - LATE_BILL_DAYS * DAY);
  const rows = await tx.$queryRaw<Row[]>`
    SELECT p."id", p."full_name" AS "fullName", p."stage"::text AS "stage", p."onboarded_depot_code" AS "depotCode", p."onboarded_at" AS "onboardedAt",
      ph."e164" AS "phone",
      (SELECT o."granted" FROM "wa_optouts" o WHERE o."phone" = ltrim(ph."e164", '+') AND o."purpose" = 'MARKETING' ORDER BY o."seq" DESC LIMIT 1) AS "marketing",
      (SELECT max(o."recorded_at") FROM "wa_optouts" o WHERE o."phone" = ltrim(ph."e164", '+') AND o."granted" = false) AS "lastStopAt",
      EXISTS (SELECT 1 FROM "depot_hold_states" h WHERE h."depot_id" = p."onboarded_depot_id" AND h."status" = 'ACTIVE') AS "hold",
      EXISTS (SELECT 1 FROM "finance_flags" f WHERE f."depot_id" = p."onboarded_depot_id" AND f."status" = 'OPEN') AS "flag",
      EXISTS (SELECT 1 FROM "invoices" i WHERE i."prospect_id" = p."id" AND i."status" = 'ISSUED' AND i."due_on" < ${today}::text) AS "overdue",
      EXISTS (SELECT 1 FROM "doc_reminders" r WHERE r."source" = 'PARTNER_BILL' AND r."prospect_id" = p."id" AND r."kind" IN ('LATE1', 'LATE7') AND r."status" IN ('PENDING', 'SENT') AND r."at" > ${lateSince}::timestamptz) AS "billLate",
      (SELECT max(q."sent_at") FROM "quotes" q WHERE q."prospect_id" = p."id" AND q."kind" = 'UPSELL' AND q."sent_at" IS NOT NULL ${not}) AS "lastOfferAt",
      coalesce((SELECT count(*) = 2 AND bool_and(t."open_count" = 0) FROM (SELECT q."open_count" FROM "quotes" q WHERE q."prospect_id" = p."id" AND q."kind" = 'UPSELL' AND q."sent_at" IS NOT NULL ${not} ORDER BY q."sent_at" DESC LIMIT 2) t), false) AS "unopenedTwo"
    FROM "prospects" p
    LEFT JOIN LATERAL (SELECT pp."e164" FROM "prospect_phones" pp WHERE pp."prospect_id" = p."id" AND pp."is_primary" AND pp."consent" AND pp."withdrawn_at" IS NULL LIMIT 1) ph ON true
    WHERE p."stage" IN ('ONBOARDING', 'WON') AND p."onboarded_depot_code" IS NOT NULL ${only ? Prisma.sql`AND p."id" = ${only}::uuid` : Prisma.empty}
    ORDER BY p."onboarded_at" ASC NULLS LAST
    LIMIT ${LIMIT}`;
  return rows.map(({ flag, overdue, billLate, ...rest }) => ({ ...rest, financeFlag: flag, overdueInvoice: overdue, lateBill: billLate }));
}

/** Everyone who may be offered something now (the list of /calon-mitra/mitra-aktif). */
export async function eligiblePartners(db: PrismaClient, entityIds: readonly string[], now: Date = new Date()): Promise<{ partners: PartnerFacts[]; /** The query hit LIMIT: more candidates exist than were read. */ capped: boolean }> {
  const all = await withLegalEntities(db, entityIds, (tx) => facts(tx, now));
  return { partners: all.filter((f) => exclusion(f, now) === null), capped: all.length >= LIMIT };
}

/**
 * Whether ONE prospect may be offered something now, inside the caller's transaction (create, send and WhatsApp ask again). Null: yes.
 * `exceptQuote`: the offer being sent itself, which must not count as the "recent offer" that blocks it.
 */
export async function whyNotEligible(tx: Prisma.TransactionClient, prospectId: string, now: Date, exceptQuote?: string): Promise<Exclusion | null> {
  const [f] = await facts(tx, now, prospectId, exceptQuote);
  return f ? exclusion(f, now) : 'STAGE';
}
