// AI-16: the business simulation of one depot (Paket Owner) or N identical depots (Paket Grup).
// Pure: no I/O, no clock, no LLM. Every number comes from the parameter rows (the AREA-4
// assumptions in force) and the run inputs. Rounding happens only when a month line is written.
import { KEY_BY_NAME, percentOf, type Assumptions, type Source } from '@/lib/area/assumptions';

export const HORIZON = 36;
export const SCENARIOS = ['pesimis', 'dasar', 'optimis'] as const;
export type Scenario = (typeof SCENARIOS)[number];
export type Package = 'OWNER' | 'GROUP';

/** Keys whose value the registered prospectus states. Empty until AI-15 and the legal opinion exist: do not add keys in AI-16. */
export const PROSPECTUS_BACKED: readonly string[] = [];
export const HEADER = 'Simulasi, bukan jaminan. Angka di bawah memakai asumsi dan bisa berbeda dari hasil usaha sebenarnya.';
export const HQ_SOURCE = 'asumsi HQ, bukan bagian prospektus';

/** The keys and scopes a run reads, in the order the table shows them. */
const USED: readonly (readonly [string, string])[] = [
  ['simGallonsPerDay', 'all'], ['simInvestOwnerIdr', 'all'], ['simInvestGroupPerDepotIdr', 'all'], ['simGroupDepots', 'all'],
  ['simRoyaltyPct', 'all'], ['simFeeMonthlyIdr', 'all'], ['simVolMultPesimis', 'all'], ['simVolMultOptimis', 'all'],
  ['priceIdr', 'seg:GROSIR'], ['priceIdr', 'seg:AGEN'], ['priceIdr', 'seg:DEPOT'],
  ['hppIdr', 'all'], ['variableCostIdr', 'all'], ['fixedCostIdr', 'all'], ['capacityGallons', 'all'], ['weeksPerMonth', 'all'],
  ...[1, 2, 3, 4, 5, 6].map((n) => ['ramp', `ramp:${n}`] as const),
];

export type ParamRow = {
  key: string;
  scope: string;
  label: string;
  unit: string;
  value: number;
  /** The AREA-4 source of the value. */
  areaSource: Source;
  /** The text on the table: "asumsi HQ, bukan bagian prospektus" unless the prospectus states the key. */
  source: string;
};

const rowLabel = (key: string, scope: string): string => {
  if (scope.startsWith('seg:')) return `Harga ${scope.slice(4).toLowerCase()} per galon`;
  if (scope.startsWith('ramp:')) return `Volume bulan ke-${scope.slice(5)}${scope === 'ramp:6' ? ' dan seterusnya' : ''} (bagian dari volume stabil)`;
  return KEY_BY_NAME.get(key)?.label ?? key;
};

/** The value as a person reads it: percent keys in percent. */
export const shown = (row: Pick<ParamRow, 'key' | 'value'>): number => (KEY_BY_NAME.get(row.key)?.percent ? percentOf(row.value) : row.value);

const fmt = (n: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(n);

/** The sentence under the royalty and fee rows and on the print view; the live values, not hard-coded ones. */
export function royaltyNote(rows: readonly ParamRow[]): string {
  const pct = rows.find((r) => r.key === 'simRoyaltyPct')?.value ?? 0;
  const fee = rows.find((r) => r.key === 'simFeeMonthlyIdr')?.value ?? 0;
  const feeText = fee > 0 ? `biaya tetap Rp${fmt(fee)} per bulan per depot` : 'tanpa biaya tetap bulanan';
  return `Asumsi HQ sementara, bukan bagian prospektus: royalti ${fmt(percentOf(pct))}% dari omzet, ${feeText}. Diganti dengan angka prospektus terdaftar.`;
}

/** Every parameter a run reads, with where it came from. `handoverLabel` is the ACTIVE handover's version, or null. */
export function parameterRows(a: Assumptions, handoverLabel: string | null, backed: readonly string[] = PROSPECTUS_BACKED): ParamRow[] {
  const rows = USED.map(([key, scope]): ParamRow => {
    const got = a.get(key, scope);
    const stated = handoverLabel !== null && backed.includes(key);
    return {
      key,
      scope,
      label: rowLabel(key, scope),
      unit: scope.startsWith('ramp:') ? '%' : (KEY_BY_NAME.get(key)?.unit ?? ''),
      value: typeof got?.value === 'number' ? got.value : Number.NaN,
      areaSource: got?.source ?? 'ASSUMED',
      source: stated ? `prospektus versi ${handoverLabel}` : HQ_SOURCE,
    };
  });
  const note = royaltyNote(rows);
  return rows.map((r) => ((r.key === 'simRoyaltyPct' || r.key === 'simFeeMonthlyIdr') && r.source === HQ_SOURCE ? { ...r, source: note } : r));
}

const P = (rows: readonly ParamRow[], key: string, scope = 'all'): number => rows.find((r) => r.key === key && r.scope === scope)?.value ?? Number.NaN;

export type RunInput = {
  package: Package;
  gallonsPerDay: number;
  shareGrosir: number;
  shareAgen: number;
  shareDepot: number;
  /** A total (all depots) that replaces the package's HQ figure; null = the HQ figure. */
  investmentIdr: number | null;
};

const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
const inRange = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;

/** A reason in Indonesian when the inputs are not valid, else null. */
export function invalidReason(i: RunInput): string | null {
  if (i.package !== 'OWNER' && i.package !== 'GROUP') return 'paket harus Owner atau Grup';
  if (!inRange(i.gallonsPerDay, 10, 2000)) return 'galon per hari harus 10 sampai 2.000';
  const shares = [i.shareGrosir, i.shareAgen, i.shareDepot];
  if (!shares.every((s) => whole(s) && s >= 0 && s <= 100) || shares.reduce((a, b) => a + b, 0) !== 100) return 'bauran penjualan harus bilangan bulat dan berjumlah 100';
  if (i.investmentIdr !== null && !inRange(i.investmentIdr, 1e6, 5e10)) return 'modal awal harus Rp1.000.000 sampai Rp50.000.000.000';
  return null;
}

export type Month = { t: number; volGallons: number; omzet: number; royalty: number; net: number; cumulative: number };
export type ScenarioResult = {
  volumeMultiplier: number;
  bepMonth: number | null;
  paybackMonth: number | null;
  monthly: Month[];
  /** Month 12, the first month after the ramp. */
  stableMonthly: Month;
  /** True when the depot's capacity, not demand, holds the stable volume. */
  capped: boolean;
};
export type SimResult = {
  package: Package;
  depotCount: number;
  investmentIdr: number;
  investmentOverridden: boolean;
  avgPriceIdr: number;
  capacityGallons: number;
  scenarios: Record<Scenario, ScenarioResult>;
};

// ponytail: Paket Grup = identical depots, no shared HQ cost, no staggered openings; add an opening schedule if Sales asks.
function scenario(rows: readonly ParamRow[], i: RunInput, multiplier: number, depotCount: number, investment: number, avgPrice: number): ScenarioResult {
  const days = P(rows, 'weeksPerMonth') * 7;
  const stable = i.gallonsPerDay * days * multiplier;
  const capacity = P(rows, 'capacityGallons');
  const margin = avgPrice - P(rows, 'hppIdr') - P(rows, 'variableCostIdr');
  const monthly: Month[] = [];
  let cumulative = -investment;
  for (let t = 1; t <= HORIZON; t++) {
    const vol = Math.min(capacity, stable * P(rows, 'ramp', `ramp:${Math.min(6, t)}`));
    const omzet = vol * avgPrice;
    const royalty = omzet * P(rows, 'simRoyaltyPct') + P(rows, 'simFeeMonthlyIdr');
    const net = Math.round((vol * margin - P(rows, 'fixedCostIdr') - royalty) * depotCount);
    cumulative += net;
    monthly.push({ t, volGallons: Math.round(vol * depotCount), omzet: Math.round(omzet * depotCount), royalty: Math.round(royalty * depotCount), net, cumulative });
  }
  return {
    volumeMultiplier: multiplier,
    bepMonth: monthly.find((m) => m.net >= 0)?.t ?? null,
    paybackMonth: monthly.find((m) => m.cumulative >= 0)?.t ?? null,
    monthly,
    stableMonthly: monthly[11] as Month,
    capped: capacity < stable,
  };
}

export type Run = { ok: true; result: SimResult } | { ok: false; error: 'INVALID'; reason: string };

/** The whole simulation for the parameter rows and one run's inputs. */
export function simulate(rows: readonly ParamRow[], i: RunInput): Run {
  const reason = invalidReason(i);
  if (reason) return { ok: false, error: 'INVALID', reason };
  if (rows.some((r) => !Number.isFinite(r.value))) return { ok: false, error: 'INVALID', reason: 'parameter simulasi belum lengkap' };
  const depotCount = i.package === 'OWNER' ? 1 : P(rows, 'simGroupDepots');
  const hq = i.package === 'OWNER' ? P(rows, 'simInvestOwnerIdr') : P(rows, 'simInvestGroupPerDepotIdr') * depotCount;
  const investment = i.investmentIdr ?? hq;
  const avgPrice = (i.shareGrosir * P(rows, 'priceIdr', 'seg:GROSIR') + i.shareAgen * P(rows, 'priceIdr', 'seg:AGEN') + i.shareDepot * P(rows, 'priceIdr', 'seg:DEPOT')) / 100;
  const mult = { pesimis: P(rows, 'simVolMultPesimis'), dasar: 1, optimis: P(rows, 'simVolMultOptimis') };
  const out = Object.fromEntries(SCENARIOS.map((s) => [s, scenario(rows, i, mult[s], depotCount, investment, avgPrice)])) as Record<Scenario, ScenarioResult>;
  return {
    ok: true,
    result: { package: i.package, depotCount, investmentIdr: investment, investmentOverridden: i.investmentIdr !== null, avgPriceIdr: avgPrice, capacityGallons: P(rows, 'capacityGallons'), scenarios: out },
  };
}

/** The sentences a screen must show with a result: the header and one source text per parameter row. */
export const labelsFor = (rows: readonly ParamRow[]): { header: string; sources: { key: string; scope: string; source: string }[] } => ({
  header: HEADER,
  sources: rows.map((r) => ({ key: r.key, scope: r.scope, source: r.source })),
});

/** The defaults a form starts from. */
export const defaultInput = (rows: readonly ParamRow[]): RunInput => ({ package: 'OWNER', gallonsPerDay: P(rows, 'simGallonsPerDay'), shareGrosir: 0, shareAgen: 0, shareDepot: 100, investmentIdr: null });

/** The compact form of a scenario that a saved run keeps (the months are recomputed from inputs and parameters). */
export const summaryOf = (s: ScenarioResult) => ({
  bepMonth: s.bepMonth,
  paybackMonth: s.paybackMonth,
  stable: { volGallons: s.stableMonthly.volGallons, omzet: s.stableMonthly.omzet, net: s.stableMonthly.net },
  capped: s.capped,
});

/** The run inputs from a form or query (`get` gives the raw text). A missing field takes the fallback; text that is not a number becomes NaN, which `invalidReason` refuses. */
export function parseRunInput(get: (name: string) => string | undefined, fallback: RunInput): RunInput {
  const field = (name: string) => get(name)?.trim() ?? '';
  const number = (name: string, dflt: number) => {
    const v = field(name).replace(',', '.');
    return v === '' ? dflt : /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : Number.NaN;
  };
  const invest = field('investmentIdr').replace(/^Rp/i, '').replace(/[.\s]/g, '');
  const pkg = field('package');
  return {
    package: pkg === 'GROUP' ? 'GROUP' : pkg === 'OWNER' || pkg === '' ? 'OWNER' : ('?' as Package),
    gallonsPerDay: number('gallonsPerDay', fallback.gallonsPerDay),
    shareGrosir: number('shareGrosir', fallback.shareGrosir),
    shareAgen: number('shareAgen', fallback.shareAgen),
    shareDepot: number('shareDepot', fallback.shareDepot),
    investmentIdr: invest === '' ? null : /^\d+$/.test(invest) ? Number(invest) : Number.NaN,
  };
}
