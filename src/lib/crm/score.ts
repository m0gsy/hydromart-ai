// AI-13c (owner decision D7): the lead score. Deterministic, no LLM: five factors worth up to 20
// points each, score = their sum, 0 to 100. AI-17b adds a sixth, `sumber` (the source band), up to 10
// points and 0 for every band by default: it is written into a score's factors only when above 0, so
// every score stays as it was until someone sets a point, and the sum is clamped to 100. The points of every option are editable per legal
// entity (lead_score_settings.points, by whoever holds prospectSettings); an entity with no row,
// or a row with no value for an option, uses DEFAULT_POINTS. The label comes from the thresholds
// of the prospect's legal entity: Hot at hotMin and above, Warm at warmMin and above, else Cold.
import type { CapitalRange, LocationOwnership, Responsiveness, ScoreLabel, Seriousness, SourceBand, StartPlan } from '@/generated/prisma/client';

export type FactorKey = 'modal' | 'lokasi' | 'keseriusan' | 'waktu' | 'respons' | 'sumber';
export type Points = {
  modal: Record<CapitalRange, number>;
  lokasi: Record<LocationOwnership, number>;
  keseriusan: Record<Seriousness, number>;
  waktu: Record<StartPlan, number>;
  respons: Record<Responsiveness, number>;
  sumber: Record<SourceBand, number>;
};

export const MAX_POINTS = 20;
export const MAX_SOURCE_POINTS = 10;
export const FACTOR_KEYS: FactorKey[] = ['modal', 'lokasi', 'keseriusan', 'waktu', 'respons', 'sumber'];
/** The most points one option of a factor may carry. */
export const maxPoints = (key: FactorKey) => (key === 'sumber' ? MAX_SOURCE_POINTS : MAX_POINTS);
export const FACTOR_NAME: Record<FactorKey, string> = {
  modal: 'Kisaran modal',
  lokasi: 'Lokasi',
  keseriusan: 'Keseriusan',
  waktu: 'Waktu mulai',
  respons: 'Respons',
  sumber: 'Sumber prospek',
};

export const DEFAULT_POINTS: Points = {
  modal: { UNKNOWN: 0, UNDER_100M: 5, R100_250M: 10, R250_500M: 15, R500M_1B: 20, OVER_1B: 20 },
  lokasi: { OWNED: 20, RENTED: 12, NONE: 4, UNKNOWN: 0 },
  keseriusan: { HIGH: 20, MEDIUM: 10, LOW: 4, NOT_ASSESSED: 0 },
  waktu: { WITHIN_1M: 20, M1_3: 15, M3_6: 10, OVER_6M: 5, UNDECIDED: 0 },
  respons: { FAST: 20, SLOW: 10, NONE: 0, NOT_ASSESSED: 0 },
  sumber: { DIRECT: 0, AD: 0, VIDEO: 0, REFERRAL: 0 },
};

const isPoint = (v: unknown, max = MAX_POINTS): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What a stored value means, leniently: an option with no valid value falls back to its default,
 * so a half-written or older row never breaks the score. Reading only; saving uses parsePoints.
 */
export function readPoints(stored: unknown): Points {
  const out = structuredClone(DEFAULT_POINTS) as Points;
  if (!isObject(stored)) return out;
  for (const key of FACTOR_KEYS) {
    const row = stored[key];
    if (!isObject(row)) continue;
    const target = out[key] as Record<string, number>;
    for (const option of Object.keys(target)) if (isPoint(row[option], maxPoints(key))) target[option] = row[option];
  }
  return out;
}

/**
 * A table to be saved: every factor and every option present, each an integer 0 to its factor's maximum; otherwise null.
 * Extra keys are refused, and `sumber` must be present: a stale five-factor form must not silently reset the source points.
 * Older stored tables without `sumber` are read leniently by readPoints, never saved through here.
 */
export function parsePoints(value: unknown): Points | null {
  if (!isObject(value)) return null;
  const table = value;
  if (Object.keys(table).length !== FACTOR_KEYS.length) return null;
  for (const key of FACTOR_KEYS) {
    const row = table[key];
    const options = Object.keys(DEFAULT_POINTS[key]);
    if (!isObject(row) || Object.keys(row).length !== options.length) return null;
    if (!options.every((o) => isPoint(row[o], maxPoints(key)))) return null;
  }
  return table as Points;
}

export type ScoreInput = {
  capitalRange: CapitalRange;
  locationOwnership: LocationOwnership;
  seriousness: Seriousness;
  startPlan: StartPlan;
  responsiveness: Responsiveness;
  /** Absent = DIRECT (no attribution row). */
  sourceBand?: SourceBand;
};
export type Thresholds = { hotMin: number; warmMin: number };
/** One factor as stored in scoreFactors: what it was read from and its points (of 20). */
export type Factor = { key: FactorKey; input: string; points: number };
export type Score = { value: number; label: ScoreLabel; factors: Factor[] };

export function labelFor(value: number, t: Thresholds): ScoreLabel {
  return value >= t.hotMin ? 'HOT' : value >= t.warmMin ? 'WARM' : 'COLD';
}

export function computeScore(i: ScoreInput, t: Thresholds, points: Points = DEFAULT_POINTS): Score {
  const factors: Factor[] = [
    { key: 'modal', input: i.capitalRange, points: points.modal[i.capitalRange] },
    { key: 'lokasi', input: i.locationOwnership, points: points.lokasi[i.locationOwnership] },
    { key: 'keseriusan', input: i.seriousness, points: points.keseriusan[i.seriousness] },
    { key: 'waktu', input: i.startPlan, points: points.waktu[i.startPlan] },
    { key: 'respons', input: i.responsiveness, points: points.respons[i.responsiveness] },
  ];
  // AI-17b: only a source that earns points is a factor, so a score with 0 points looks exactly as before.
  const band = i.sourceBand ?? 'DIRECT';
  if (points.sumber[band] > 0) factors.push({ key: 'sumber', input: band, points: points.sumber[band] });
  const value = Math.min(100, factors.reduce((sum, f) => sum + f.points, 0));
  return { value, label: labelFor(value, t), factors };
}
