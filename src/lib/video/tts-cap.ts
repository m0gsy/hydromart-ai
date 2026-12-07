// AI-18c: the monthly narration cap (plan section 2.1). The characters of a call are reserved under one advisory lock before
// ElevenLabs is asked, kept when it answers, and given back when it does not. No cap row (tts_caps) means nothing is spoken:
// the cap fails closed. Crossing the warning line tells on-call once a month, and so does the first refusal at the cap.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { sendAlarm } from '@/lib/alarm';
import { wibMonth } from '@/lib/llm-guard';

import { renderEnabled } from './config';

/** What one reservation holds, to give back on a failed call (the month it was counted in, even after midnight). */
export type TtsHold = { month: string; chars: number };

/** The rule alone: whether `chars` more stay within the cap, and whether this reservation crosses the warning line. */
export function decideTts(i: { cap: number | null; warnAtPercent: number; used: number; chars: number; warned: boolean }): { ok: false } | { ok: true; warn: boolean } {
  if (i.cap === null || i.used + i.chars > i.cap) return { ok: false };
  return { ok: true, warn: !i.warned && (i.used + i.chars) * 100 >= i.cap * i.warnAtPercent };
}

/** Reserves `chars` of this WIB month's cap, or null when they do not fit (or there is no cap). */
export async function reserveTts(db: PrismaClient, chars: number, now: Date = new Date()): Promise<TtsHold | null> {
  if (!Number.isInteger(chars) || chars < 1) throw new Error('a narration needs at least one character');
  const month = wibMonth(now);
  const r = await db.$transaction(
    async (tx) => {
      // A queue behind the lock fails fast instead of holding pooled connections.
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('tts-cap'))`;
      const cap = await tx.ttsCap.findUnique({ where: { id: 1 } });
      const usage = await tx.ttsUsage.upsert({ where: { monthKey: month }, create: { monthKey: month }, update: {} });
      const d = decideTts({ cap: cap?.monthlyChars ?? null, warnAtPercent: cap?.warnAtPercent ?? 80, used: usage.chars, chars, warned: usage.warnedAt !== null });
      if (!d.ok) {
        if (!cap) {
          console.error('tts: the narration cap row (tts_caps) is missing, so no narration is made');
          return { hold: null, alarm: null };
        }
        // One text larger than the whole cap does not stop the month: smaller ones still fit, and the stop alarm is kept for the real one.
        if (chars > cap.monthlyChars) {
          console.error(`tts: a narration of ${chars} characters is larger than the whole monthly cap (${cap.monthlyChars})`);
          return { hold: null, alarm: null };
        }
        const first = usage.stoppedAt === null;
        if (first) await tx.ttsUsage.update({ where: { monthKey: month }, data: { stoppedAt: now } });
        return { hold: null, alarm: first ? `the narration cap for ${month} is reached: ${usage.chars} of ${cap.monthlyChars} characters used, a narration of ${chars} no longer fits` : null };
      }
      // An increment, not a value read earlier: a release landing at the same time is not lost.
      await tx.ttsUsage.update({ where: { monthKey: month }, data: { chars: { increment: chars }, ...(d.warn ? { warnedAt: now } : {}) } });
      return { hold: { month, chars }, alarm: d.warn ? `narration for ${month} has used ${usage.chars + chars} of ${cap!.monthlyChars} characters (${cap!.warnAtPercent}% line crossed)` : null };
    },
    { maxWait: 5_000, timeout: 10_000 },
  );
  // The reservation is committed: an alarm that fails must not turn it into an error the caller never gives back.
  if (r.alarm) await sendAlarm(r.alarm).catch(() => false);
  return r.hold;
}

/** Gives a reservation back when ElevenLabs made nothing; never below zero. */
export async function releaseTts(db: PrismaClient, hold: TtsHold): Promise<void> {
  await db.$executeRaw`UPDATE tts_usage SET chars = GREATEST(chars - ${hold.chars}, 0) WHERE month_key = ${hold.month}`;
}

/** This WIB month's use and the cap (null: no cap row, nothing is spoken), for the line on /video. */
export async function ttsMonth(db: PrismaClient, now: Date = new Date()): Promise<{ used: number; cap: number | null }> {
  const [cap, usage] = await Promise.all([db.ttsCap.findUnique({ where: { id: 1 } }), db.ttsUsage.findUnique({ where: { monthKey: wibMonth(now) } })]);
  return { used: usage?.chars ?? 0, cap: cap?.monthlyChars ?? null };
}

export type CapResult = { ok: true; done: 'TTS_CAP_SAVED'; id: string } | { ok: false; error: 'NOT_ALLOWED' | 'BAD_CAP' };

/** Sets the monthly cap in characters (0 to 1,000,000; "30.000" reads as 30000). Manage users only; the row says who and when. */
export async function setTtsCap(db: PrismaClient, who: Who, access: TeamAccess, raw: string): Promise<CapResult> {
  if (!access.manage || !renderEnabled()) return { ok: false, error: 'NOT_ALLOWED' };
  // Digits alone, or groups of three after a dot from the first one ("30.000", "1.000.000"); ".000" and "1000.000" are typos.
  const t = raw.trim();
  if (!/^(\d{1,7}|\d{1,3}(\.\d{3})+)$/.test(t)) return { ok: false, error: 'BAD_CAP' };
  const v = t.replaceAll('.', '');
  if (Number(v) > 1_000_000) return { ok: false, error: 'BAD_CAP' };
  const data = { monthlyChars: Number(v), changedBy: who.sub, changedAt: new Date() };
  await db.ttsCap.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  return { ok: true, done: 'TTS_CAP_SAVED', id: '' };
}
