// AREA-5: the corrected potential, pure (no I/O, no Date, no rounding: only display rounds).
// Every figure comes from the Assumptions of one version and the market rows passed in.
// Units: usaha = businesses, rt = households, galon/bln, Rp/bln.
import { competitorFactor, type Assumptions } from './assumptions';

/** One market row, level-agnostic: the businesses with a phone number of one category. */
export type B2bRow = { category: string; withPhone: number };
export type B2bLine = {
  category: string;
  /** usaha: withPhone x qualifiedShare */
  prospek: number;
  /** usaha: prospek x conversion */
  pelanggan: number;
  /** galon/bln before the capacity cap */
  volumeTanpaBatas: number;
  /** galon/bln after the cap */
  volume: number;
  /** Rp/bln */
  omzet: number;
  /** Rp/bln; may be negative, never floored */
  margin: number;
};

const WEEKS = (a: Assumptions) => a.num('weeksPerMonth');

export function b2bLine(a: Assumptions, row: B2bRow, opts: { rampMonth?: number; capFactor?: number } = {}): B2bLine {
  const s = `cat:${row.category}`;
  const prospek = row.withPhone * a.num('qualifiedShare', s);
  const pelanggan = prospek * a.num('conversion', s);
  const volumeTanpaBatas = pelanggan * a.rampAt(opts.rampMonth ?? 6) * (1 - a.num('churnShare', s)) * a.num('gallonsPerWeek', s) * WEEKS(a);
  const volume = volumeTanpaBatas * (opts.capFactor ?? 1);
  const price = a.priceFor(row.category);
  return { category: row.category, prospek, pelanggan, volumeTanpaBatas, volume, omzet: volume * price, margin: volume * (price - a.num('hppIdr') - a.num('variableCostIdr')) };
}

/** 1 while the demand fits the capacity, else capacity / demand. */
export const capFactor = (total: number, capacity: number): number => (total <= 0 ? 1 : Math.min(1, capacity / total));

export type DepotPotential = {
  /** null: the businesses no depot serves (no cap, no fixed cost) */
  code: string | null;
  lines: B2bLine[];
  volumeTanpaBatas: number;
  factor: number;
  volume: number;
  omzet: number;
  margin: number;
  /** Rp/bln, shown apart */
  fixedCost: number;
  marginAfterFixed: number;
  /** galon/bln; Infinity without a depot */
  capacity: number;
};

const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);

/** The rows of one depot (rows of one category are summed first); code null = no depot, no cap. */
export function depotPotential(a: Assumptions, code: string | null, rows: B2bRow[], rampMonth?: number): DepotPotential {
  const merged = new Map<string, number>();
  for (const r of rows) merged.set(r.category, (merged.get(r.category) ?? 0) + r.withPhone);
  const input = [...merged].map(([category, withPhone]) => ({ category, withPhone }));
  const free = input.map((r) => b2bLine(a, r, { rampMonth }));
  const volumeTanpaBatas = sum(free.map((l) => l.volumeTanpaBatas));
  const capacity = code === null ? Infinity : a.depotCapacity(code);
  const factor = capFactor(volumeTanpaBatas, capacity);
  const lines = input.map((r) => b2bLine(a, r, { rampMonth, capFactor: factor }));
  const margin = sum(lines.map((l) => l.margin));
  const fixedCost = code === null ? 0 : a.depotFixedCost(code);
  return { code, lines, volumeTanpaBatas, factor, volume: sum(lines.map((l) => l.volume)), omzet: sum(lines.map((l) => l.omzet)), margin, fixedCost, marginAfterFixed: margin - fixedCost, capacity };
}

export type B2cResult = {
  households: number | null;
  refillShare: number | null;
  competitors: number;
  factor: number | null;
  /** rumah tangga */
  potensiRt: number | null;
  /** galon/bln */
  potensiGalon: number | null;
  aktual: number | null;
  celahRt: number | null;
  celahGalon: number | null;
  omzet: number | null;
  margin: number | null;
  /** why the potential is empty: BPS households missing, or no refill share for the province */
  reason: 'bps' | 'provinsi' | null;
};

export function b2cLine(a: Assumptions, kecamatanCode: string, competitors: number, aktual: number | null): B2cResult {
  const households = a.households(kecamatanCode);
  const refillShare = a.refillShare(kecamatanCode);
  const empty: B2cResult = { households, refillShare, competitors, factor: null, potensiRt: null, potensiGalon: null, aktual, celahRt: null, celahGalon: null, omzet: null, margin: null, reason: null };
  if (households === null) return { ...empty, reason: 'bps' };
  if (refillShare === null) return { ...empty, reason: 'provinsi' };
  const factor = competitorFactor(competitors, a.num('competitorCutEach'), a.num('competitorCutMax'));
  const potensiRt = households * refillShare * a.num('b2cConversion') * factor;
  const perRt = a.num('householdGallonsPerWeek') * WEEKS(a);
  const potensiGalon = potensiRt * perRt;
  if (aktual === null) return { ...empty, factor, potensiRt, potensiGalon };
  const celahRt = Math.max(0, potensiRt - aktual);
  const celahGalon = celahRt * perRt;
  const price = a.num('priceIdr', 'seg:DEPOT');
  return { ...empty, factor, potensiRt, potensiGalon, celahRt, celahGalon, omzet: celahGalon * price, margin: celahGalon * (price - a.num('hppIdr') - a.num('variableCostIdr')) };
}
