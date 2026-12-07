// Indonesian numbers and WIB dates, the way the design writes them: "Rp9,43 jt", "1.428 galon",
// "Selasa 17 Nov", "09.30 WIB". WIB has no daylight saving, so a fixed +7 h is exact.
const WIB_MS = 7 * 3_600_000;
const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const MINUS = String.fromCharCode(0x2212); // the typographic minus the design uses for signed figures
const SHORT_DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export const int = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Today (or the day of an instant) in WIB, as YYYY-MM-DD. */
export const wibDate = (at: Date | number): string => new Date(new Date(at).getTime() + WIB_MS).toISOString().slice(0, 10);

/** How much of its WIB day an instant has gone through (0 at midnight up to 1). */
export const wibDayFraction = (at: Date | number): number => ((new Date(at).getTime() + WIB_MS) % 86_400_000) / 86_400_000;

/** "09.30 WIB" for an instant. */
export const wibClock = (at: Date | number): string =>
  `${new Date(new Date(at).getTime() + WIB_MS).toISOString().slice(11, 16).replace(':', '.')} WIB`;

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function addDays(iso: string, days: number): string {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "Selasa", for a YYYY-MM-DD day. */
export const weekdayName = (iso: string): string => DAYS[utc(iso).getUTCDay()] ?? '';

const parts = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return { y, m, d };
};

/** "17 Nov" */
export const dayMonth = (iso: string): string => `${parts(iso).d} ${(MONTHS[parts(iso).m - 1] ?? '').slice(0, 3)}`;

/** "Selasa 17 Nov" */
export const dayLabel = (iso: string): string => `${weekdayName(iso)} ${dayMonth(iso)}`;

/** "Rabu, 18 November 2026" */
export const longDate = (iso: string): string => {
  const { y, m, d } = parts(iso);
  return `${weekdayName(iso)}, ${d} ${MONTHS[m - 1]} ${y}`;
};

/** "Oktober 2026" for a YYYY-MM-DD day (any day of the month). */
export const monthLabel = (iso: string): string => `${MONTHS[parts(iso).m - 1]} ${parts(iso).y}`;

/** First and last day of the month a day is in. */
export function monthBounds(iso: string): { from: string; to: string } {
  const { y, m } = parts(iso);
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  return { from, to: addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1) };
}

/**
 * The last month whose people figures exist: a month is answered from the 8th of the next one,
 * so before the 8th it is the month before last. Returns a day inside that month.
 */
export function lastSettledMonth(today: string): string {
  const { from } = monthBounds(today);
  const back = parts(today).d >= 8 ? 1 : 2;
  let day = from;
  for (let i = 0; i < back; i += 1) day = addDays(day, -1).slice(0, 8) + '01';
  return day;
}

export const count = (n: number, unit: string): string => `${int.format(n)} ${unit}`;

/** Whole rupiah in the design's short form: Rp9,43 jt, Rp460.000, Rp1,20 M. */
export function rupiah(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e9) return `${sign}Rp${two.format(a / 1e9)} M`;
  if (a >= 1e6) return `${sign}Rp${two.format(a / 1e6)} jt`;
  return `${sign}Rp${int.format(a)}`;
}

/** The sign of what is printed, not of the raw value: a value that rounds to zero carries none. */
const signOf = (shown: number, raw: number, plus: boolean): string => (shown === 0 ? '' : raw < 0 ? MINUS : plus && raw > 0 ? '+' : '');

/** "Rp0,44 jt": always millions, two decimals. */
export function rupiahJt(n: number): string {
  const jt = Math.round(Math.abs(n) / 1e4) / 100;
  return `${signOf(jt, n, false)}Rp${two.format(jt)} jt`;
}

/** "Rp12,4 jt" (one decimal) from a million up, full rupiah below; `signed` writes "+Rp1,9 jt" / "−Rp2,4 jt". */
export function rupiahKira(n: number, signed = false): string {
  const a = Math.abs(n);
  const shown = a >= 1e6 ? Math.round(a / 1e5) / 10 : Math.round(a);
  const body = a >= 1e6 ? `Rp${one.format(shown)} jt` : `Rp${int.format(shown)}`;
  return `${signOf(shown, n, signed)}${body}`;
}

export const percent = (n: number): string => `${int.format(n)}%`;

/** "+5,7%" or "−4,0%": the change from `from` to `to`; null when `from` is 0. */
export function change(to: number, from: number): string | null {
  if (from === 0) return null;
  const pct = ((to - from) / from) * 100;
  const shown = Math.round(Math.abs(pct) * 10) / 10;
  return `${signOf(shown, pct, true)}${one.format(shown)}%`;
}

/** A fraction as a signed one-decimal percent: 0.057 -> "+5,7%", -0.057 -> "−5,7%". */
export function persen(f: number): string {
  const shown = Math.round(Math.abs(f) * 1000) / 10;
  return `${signOf(shown, f, true)}${one.format(shown)}%`;
}

/** The same change in a sentence: -0.49 -> "turun 49%", 0.057 -> "naik 5,7%" (a whole percent has no decimal). */
export function persenKata(f: number): string {
  const pct = Math.abs(f) * 100;
  const n = Number.isInteger(Math.round(pct * 10) / 10) ? int.format(pct) : one.format(pct);
  return `${f < 0 ? 'turun' : 'naik'} ${n}%`;
}

/** "18 Nov 07.55 WIB"; with `weekday`: "Kam 19 Nov 10.00". */
export function waktuPendek(at: Date | number, weekday = false): string {
  const iso = wibDate(at);
  const clock = wibClock(at);
  const day = `${parts(iso).d} ${SHORT_MONTHS[parts(iso).m - 1]}`;
  return weekday ? `${SHORT_DAYS[utc(iso).getUTCDay()]} ${day} ${clock.replace(' WIB', '')}` : `${day} ${clock}`;
}

/** "Rabu, 18 Nov 2026" */
export function tanggalHeader(at: Date | number): string {
  const iso = wibDate(at);
  const { y, m, d } = parts(iso);
  return `${weekdayName(iso)}, ${d} ${SHORT_MONTHS[m - 1]} ${y}`;
}

/** "Sel 17 Nov" */
export function hariSingkat(at: Date | number): string {
  const iso = wibDate(at);
  return `${SHORT_DAYS[utc(iso).getUTCDay()]} ${parts(iso).d} ${SHORT_MONTHS[parts(iso).m - 1]}`;
}

/** "35 menit" or "2 jam" for a span in milliseconds. */
export function span(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} menit` : `${Math.round(minutes / 60)} jam`;
}

/** A depot id as the API writes it: nothing else is put into a path. */
export const isUuid = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
