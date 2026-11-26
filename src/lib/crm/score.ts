// AI-13c (owner decision D7): the lead score. Deterministic, no LLM: five factors worth up to 20
// points each, score = their sum, 0 to 100. The points of every option are editable per legal
// entity (lead_score_settings.points, by whoever holds prospectSettings); an entity with no row,
// or a row with no value for an option, uses DEFAULT_POINTS. The label comes from the thresholds
// of the prospect's legal entity: Hot at hotMin and above, Warm at warmMin and above, else Cold.
import type { CapitalRange, LocationOwnership, Responsiveness, ScoreLabel, Seriousness, StartPlan } from '@/generated/prisma/client';

export type FactorKey = 'modal' | 'lokasi' | 'keseriusan' | 'waktu' | 'respons';
export type Points = {
  modal: Record<CapitalRange, number>;
  lokasi: Record<LocationOwnership, number>;
  keseriusan: Record<Seriousness, number>;
  waktu: Record<StartPlan, number>;
  respons: Record<Responsiveness, number>;
};

export const MAX_POINTS = 20;
export const FACTOR_KEYS: FactorKey[] = ['modal', 'lokasi', 'keseriusan', 'waktu', 'respons'];
export const FACTOR_NAME: Record<FactorKey, string> = {
  modal: 'Kisaran modal',
  lokasi: 'Lokasi',
  keseriusan: 'Keseriusan',
  waktu: 'Waktu mulai',
  respons: 'Respons',
};

export const DEFAULT_POINTS: Points = {
  modal: { UNKNOWN: 0, UNDER_100M: 5, R100_250M: 10, R250_500M: 15, R500M_1B: 20, OVER_1B: 20 },
  lokasi: { OWNED: 20, RENTED: 12, NONE: 4, UNKNOWN: 0 },
  keseriusan: { HIGH: 20, MEDIUM: 10, LOW: 4, NOT_ASSESSED: 0 },
  waktu: { WITHIN_1M: 20, M1_3: 15, M3_6: 10, OVER_6M: 5, UNDECIDED: 0 },
  respons: { FAST: 20, SLOW: 10, NONE: 0, NOT_ASSESSED: 0 },
};

const isPoint = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_POINTS;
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
    for (const option of Object.keys(target)) if (isPoint(row[option])) target[option] = row[option];
  }
  return out;
}

/** A table to be saved: every factor and every option present, each an integer 0 to 20; otherwise null. Extra keys are refused too. */
export function parsePoints(value: unknown): Points | null {
  if (!isObject(value) || Object.keys(value).length !== FACTOR_KEYS.length) return null;
  for (const key of FACTOR_KEYS) {
    const row = value[key];
    const options = Object.keys(DEFAULT_POINTS[key]);
    if (!isObject(row) || Object.keys(row).length !== options.length) return null;
    if (!options.every((o) => isPoint(row[o]))) return null;
  }
  return value as Points;
}

export type ScoreInput = {
  capitalRange: CapitalRange;
  locationOwnership: LocationOwnership;
  seriousness: Seriousness;
  startPlan: StartPlan;
  responsiveness: Responsiveness;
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
  const value = factors.reduce((sum, f) => sum + f.points, 0);
  return { value, label: labelFor(value, t), factors };
}
