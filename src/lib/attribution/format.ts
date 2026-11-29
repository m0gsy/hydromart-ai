// AI-17a: small formatters of the attribution screens.
import { addDays, rupiah, wibDate } from '@/lib/read/format';

/** The current WIB month and the 11 before it, as `YYYY-MM`, newest first. */
export function monthChoices(now: number): string[] {
  let day = `${wibDate(now).slice(0, 8)}01`;
  const out: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    out.push(day.slice(0, 7));
    day = `${addDays(day, -1).slice(0, 8)}01`;
  }
  return out;
}

/** Whole rupiah, or "belum ada" when there is no figure (never a 0 for "nothing to divide by"). */
export const money = (n: number | null): string => (n === null ? 'belum ada' : rupiah(n));
