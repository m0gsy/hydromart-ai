/**
 * AI-21: which depots a supervisor should look at first. A transparent points rule, no LLM: it is
 * explainable to a supervisor and to HQ, and the owner retunes it by a PR (the constants below).
 * A missing input adds 0 and is listed in `missing`: the list never pretends to know.
 */
export const WEIGHTS = {
  hold: 100,
  overduePer: 12,
  overdueMax: 5,
  openPer: 3,
  openMax: 5,
  /** A depot not visited for longer than this many days starts to score. */
  staleAfterDays: 14,
  stalePerDay: 2,
  staleMax: 30,
  /** A depot never visited counts as this many days. */
  neverDays: 60,
  findingPer: 3,
  findingMax: 15,
  /** Points behind the month's elapsed share of target that count. */
  targetBehind: 20,
  target: 10,
  shortfall: 8,
} as const;

export const TOP = 10;

export type DepotInput = {
  depotId: string;
  name: string;
  /** V-03: null = not known. */
  followUps: { open: number; overdue: number } | null;
  /** V-02: days since the last completed visit; `null` = never visited, `undefined` = not known. */
  daysSince: number | null | undefined;
  /** V-04, last 30 days; null = not known. */
  findings30: number | null;
  /** AI-12a hold state: null = no event seen (unknown), never "not held". */
  hold: boolean | null;
  /** The month's elapsed share of target in points minus the depot's percent of target; null = not known. */
  targetBehind: number | null;
  /** U-04 shortfall of the last 7 days in rupiah; null = not known or not granted. */
  shortfall7: number | null;
};

export type ReasonCode = 'hold' | 'overdue' | 'open' | 'stale' | 'never' | 'findings' | 'target' | 'shortfall';
export type Reason = { code: ReasonCode; points: number; n?: number };
export type Ranked = { depotId: string; name: string; points: number; reasons: Reason[]; missing: string[] };

export function scoreDepot(d: DepotInput): Ranked {
  const reasons: Reason[] = [];
  const missing: string[] = [];
  const add = (code: ReasonCode, points: number, n?: number) => {
    if (points > 0) reasons.push({ code, points, ...(n === undefined ? {} : { n }) });
  };
  if (d.hold === null) missing.push('hold');
  else if (d.hold) add('hold', WEIGHTS.hold);
  if (d.followUps === null) missing.push('followUps');
  else {
    add('overdue', WEIGHTS.overduePer * Math.min(WEIGHTS.overdueMax, d.followUps.overdue), d.followUps.overdue);
    const notLate = Math.max(0, d.followUps.open - d.followUps.overdue);
    add('open', WEIGHTS.openPer * Math.min(WEIGHTS.openMax, notLate), notLate);
  }
  if (d.daysSince === undefined) missing.push('visit');
  else {
    const days = d.daysSince ?? WEIGHTS.neverDays;
    const over = Math.min(WEIGHTS.staleMax, WEIGHTS.stalePerDay * Math.max(0, days - WEIGHTS.staleAfterDays));
    add(d.daysSince === null ? 'never' : 'stale', over, days);
  }
  if (d.findings30 === null) missing.push('findings');
  else add('findings', WEIGHTS.findingPer * Math.min(WEIGHTS.findingMax / WEIGHTS.findingPer, d.findings30), d.findings30);
  if (d.targetBehind === null) missing.push('target');
  else if (d.targetBehind >= WEIGHTS.targetBehind) add('target', WEIGHTS.target, Math.round(d.targetBehind));
  if (d.shortfall7 === null) missing.push('shortfall');
  else if (d.shortfall7 > 0) add('shortfall', WEIGHTS.shortfall);
  reasons.sort((a, b) => b.points - a.points);
  return { depotId: d.depotId, name: d.name, points: reasons.reduce((s, r) => s + r.points, 0), reasons, missing };
}

/** The depots that score, highest first, ties by name (stable, locale-aware); at most TOP. */
export function rankDepots(inputs: readonly DepotInput[], top = TOP): Ranked[] {
  return inputs
    .map(scoreDepot)
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'id'))
    .slice(0, top);
}

/**
 * One reason in words. `n` is written by the caller, so the same sentence serves a page (the
 * number itself) and the LLM facts (a placeholder).
 */
export function reasonText(r: Reason, n: string): string {
  switch (r.code) {
    case 'hold':
      return 'penahanan mutu sedang aktif';
    case 'overdue':
      return `${n} tindak lanjut lewat tenggat`;
    case 'open':
      return `${n} tindak lanjut masih terbuka`;
    case 'stale':
      return `${n} hari sejak kunjungan terakhir`;
    case 'never':
      return 'belum pernah dikunjungi';
    case 'findings':
      return `${n} temuan dalam sebulan terakhir`;
    case 'target':
      return `omzet ${n} poin di belakang laju target`;
    case 'shortfall':
      return 'ada kekurangan setoran COD dalam seminggu terakhir';
  }
}

/** Does this reason carry a number that reasonText prints? */
export const hasNumber = (r: Reason): boolean => r.n !== undefined && !['hold', 'never', 'shortfall'].includes(r.code);

const CHECK: Partial<Record<ReasonCode, string>> = {
  overdue: 'Tanyakan hasil tindak lanjut ke Kepala depot',
  stale: 'Jadwalkan kunjungan minggu ini',
  never: 'Jadwalkan kunjungan minggu ini',
  hold: 'Cek status penahanan mutu dan SOP',
  shortfall: 'Cocokkan setoran kas COD',
};

/** The checklist of a ranked depot: a fixed table keyed by its reasons, each item once. */
export const checklist = (r: Ranked): string[] => [...new Set(r.reasons.flatMap((x) => CHECK[x.code] ?? []))];
