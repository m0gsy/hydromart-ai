// AK-9a: the daily status snapshot behind "Kemarin 8 dari 11". n8n calls it at 00.05 WIB for the day that just ended: each
// agent's status then, that day's cost and its decisions. First write wins (a re-run changes nothing).
import type { PrismaClient } from '@/generated/prisma/client';
import { addDays } from '@/lib/read/format';

import { dayCounts } from './angka-load';
import { agentSpendBetween } from './spend';
import { loadTim } from './tim-load';

const wibStart = (day: string) => new Date(`${day}T00:00:00+07:00`);

/**
 * The status is read when this runs, at 00.05 WIB the next day (it stands for the end of `day`, not an instant inside it), and
 * the first write wins: a later run for the same day changes nothing, so a late retry never rewrites what was recorded.
 */
export async function writeDailyStatus(db: PrismaClient, day: string, now: Date = new Date()): Promise<{ day: string; written: number }> {
  const [tim, counts] = await Promise.all([loadTim(db, now), dayCounts(db, day)]);
  const from = wibStart(day);
  const to = wibStart(addDays(day, 1));
  const rows = await Promise.all(
    tim.rows.map(async (r) => ({
      date: day,
      agentId: r.id,
      status: r.status,
      costMicroIdr: await agentSpendBetween(db, r.id, from, to),
      approved: counts.get(r.id)?.approved ?? 0,
      rejected: counts.get(r.id)?.rejected ?? 0,
    })),
  );
  const { count } = await db.agentStatusDaily.createMany({ data: rows, skipDuplicates: true });
  return { day, written: count };
}
