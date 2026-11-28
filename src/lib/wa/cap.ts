import type { Prisma, WaCategory } from '@/generated/prisma/client';
import { wibDate } from '@/lib/read/format';
import type { WaLine } from './config';

/** SERVICE, UTILITY, and one more that only the SALES line ever holds a cap row for: number 2 has none, so it can never send it. */
export type Category = WaCategory;

/** The WIB month a message counts in, `YYYY-MM` (31 Dec 17:00 UTC is already January). */
export const monthKey = (at: Date): string => wibDate(at).slice(0, 7);

/** The count at which the warning fires: 80 % of the cap, rounded up. */
export const warnAt = (cap: number): number => Math.ceil(cap * 0.8);

export type CapRow = { monthlyMessages: number; paused: boolean };

/** No row means nothing may be sent (fail closed); a paused row is the kill switch. */
export function capRefusal(row: CapRow | null): 'CAP' | 'PAUSED' | null {
  if (!row) return 'CAP';
  return row.paused ? 'PAUSED' : null;
}

/** What one reservation (count goes `before` -> `after`) crossed; each fires once, in the database (claimMark). */
export const crossed = (before: number, after: number, cap: number): { warn: boolean; stop: boolean } => ({
  warn: before < warnAt(cap) && after >= warnAt(cap),
  stop: before < cap && after >= cap,
});

/** Messages x rate in rupiah, or null while no rate is set (the screen says "belum diisi"). */
export const costOf = (messages: number, rateIdr: number | null): number | null => (rateIdr === null ? null : messages * rateIdr);

/**
 * Reserves one message against the cap in ONE statement: the counter row is created or bumped
 * only while `messages < cap` (and, when a rate and a cost cap are set, the cost stays within
 * it), so parallel callers cannot overshoot. null = refused (no cap row, paused, or full).
 * Release it with releaseCap when Meta never accepted the message.
 */
export async function reserveCap(tx: Prisma.TransactionClient, month: string, category: Category, line: WaLine = 'CS'): Promise<{ messages: number } | null> {
  const rows = await tx.$queryRaw<{ messages: number }[]>`
    INSERT INTO "wa_cost_counters" AS c ("line", "month_key", "category", "messages", "cost_idr")
    SELECT ${line}::"WaLine", ${month}, ${category}::"WaCategory", 1, coalesce(k."rate_idr", 0)
    FROM "wa_caps" k
    WHERE k."line" = ${line}::"WaLine" AND k."category" = ${category}::"WaCategory" AND NOT k."paused" AND k."monthly_messages" >= 1
      AND (k."rate_idr" IS NULL OR k."monthly_cost_idr" IS NULL OR k."rate_idr" <= k."monthly_cost_idr")
    ON CONFLICT ("line", "month_key", "category") DO UPDATE
      SET "messages" = c."messages" + 1, "cost_idr" = c."cost_idr" + excluded."cost_idr"
      WHERE c."messages" < (SELECT k."monthly_messages" FROM "wa_caps" k WHERE k."line" = c."line" AND k."category" = c."category" AND NOT k."paused")
        AND (SELECT k."rate_idr" IS NULL OR k."monthly_cost_idr" IS NULL OR c."cost_idr" + k."rate_idr" <= k."monthly_cost_idr"
             FROM "wa_caps" k WHERE k."line" = c."line" AND k."category" = c."category")
    RETURNING c."messages"`;
  return rows[0] ?? null;
}

/** Gives one reservation back (Meta refused the message for good); never below zero. */
export async function releaseCap(tx: Prisma.TransactionClient, month: string, category: Category, line: WaLine = 'CS'): Promise<void> {
  await tx.$executeRaw`
    UPDATE "wa_cost_counters" c
    SET "messages" = greatest(c."messages" - 1, 0),
        "cost_idr" = greatest(c."cost_idr" - coalesce((SELECT k."rate_idr" FROM "wa_caps" k WHERE k."line" = c."line" AND k."category" = c."category"), 0), 0)
    WHERE c."line" = ${line}::"WaLine" AND c."month_key" = ${month} AND c."category" = ${category}::"WaCategory"`;
}

/**
 * Stamps `warned_at` (80 % reached) or `stopped_at` (cap reached) once; true only for the one
 * caller that wins, who then sends the alarm. A conditional UPDATE, so parallel crossings cannot both win.
 */
export async function claimMark(tx: Prisma.TransactionClient, month: string, category: Category, mark: 'WARN' | 'STOP', line: WaLine = 'CS'): Promise<boolean> {
  const rows =
    mark === 'WARN'
      ? await tx.$queryRaw<unknown[]>`
          UPDATE "wa_cost_counters" c SET "warned_at" = now() FROM "wa_caps" k
          WHERE c."line" = ${line}::"WaLine" AND c."month_key" = ${month} AND c."category" = ${category}::"WaCategory" AND k."line" = c."line" AND k."category" = c."category"
            AND c."warned_at" IS NULL AND c."messages" >= ceil(k."monthly_messages" * 0.8)
          RETURNING 1`
      : await tx.$queryRaw<unknown[]>`
          UPDATE "wa_cost_counters" c SET "stopped_at" = now() FROM "wa_caps" k
          WHERE c."line" = ${line}::"WaLine" AND c."month_key" = ${month} AND c."category" = ${category}::"WaCategory" AND k."line" = c."line" AND k."category" = c."category"
            AND c."stopped_at" IS NULL AND c."messages" >= k."monthly_messages"
          RETURNING 1`;
  return rows.length > 0;
}
