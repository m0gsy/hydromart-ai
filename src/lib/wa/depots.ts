import { COPY, depotNone } from './copy';

/** A public depot as the caller reduces HD's `PublicDepotView` to it: the hours line and holiday note are read by HD's own helper (PR-2), null when unreadable. */
export type DepotView = { name: string; address: string; city: string; held: boolean; hours: string | null; holiday: string | null };

const MAX = 3;
const CITIES = 10;
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** The reply to menu 2: up to 3 depots whose city or address contains the text (case and accents ignored, depots on quality hold left out), else the cities that exist. */
export function depotReply(depots: readonly DepotView[], query: string): string {
  const live = depots.filter((d) => !d.held);
  const q = fold(query);
  const found = q === '' ? [] : live.filter((d) => fold(d.city).includes(q) || fold(d.address).includes(q)).slice(0, MAX);
  if (found.length === 0) {
    const cities = [...new Set(live.map((d) => d.city))].sort((a, b) => a.localeCompare(b, 'id')).slice(0, CITIES);
    return depotNone(cities);
  }
  return found
    .map((d) => [d.name, d.address, d.hours ? `Buka hari ini: ${d.hours}` : COPY.depotHoursUnknown, d.holiday ? `Libur: ${d.holiday}` : null].filter(Boolean).join('\n'))
    .join('\n\n');
}
