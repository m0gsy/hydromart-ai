// AI-AK8b: "Kecamatan mana yang paling berpeluang?" (Desain Akrab pages 14 and 15). The potential is AREA-5's own B2C
// computation (potential.ts) on the current dataset and assumption version; nothing here is a new formula. The pure part
// (distance, ranking, the words) is tested apart from the read.
import type { PrismaClient } from '@/generated/prisma/client';
import { KAB_KOTA } from './wilayah-bps';
import { b2cLine } from './potential';
import { getAssumptions, getCompetitors, getCurrentDataset, getMarketRows } from './read';
import centroidTable from './kecamatan-centroids.json';
import type { Run } from '@/lib/read/load';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { dayMonth, wibDate } from '@/lib/read/format';

/** A kecamatan whose nearest depot is closer than this is left out: it is served already. */
export const NEAR_KM = 3;
export const TOP = 6;
/** "Data belum cukup" rows shown under the ranking: only kecamatan that hold an open lead (the ones someone is working). */
export const WAITING_MAX = 3;

export const CENTROIDS = centroidTable as unknown as Record<string, [number, number]>;
export const ATTRIBUTION = 'Jarak dari titik koordinat kecamatan (Wikidata) ke depot terdekat.';

export type Point = { lat: number; lng: number };

export function haversineKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** Km from the kecamatan's centre to the nearest depot; null with no centre or no depot (not guessed). */
export function nearestDepotKm(code: string, depots: readonly Point[], centroids: Record<string, [number, number]> = CENTROIDS): number | null {
  const c = centroids[code];
  if (!c || depots.length === 0) return null;
  return Math.min(...depots.map((d) => haversineKm({ lat: c[0], lng: c[1] }, d)));
}

/** "Kab. Bogor", "Kota Bekasi": from the first four digits of the BPS code. */
export function kabKotaOf(code: string): string | null {
  const k = KAB_KOTA.find((x) => x.code === code.slice(0, 4));
  return k ? `${k.kind === 'kab' ? 'Kab.' : 'Kota'} ${k.name}` : null;
}

export type KecRow = {
  code: string;
  name: string;
  /** null: the household data is missing (or no refill share): not ranked. */
  galonPerDay: number | null;
  /** Open calon mitra with this districtCode. */
  leads: number;
  /** null: no centre or no depot. */
  km: number | null;
};

/** Left out under NEAR_KM, the rest by potential (the code breaks a tie), TOP of them; the unranked with a lead go under. */
export function rankKecamatan(rows: readonly KecRow[]): { ranked: KecRow[]; waiting: KecRow[] } {
  const far = rows.filter((r) => r.km === null || r.km >= NEAR_KM);
  const ranked = far
    .filter((r) => r.galonPerDay !== null)
    .sort((a, b) => (b.galonPerDay as number) - (a.galonPerDay as number) || a.code.localeCompare(b.code))
    .slice(0, TOP);
  const waiting = far.filter((r) => r.galonPerDay === null && r.leads > 0).sort((a, b) => b.leads - a.leads || a.code.localeCompare(b.code)).slice(0, WAITING_MAX);
  return { ranked, waiting };
}

/** No year: the BPS data year is stored nowhere (MarketDataset.period is the month of the business data, not of BPS). */
export const sourceLine = (version: string): string => `Perkiraan model wilayah, data rumah tangga BPS, versi ${version}; perkiraan, bukan penjualan`;

export type Peluang = { /** No market dataset yet: nothing is ranked. */ noDataset?: true; ranked: KecRow[]; waiting: KecRow[]; source: string; /** Depots with a position in the reader's scope: with none, every distance is "belum ada". */ depots: number };

const CHUNK = 500;
const ROWS = 20_000;

/**
 * Reads the ranking for a reader. With no market dataset the answer says so (noDataset) and still carries the depot count. `run` gives the depots of the
 * reader's scope (lat/lng, HD-AK1); a scope that could not be read leaves every distance "Jarak belum ada".
 * ponytail: B2C potential only (the household model); B2B volume stays on /wilayah.
 */
export async function readPeluang(db: PrismaClient, ids: readonly string[], run: Run, now: Date): Promise<Peluang> {
  const day = wibDate(now);
  const [dataset, scope] = await Promise.all([getCurrentDataset(db), run.scope(day)]);
  const depots = (scope.view.data?.depots ?? []).filter((d): d is typeof d & { lat: number; lng: number } => typeof d.lat === 'number' && typeof d.lng === 'number' && Number.isFinite(d.lat) && Number.isFinite(d.lng));
  if (!dataset) return { noDataset: true, ranked: [], waiting: [], source: '', depots: depots.length };
  const [a, rows, leads] = await Promise.all([
    getAssumptions(db, day.slice(0, 7)),
    getMarketRows(db, { datasetId: dataset.id, level: 'kecamatan', category: 'all', limit: ROWS }),
    withLegalEntities(db, ids, (tx) => tx.prospect.groupBy({ by: ['districtCode'], where: { districtCode: { not: null }, stage: { notIn: ['WON', 'LOST', 'ONBOARDING'] } }, _count: { _all: true } })),
  ]);
  const competitors = new Map<string, number>();
  for (let i = 0; i < rows.length; i += CHUNK) for (const [k, v] of await getCompetitors(db, { datasetId: dataset.id, kecamatanCodes: rows.slice(i, i + CHUNK).map((r) => r.code) })) competitors.set(k, v);
  const open = new Map(leads.map((l) => [l.districtCode, l._count._all]));
  const perDay = a.num('weeksPerMonth') * 7;
  const model: KecRow[] = rows.map((r) => {
    const g = b2cLine(a, r.code, competitors.get(r.code) ?? 0, null).potensiGalon;
    return { code: r.code, name: r.name, galonPerDay: g === null ? null : g / perDay, leads: open.get(r.code) ?? 0, km: nearestDepotKm(r.code, depots) };
  });
  const version = a.version === null ? null : await db.assumptionVersion.findFirst({ where: { number: a.version }, select: { createdAt: true } });
  return {
    ...rankKecamatan(model),
    depots: depots.length,
    source: sourceLine(version ? dayMonth(wibDate(version.createdAt)) : 'awal dari kode'),
  };
}
