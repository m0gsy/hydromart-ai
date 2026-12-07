// AREA-4: every price, cost and volume input of the market model, with the code defaults (all
// flagged ASSUMED until a person types or surveys a value) and the typed accessors AREA-5 reads.
// The formulas are AREA-5's; this file only owns the inputs. Percent-like keys are stored 0..1
// and shown and edited as percent. A key added later needs no migration: a version that lacks it
// falls back to the default here.
import { B2B_IDS, CATEGORIES } from './categories';
import { DEPOT_CODE } from './depot-code';

export type Source = 'ASSUMED' | 'TYPED' | 'SURVEY';
export type Segment = 'GROSIR' | 'AGEN' | 'DEPOT';
export const SEGMENTS: readonly Segment[] = ['GROSIR', 'AGEN', 'DEPOT'];
export type Group = 'volume' | 'harga' | 'biaya' | 'b2c' | 'pesaing' | 'simulasi';
export const GROUP_TITLE: Record<Group, string> = {
  volume: 'Volume per kategori',
  harga: 'Harga efektif',
  biaya: 'Biaya dan kapasitas',
  b2c: 'Rumah tangga (B2C)',
  pesaing: 'Pesaing',
  simulasi: 'Simulasi usaha depot',
};

export type KeyDef = {
  key: string;
  label: string;
  unit: string;
  group: Group;
  /** Stored 0..1, shown and edited as percent. */
  percent?: boolean;
  min: number;
  max: number;
  /** A text value from this list instead of a number. */
  options?: readonly string[];
  /** The scopes the form lists as rows; the scope check accepts more (depot:, kec:, prov:). */
  rows: readonly string[];
  scope: RegExp;
  defaults: Readonly<Record<string, number | string>>;
};

const cat = (v: (id: string) => number | string, ids: readonly string[] = B2B_IDS) => Object.fromEntries(ids.map((id) => [`cat:${id}`, v(id)]));
const GALLONS: Record<string, number> = {
  kos: 10, sekolah: 12, pesantren: 30, tempat_ibadah: 6, klinik: 8, bengkel: 4, salon: 3, kebugaran: 8,
  rumah_makan: 10, kantor_ruko: 5, laundry: 4, penginapan: 15, pabrik_gudang: 20,
};
const CAT_SCOPE = new RegExp(`^(?:all|cat:(?:${B2B_IDS.join('|')}))$`);
const ALL = /^all$/;
const ALL_OR_DEPOT = new RegExp(`^(?:all|depot:${DEPOT_CODE})$`);

export const ASSUMPTION_KEYS: readonly KeyDef[] = [
  { key: 'qualifiedShare', label: 'Prospek berkualitas (dari yang punya nomor telepon)', unit: '%', group: 'volume', percent: true, min: 0, max: 1, rows: B2B_IDS.map((id) => `cat:${id}`), scope: CAT_SCOPE, defaults: cat(() => 0.6) },
  { key: 'conversion', label: 'Konversi', unit: '%', group: 'volume', percent: true, min: 0, max: 1, rows: B2B_IDS.map((id) => `cat:${id}`), scope: CAT_SCOPE, defaults: cat(() => 0.1) },
  { key: 'churnShare', label: 'Berhenti (hilang saat stabil)', unit: '%', group: 'volume', percent: true, min: 0, max: 1, rows: B2B_IDS.map((id) => `cat:${id}`), scope: CAT_SCOPE, defaults: cat(() => 0.2) },
  { key: 'gallonsPerWeek', label: 'Galon per minggu per pelanggan', unit: 'galon/minggu', group: 'volume', min: 0.5, max: 500, rows: B2B_IDS.map((id) => `cat:${id}`), scope: CAT_SCOPE, defaults: cat((id) => GALLONS[id] as number) },
  { key: 'ramp', label: 'Kenaikan bertahap (bagian dari volume stabil di bulan ke-n)', unit: '%', group: 'volume', percent: true, min: 0, max: 1, rows: [1, 2, 3, 4, 5, 6].map((n) => `ramp:${n}`), scope: /^ramp:[1-6]$/, defaults: { 'ramp:1': 0.25, 'ramp:2': 0.5, 'ramp:3': 0.75, 'ramp:4': 1, 'ramp:5': 1, 'ramp:6': 1 } },
  { key: 'weeksPerMonth', label: 'Minggu per bulan', unit: 'minggu', group: 'volume', min: 4, max: 4.5, rows: ['all'], scope: ALL, defaults: { all: 4.33 } },
  {
    key: 'segment', label: 'Harga yang dipakai kategori ini', unit: 'segmen', group: 'harga', min: 0, max: 0, options: SEGMENTS,
    rows: [...B2B_IDS, 'agen_galon'].map((id) => `cat:${id}`), scope: new RegExp(`^(?:all|cat:(?:${[...B2B_IDS, 'agen_galon'].join('|')}))$`),
    defaults: { ...cat(() => 'GROSIR'), 'cat:agen_galon': 'AGEN' },
  },
  { key: 'priceIdr', label: 'Harga efektif per galon', unit: 'Rp/galon', group: 'harga', min: 500, max: 100_000, rows: ['seg:GROSIR', 'seg:AGEN', 'seg:DEPOT'], scope: /^seg:(?:GROSIR|AGEN|DEPOT)$/, defaults: { 'seg:GROSIR': 6000, 'seg:AGEN': 5000, 'seg:DEPOT': 7000 } },
  { key: 'hppIdr', label: 'HPP per galon', unit: 'Rp/galon', group: 'biaya', min: 0, max: 100_000, rows: ['all'], scope: ALL, defaults: { all: 2500 } },
  { key: 'variableCostIdr', label: 'Biaya variabel per galon', unit: 'Rp/galon', group: 'biaya', min: 0, max: 100_000, rows: ['all'], scope: ALL, defaults: { all: 1000 } },
  { key: 'fixedCostIdr', label: 'Biaya tetap per depot', unit: 'Rp/bulan/depot', group: 'biaya', min: 0, max: 1e9, rows: ['all'], scope: ALL_OR_DEPOT, defaults: { all: 12_000_000 } },
  { key: 'capacityGallons', label: 'Kapasitas depot', unit: 'galon/bulan/depot', group: 'biaya', min: 100, max: 1e6, rows: ['all'], scope: ALL_OR_DEPOT, defaults: { all: 8000 } },
  { key: 'households', label: 'Rumah tangga per kecamatan (BPS)', unit: 'rumah tangga', group: 'b2c', min: 1, max: 2_000_000, rows: [], scope: /^kec:\d{7}$/, defaults: {} },
  { key: 'refillShare', label: 'Pangsa air isi ulang per provinsi', unit: '%', group: 'b2c', percent: true, min: 0, max: 1, rows: ['prov:31', 'prov:32', 'prov:36'], scope: /^prov:\d{2}$/, defaults: { 'prov:31': 0.3, 'prov:32': 0.3, 'prov:36': 0.3 } },
  { key: 'householdGallonsPerWeek', label: 'Galon per rumah tangga per minggu', unit: 'galon/minggu', group: 'b2c', min: 0.5, max: 50, rows: ['all'], scope: ALL, defaults: { all: 2.5 } },
  { key: 'b2cConversion', label: 'Bagian potensi B2C yang berhasil digaet', unit: '%', group: 'b2c', percent: true, min: 0, max: 1, rows: ['all'], scope: ALL, defaults: { all: 0.05 } },
  { key: 'competitorCutEach', label: 'Potensi berkurang tiap depot air pesaing', unit: '%', group: 'pesaing', percent: true, min: 0, max: 0.5, rows: ['all'], scope: ALL, defaults: { all: 0.02 } },
  { key: 'competitorCutMax', label: 'Batas pengurangan oleh pesaing', unit: '%', group: 'pesaing', percent: true, min: 0, max: 1, rows: ['all'], scope: ALL, defaults: { all: 0.6 } },
  // AI-16: the business simulation's inputs. placeholder, HQ replaces via Data pasar. Scope `all` only (the DB CHECK allows no other).
  { key: 'simGallonsPerDay', label: 'Simulasi: galon per hari per depot (stabil)', unit: 'galon/hari', group: 'simulasi', min: 10, max: 2000, rows: ['all'], scope: ALL, defaults: { all: 200 } },
  { key: 'simInvestOwnerIdr', label: 'Simulasi: modal awal Paket Owner (satu depot)', unit: 'Rp', group: 'simulasi', min: 1e6, max: 5e10, rows: ['all'], scope: ALL, defaults: { all: 150_000_000 } },
  { key: 'simInvestGroupPerDepotIdr', label: 'Simulasi: modal awal Paket Grup per depot', unit: 'Rp/depot', group: 'simulasi', min: 1e6, max: 5e10, rows: ['all'], scope: ALL, defaults: { all: 120_000_000 } },
  { key: 'simGroupDepots', label: 'Simulasi: jumlah depot Paket Grup', unit: 'depot', group: 'simulasi', min: 2, max: 20, rows: ['all'], scope: ALL, defaults: { all: 3 } },
  { key: 'simRoyaltyPct', label: 'Simulasi: royalti (bagian omzet per bulan)', unit: '%', group: 'simulasi', percent: true, min: 0, max: 1, rows: ['all'], scope: ALL, defaults: { all: 0.05 } },
  { key: 'simFeeMonthlyIdr', label: 'Simulasi: biaya tetap bulanan ke HQ per depot', unit: 'Rp/bulan/depot', group: 'simulasi', min: 0, max: 1e9, rows: ['all'], scope: ALL, defaults: { all: 0 } },
  { key: 'simVolMultPesimis', label: 'Simulasi: pengali volume skenario pesimis', unit: 'x', group: 'simulasi', min: 0.1, max: 1, rows: ['all'], scope: ALL, defaults: { all: 0.7 } },
  { key: 'simVolMultOptimis', label: 'Simulasi: pengali volume skenario optimis', unit: 'x', group: 'simulasi', min: 1, max: 3, rows: ['all'], scope: ALL, defaults: { all: 1.2 } },
];

export const KEY_BY_NAME: ReadonlyMap<string, KeyDef> = new Map(ASSUMPTION_KEYS.map((d) => [d.key, d]));
export const isScopeOf = (key: string, scope: string): boolean => KEY_BY_NAME.get(key)?.scope.test(scope) ?? false;

export type Entry = { key: string; scope: string; num: number | null; text: string | null; source: Source };
export const entryId = (key: string, scope: string) => `${key}|${scope}`;

/** Every code default, as the entries a never-saved database answers with. */
export function defaultEntries(): Entry[] {
  return ASSUMPTION_KEYS.flatMap((d) =>
    Object.entries(d.defaults).map(([scope, v]): Entry => ({ key: d.key, scope, num: typeof v === 'number' ? v : null, text: typeof v === 'string' ? v : null, source: 'ASSUMED' })),
  );
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
/** 33,33 (percent) into 0.3333, which is what is stored. */
export const fractionOf = (percent: number): number => round4(percent / 100);
/** 0.3333 into 33.33 (percent) for display. */
export const percentOf = (fraction: number): number => Math.round(fraction * 1e4) / 100;
export const roundValue = round4;

/** The label shown for a bound: percent keys in percent, the rest as they are. */
export const shownBound = (d: KeyDef, v: number): string => String(d.percent ? percentOf(v) : v).replace('.', ',');

/** A typed number (comma or point) or null when it is not a number. */
export function readNumber(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  return /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : null;
}

export type Raw = { num: number | null; text: string | null };
/** One posted value turned into the stored one, or 'range' when it is outside the key's bounds or not of its kind. */
export function readValue(def: KeyDef, raw: string): Raw | 'range' {
  const t = raw.trim();
  if (def.options) return def.options.includes(t) ? { num: null, text: t } : 'range';
  const n = readNumber(t);
  if (n === null) return 'range';
  const v = def.percent ? fractionOf(n) : round4(n);
  return v >= def.min && v <= def.max ? { num: v, text: null } : 'range';
}

/** The ramp must never fall from one month to the next. */
export function rampHolds(entries: readonly Entry[]): boolean {
  const ramp = [1, 2, 3, 4, 5, 6].map((n) => entries.find((e) => e.key === 'ramp' && e.scope === `ramp:${n}`)?.num ?? null);
  return ramp.every((v, i) => v === null || ramp.slice(0, i).every((p) => p === null || p <= v));
}

/** AREA-5's competitor term: each competitor cuts `each`, up to `max`. Kept here so the two inputs and their use are tested together. */
export const competitorFactor = (competitors: number, each: number, max: number): number => 1 - Math.min(max, Math.max(0, competitors) * each);

export type Assumptions = {
  version: number | null;
  effectiveFrom: string | null;
  /** The value and where it came from; null when no version and no default holds this key and scope. */
  get: (key: string, scope?: string) => { value: number | string; source: Source } | null;
  num: (key: string, scope?: string) => number;
  rampAt: (monthSinceStart: number) => number;
  segmentOf: (category: string) => Segment;
  priceFor: (category: string) => number;
  depotCapacity: (depotCode: string) => number;
  depotFixedCost: (depotCode: string) => number;
  /** null while BPS households are not filled in: "data BPS belum diisi", never zero. */
  households: (kecamatanCode: string) => number | null;
  /** null for a province nobody typed a share for. */
  refillShare: (kecamatanCode: string) => number | null;
  /** True while any value in force is still a code default nobody confirmed. */
  isPlaceholder: boolean;
};

const DEFAULTS = new Map(defaultEntries().map((e) => [entryId(e.key, e.scope), e]));

/** The accessors over the entries of one version (or none): the lookup is exact scope, then `all`, then the code default. */
export function buildAssumptions(version: number | null, effectiveFrom: string | null, stored: readonly Entry[]): Assumptions {
  const have = new Map(stored.map((e) => [entryId(e.key, e.scope), e]));
  const find = (key: string, scope: string): Entry | null =>
    have.get(entryId(key, scope)) ?? (scope === 'all' ? null : (have.get(entryId(key, 'all')) ?? null)) ?? DEFAULTS.get(entryId(key, scope)) ?? DEFAULTS.get(entryId(key, 'all')) ?? null;
  const get: Assumptions['get'] = (key, scope = 'all') => {
    const e = find(key, scope);
    const value = e?.num ?? e?.text;
    return e && value !== null && value !== undefined ? { value, source: e.source } : null;
  };
  const num = (key: string, scope = 'all') => {
    const v = get(key, scope)?.value;
    if (typeof v !== 'number') throw new Error(`no number for assumption ${key} (${scope})`);
    return v;
  };
  const optional = (key: string, scope: string) => {
    const e = have.get(entryId(key, scope)) ?? DEFAULTS.get(entryId(key, scope));
    return e?.num ?? null;
  };
  const segmentOf = (category: string): Segment => {
    const v = get('segment', `cat:${category}`)?.value;
    if (v === 'GROSIR' || v === 'AGEN' || v === 'DEPOT') return v;
    return CATEGORIES.find((c) => c.id === category)?.kind === 'reseller' ? 'AGEN' : 'GROSIR';
  };
  const values = [...DEFAULTS.values()].map((d) => have.get(entryId(d.key, d.scope)) ?? d);
  return {
    version,
    effectiveFrom,
    get,
    num,
    rampAt: (n) => num('ramp', `ramp:${Math.min(6, Math.max(1, Math.floor(n)))}`),
    segmentOf,
    priceFor: (category) => num('priceIdr', `seg:${segmentOf(category)}`),
    depotCapacity: (code) => num('capacityGallons', `depot:${code}`),
    depotFixedCost: (code) => num('fixedCostIdr', `depot:${code}`),
    households: (code) => optional('households', `kec:${code}`),
    refillShare: (code) => optional('refillShare', `prov:${code.slice(0, 2)}`),
    isPlaceholder: values.some((e) => e.source === 'ASSUMED') || stored.some((e) => e.source === 'ASSUMED'),
  };
}
