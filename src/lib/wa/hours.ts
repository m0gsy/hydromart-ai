import { wibDate } from '@/lib/read/format';

/**
 * Today's opening hours of a public depot, in WIB, from `operatingHours` (keys mon..sun, each
 * `{open, close, breakStart?, breakEnd?}` as HH:MM) and `holidays` (`[{date, label?}]`): the same
 * shape and day rule hydromart-digital's own `depotOpenState` reads (apps/web/src/lib/opening-hours.ts).
 * `hours` is null when the shape cannot be read or nothing was ever configured, and the reply then
 * says "lihat di aplikasi": no guess.
 * ponytail: a day with no entry and today's holiday read "tutup"; HD's rule for a depot whose hours were
 * never filled in (also "tutup") is not repeated here, we say "lihat di aplikasi" instead.
 */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const hhmm = (v: unknown): string | null => (typeof v === 'string' && HHMM.test(v.trim()) ? v.trim().padStart(5, '0') : null);

export function todayHours(hours: unknown, holidays: unknown, now: Date): { hours: string | null; holiday: string | null } {
  const day = wibDate(now);
  const holiday = (Array.isArray(holidays) ? holidays : []).find((h): h is { date: string; label?: unknown } => typeof h === 'object' && h !== null && (h as { date?: unknown }).date === day);
  const note = holiday ? (typeof holiday.label === 'string' && holiday.label.trim() !== '' ? holiday.label.trim().slice(0, 60) : 'libur') : null;
  if (typeof hours !== 'object' || hours === null || Array.isArray(hours) || Object.keys(hours).length === 0) return { hours: null, holiday: note };
  if (holiday) return { hours: 'tutup', holiday: note };
  const today = (hours as Record<string, unknown>)[DAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!];
  if (typeof today !== 'object' || today === null) return { hours: 'tutup', holiday: null };
  const t = today as Record<string, unknown>;
  const open = hhmm(t.open);
  const close = hhmm(t.close);
  if (!open || !close) return { hours: null, holiday: null };
  const from = hhmm(t.breakStart);
  const to = hhmm(t.breakEnd);
  return { hours: `${open}-${close}${from && to && to > from ? ` (istirahat ${from}-${to})` : ''}`, holiday: null };
}
