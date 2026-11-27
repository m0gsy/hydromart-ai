// AI-30: the Riset Pasar agent's Monday work. The summary is deterministic and reads only this database
// (the market datasets, the register, the sightings): no hydromart call and no site of anyone else.
// A key only adds a short narrative whose every figure is a slot and which never sees a competitor's name.
// A rerun changes nothing: one row per Monday.
import type { PrismaClient } from '@/generated/prisma/client';
import { logWork } from '@/lib/agents/spend';
import { getAssumptions, getCompetitors, getCurrentDataset, getMarketRows, listDatasets } from '@/lib/area/read';
import { breaksContentRules } from '@/lib/content/rules';
import { askLlm } from '@/lib/llm/call';
import type { NumberSlots } from '@/lib/llm/numbers';
import { addDays, wibDate } from '@/lib/read/format';

import { MIN_GROUP, PRODUCTS } from './rules';

const AGENT = 'riset-pasar';
const TOP = 10;
const PRICE_DAYS = 30;
const RETENTION_DAYS = 730; // 24 months
/** The actor of the answer trail: the schedule, not a person. */
const SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000031';

export type Move = { code: string; name: string; from: number; to: number };
export type PriceGroup = { product: string; n: number; min: number | null; median: number | null; max: number | null };
export type Summary = {
  weekStart: string;
  /** The market period compared (YYYY-MM) and the one before it; null when there are not two datasets. */
  period: string | null;
  previousPeriod: string | null;
  up: Move[];
  down: Move[];
  newCompetitors: number;
  sightings: number;
  prices: PriceGroup[];
  /** Median seen for the 19 liter refill minus Hydromart's refill price in the assumptions; null when either is missing. */
  refillGapIdr: number | null;
  hydromartRefillIdr: number | null;
  narrative: string | null;
};

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

/** Group of prices: figures only when there are at least MIN_GROUP sightings. */
export function priceGroups(rows: readonly { product: string; priceIdr: number | null }[]): PriceGroup[] {
  return PRODUCTS.map((product) => {
    const prices = rows.filter((r) => r.product === product && r.priceIdr !== null).map((r) => r.priceIdr as number);
    return prices.length < MIN_GROUP
      ? { product, n: prices.length, min: null, median: null, max: null }
      : { product, n: prices.length, min: Math.min(...prices), median: median(prices), max: Math.max(...prices) };
  });
}

/** The kecamatan with the largest rise and fall in depot-water businesses between two datasets. */
export function movesOf(now: ReadonlyMap<string, number>, before: ReadonlyMap<string, number>, names: ReadonlyMap<string, string>): { up: Move[]; down: Move[] } {
  const all = [...new Set([...now.keys(), ...before.keys()])].map((code) => ({ code, name: names.get(code) ?? code, from: before.get(code) ?? 0, to: now.get(code) ?? 0 }));
  const byDelta = (sign: 1 | -1) =>
    all
      .filter((m) => (m.to - m.from) * sign > 0)
      .sort((a, b) => (b.to - b.from) * sign - (a.to - a.from) * sign || a.code.localeCompare(b.code))
      .slice(0, TOP);
  return { up: byDelta(1), down: byDelta(-1) };
}

export async function buildSummary(db: PrismaClient, weekStart: string): Promise<Summary> {
  const from = new Date(`${addDays(weekStart, -7)}T00:00:00+07:00`);
  const to = new Date(`${weekStart}T00:00:00+07:00`);
  const [current, datasets, newCompetitors, sightings, seen, assumptions] = await Promise.all([
    getCurrentDataset(db),
    listDatasets(db, 24),
    db.competitor.count({ where: { createdAt: { gte: from, lt: to } } }),
    db.competitorSighting.count({ where: { enteredAt: { gte: from, lt: to } } }),
    db.competitorSighting.findMany({ where: { seenOn: { gte: addDays(weekStart, -PRICE_DAYS), lt: weekStart } }, select: { product: true, priceIdr: true } }),
    getAssumptions(db, weekStart.slice(0, 7)),
  ]);
  const index = datasets.findIndex((d) => d.id === current?.id);
  const previous = index >= 0 ? (datasets[index + 1] ?? null) : null;
  let moves: { up: Move[]; down: Move[] } = { up: [], down: [] };
  if (current && previous) {
    const [now, before, names] = await Promise.all([
      getCompetitors(db, { datasetId: current.id, kecamatanCodes: await codesOf(db, current.id) }),
      getCompetitors(db, { datasetId: previous.id, kecamatanCodes: await codesOf(db, previous.id) }),
      getMarketRows(db, { datasetId: current.id, level: 'kecamatan', category: 'all', limit: 20_000 }),
    ]);
    moves = movesOf(now, before, new Map(names.map((r) => [r.code, r.name])));
  }
  const prices = priceGroups(seen);
  const refill = prices.find((p) => p.product === 'ISI_ULANG_19L');
  // ponytail: the "DEPOT" segment price is the refill price the assumptions hold; a dedicated key can replace it.
  const own = assumptions.get('priceIdr', 'seg:DEPOT')?.value;
  const hydromartRefillIdr = typeof own === 'number' ? own : null;
  return {
    weekStart,
    period: current?.period ?? null,
    previousPeriod: previous?.period ?? null,
    ...moves,
    newCompetitors,
    sightings,
    prices,
    refillGapIdr: refill?.median != null && hydromartRefillIdr !== null ? refill.median - hydromartRefillIdr : null,
    hydromartRefillIdr,
    narrative: null,
  };
}

/** Every kecamatan code that holds depot-water rows in a dataset. */
async function codesOf(db: PrismaClient, datasetId: string): Promise<string[]> {
  const rows = await getMarketRows(db, { datasetId, level: 'kecamatan', category: 'depot_air', limit: 20_000 });
  return rows.map((r) => r.code);
}

/**
 * Sightings older than 24 months go, and so do inactive competitors that were never sighted and are
 * older than that (a small depot's name can be a person's name: no reason to keep it for ever).
 */
export async function purgeOld(db: PrismaClient, today: string): Promise<{ sightings: number; competitors: number }> {
  const cutoff = addDays(today, -RETENTION_DAYS);
  const s = await db.competitorSighting.deleteMany({ where: { seenOn: { lt: cutoff } } });
  const c = await db.competitor.deleteMany({ where: { active: false, createdAt: { lt: new Date(`${cutoff}T00:00:00+07:00`) }, sightings: { none: {} } } });
  return { sightings: s.count, competitors: c.count };
}

/** Three sentences from the figures; a refusal, a stray digit or forbidden wording gives null and the template stands. */
export async function narrate(db: PrismaClient, s: Summary, entityId: string): Promise<{ text: string | null; costMicroIdr: bigint }> {
  const slots: NumberSlots = {
    naik: { value: s.up.length, kind: 'jumlah', label: 'kecamatan dengan usaha depot air bertambah' },
    turun: { value: s.down.length, kind: 'jumlah', label: 'kecamatan dengan usaha depot air berkurang' },
    baru: { value: s.newCompetitors, kind: 'jumlah', label: 'pesaing baru di register pekan lalu' },
    amatan: { value: s.sightings, kind: 'jumlah', label: 'pengamatan harga pekan lalu' },
  };
  const result = await askLlm(db, {
    purpose: `agent:${AGENT}`,
    system: [
      'Kamu menulis ringkasan pekanan riset pasar air minum isi ulang untuk tim Hydromart, paling banyak tiga kalimat.',
      'Tulis angka hanya lewat penanda yang diberikan. Jangan menulis nama pesaing, jangan menebak sebab, jangan menjanjikan hasil.',
      'Tanpa emoji dan tanpa tanda pisah panjang. Jawab hanya dengan ringkasannya.',
    ].join('\n'),
    messages: [{ role: 'user', content: `Kecamatan dengan kenaikan terbesar: ${s.up.slice(0, 3).map((m) => m.name).join(', ') || 'tidak ada'}.\nKecamatan dengan penurunan terbesar: ${s.down.slice(0, 3).map((m) => m.name).join(', ') || 'tidak ada'}.` }],
    maxOutputTokens: 300,
    temperature: 0.3,
    personalData: false,
    numbers: slots,
    trail: { legalEntityIds: [entityId], actorId: SYSTEM_ACTOR, actorRole: 'SYSTEM', metricKeys: [] },
  });
  const costMicroIdr = result.costMicroIdr ?? 0n;
  const ok = result.ok && !breaksContentRules(result.text) && result.text.length <= 600;
  return { text: ok ? result.text.trim() : null, costMicroIdr };
}

export type WeeklyDeps = { now: Date; /** Set when a key is ready and a legal entity exists for the answer trail. */ llm: { entityId: string } | null };
export type WeeklyResult = { weekStart: string; new: number; sightings: number; kecUp: number; llm: number; purged: number };

export async function runWeekly(db: PrismaClient, weekStart: string, deps: WeeklyDeps): Promise<WeeklyResult> {
  const purged = await purgeOld(db, wibDate(deps.now));
  const result = (s: Summary, llm: number): WeeklyResult => ({ weekStart, new: s.newCompetitors, sightings: s.sightings, kecUp: s.up.length, llm, purged: purged.sightings + purged.competitors });
  const stored = await db.competitorWeekly.findUnique({ where: { weekStart } });
  if (stored) return result(stored.summary as unknown as Summary, stored.summary && (stored.summary as unknown as Summary).narrative ? 1 : 0);
  const summary = await buildSummary(db, weekStart);
  let cost = 0n;
  if (deps.llm) {
    const n = await narrate(db, summary, deps.llm.entityId);
    summary.narrative = n.text;
    cost = n.costMicroIdr;
  }
  const { count } = await db.competitorWeekly.createMany({ data: [{ weekStart, summary: summary as never }], skipDuplicates: true });
  const llm = summary.narrative ? 1 : 0;
  if (count === 1) {
    await logWork(db, { agentId: AGENT, kind: 'COMPETITOR_WEEKLY', summary: `week=${weekStart} new=${summary.newCompetitors} sightings=${summary.sightings} kec_up=${summary.up.length} llm=${llm}`, outcome: 'DONE', costMicroIdr: cost, at: deps.now });
  }
  return result(summary, llm);
}
