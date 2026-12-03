// AK-4c: what the Calon mitra board shows (Desain Akrab pages 14 and 15): the reads, each through
// withLegalEntities, and the pure builders that turn a row into the words of a card. Names and phone
// numbers are read here only for a person with full CRM access; the page never calls these for an
// aggregate reader.
import type { Prisma, PrismaClient, ProspectSource, ProspectStage, ScoreLabel, SourceBand, AttrChannel } from '@/generated/prisma/client';
import { FORM_QUEUE_ACCOUNT, isQueue } from '@/lib/leads/queue';
import { SLA_SOURCES, REMIND_MINUTES, workingMinutesBetween } from '@/lib/leads/sla';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, dayLabel, dayMonth, longDate, wibClock, wibDate } from '@/lib/read/format';

import { advise } from './advice';
import { monthCosts, perLeadLine } from './cost';
import { REFUSAL, STAGES } from './labels';
import { filterWhere, type ListFilter } from './queries';
import { fillPic } from './suggestions';
import { checkStageMove, COOLING_OFF_DAYS, type StageError } from './stages';

/** The columns of the board, left to right (LOST is a list of its own). */
export const BOARD_STAGES: ProspectStage[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION', 'WON', 'ONBOARDING'];
/** Cards read per column; the column's count is always the true one. */
export const COLUMN_CAP = 30;
/** "Dikontak tepat waktu": first contact within this many working minutes, and the share the owner aims for. */
export const ON_TIME_MINUTES = 120;
export const ON_TIME_TARGET = 90;

// ---- words ---------------------------------------------------------------------------------

export const SOURCE_GROUPS = ['Iklan', 'WhatsApp', 'Referral (kode mitra)', 'Riset B2B (badan usaha)', 'Pameran', 'Lainnya'] as const;
export type SourceGroup = (typeof SOURCE_GROUPS)[number];

/** The PDF's group of a lead: its attribution when it has one (an ad link, a code), else its source. */
export function sourceGroup(source: ProspectSource, attr?: { channel: AttrChannel; sourceBand: SourceBand; referralCode?: { code: string } | null } | null): SourceGroup {
  if (attr?.referralCode || attr?.sourceBand === 'REFERRAL' || source === 'REFERRAL') return 'Referral (kode mitra)';
  if (source === 'B2B_RISET') return 'Riset B2B (badan usaha)';
  if (attr?.channel === 'LEAD_ADS' || attr?.sourceBand === 'AD' || attr?.sourceBand === 'VIDEO' || source === 'LEAD_ADS') return 'Iklan';
  if (attr?.channel === 'WHATSAPP' || source === 'WA_NUMBER_3') return 'WhatsApp';
  if (source === 'EVENT') return 'Pameran';
  return 'Lainnya';
}

const REASON: Record<string, Record<string, string>> = {
  modal: {
    UNKNOWN: 'kisaran modal belum diisi',
    UNDER_100M: 'modal di bawah Rp100 juta',
    R100_250M: 'modal Rp100 s.d. 250 jt',
    R250_500M: 'modal Rp250 s.d. 500 jt',
    R500M_1B: 'modal Rp500 jt s.d. 1 M',
    OVER_1B: 'modal di atas Rp1 M',
  },
  lokasi: { OWNED: 'lokasi milik sendiri', RENTED: 'lokasi sewa', NONE: 'belum punya lokasi', UNKNOWN: 'status lokasi belum diisi' },
  keseriusan: { HIGH: 'keseriusan tinggi', MEDIUM: 'keseriusan sedang', LOW: 'keseriusan rendah', NOT_ASSESSED: 'keseriusan belum dinilai' },
  waktu: {
    WITHIN_1M: 'rencana mulai dalam 1 bulan',
    M1_3: 'rencana mulai 1 s.d. 3 bulan',
    M3_6: 'rencana mulai 3 s.d. 6 bulan',
    OVER_6M: 'rencana mulai lebih dari 6 bulan',
    UNDECIDED: 'waktu mulai belum ditentukan',
  },
  respons: { FAST: 'respons cepat', SLOW: 'respons lambat', NONE: 'tidak menjawab', NOT_ASSESSED: 'respons belum dinilai' },
  sumber: { REFERRAL: 'direferensikan mitra aktif', AD: 'datang dari iklan', VIDEO: 'datang dari video', DIRECT: 'datang langsung' },
};

/** "Referral (kode mitra HM-0187)" with a code, the group alone without one. */
export const sourceLine = (group: SourceGroup, code: string | null): string => (group === 'Referral (kode mitra)' && code ? `Referral (kode mitra ${code})` : group);

/** "Alasan skor": the stored factors as plain phrases, the biggest first, at most four. A factor the table does not know is left out. */
export function scoreReasons(factors: unknown): string[] {
  if (!Array.isArray(factors)) return [];
  const out: { text: string; points: number }[] = [];
  for (const f of factors) {
    const { key, input, points } = (f ?? {}) as { key?: unknown; input?: unknown; points?: unknown };
    const table = typeof key === 'string' && Object.hasOwn(REASON, key) ? REASON[key] : undefined;
    const text = table && typeof input === 'string' && Object.hasOwn(table, input) ? table[input] : undefined;
    if (text) out.push({ text, points: typeof points === 'number' ? points : 0 });
  }
  return out
    .map((r, i) => ({ ...r, i }))
    .sort((a, b) => b.points - a.points || a.i - b.i)
    .slice(0, 4)
    .map((r) => r.text);
}

/** "0813 •••• 2290": the first four and the last four digits of the number, as it is dialled in Indonesia. */
export function maskPhone(e164: string | null | undefined): string | null {
  if (!e164) return null;
  const digits = e164.replace(/[^0-9]/g, '');
  const local = digits.startsWith('62') ? `0${digits.slice(2)}` : digits;
  return local.length < 9 ? null : `${local.slice(0, 4)} •••• ${local.slice(-4)}`;
}

/** "2 jam lalu", "3 hari lalu". */
export function agoLabel(at: Date, now: Date): string {
  const hours = Math.floor((now.getTime() - at.getTime()) / 3_600_000);
  if (hours < 1) return 'baru saja';
  return hours < 24 ? `${hours} jam lalu` : `${Math.floor(hours / 24)} hari lalu`;
}

// ---- "Pindah ke..." ------------------------------------------------------------------------

export type Need = 'note' | 'lostReason' | 'agreementSignedOn';
export type MoveOption = { to: ProspectStage; /** Why this move cannot be made now; null when it can. */ locked: string | null; /** The short reason written in the option's own text. */ hint: string | null; /** What the dialog must ask. */ needs: Need[] };
const NEED_OF: Partial<Record<StageError, Need>> = { NOTE_REQUIRED: 'note', LOST_REASON_REQUIRED: 'lostReason', AGREEMENT_DATE_REQUIRED: 'agreementSignedOn' };

/** The stages a calon mitra may be moved to, asked of checkStageMove (so the board and the action cannot disagree). */
export function moveOptions(from: ProspectStage, handedOn: string | null, today: string): MoveOption[] {
  const out: MoveOption[] = [];
  for (const to of STAGES) {
    if (to === from || to === 'ONBOARDING') continue;
    const move = { from, to, handedOn, today };
    const err = checkStageMove(move);
    if (err === 'TERMINAL') return [];
    if (err === 'STAGE_ORDER') continue;
    if (to === 'WON') {
      // Asked with today as the agreement date: only the 14 days can still say no.
      if (checkStageMove({ ...move, agreementSignedOn: today }) === 'COOLING_OFF_NOT_MET' && handedOn) {
        out.push({ to, locked: `Terkunci sampai ${longDate(addDays(handedOn, COOLING_OFF_DAYS))}: 14 hari sejak prospektus diserahkan.`, hint: `terkunci s.d. ${dayMonth(addDays(handedOn, COOLING_OFF_DAYS))}`, needs: [] });
        continue;
      }
    }
    if (err === 'PROSPECTUS_REQUIRED') out.push({ to, locked: REFUSAL.PROSPECTUS_REQUIRED!, hint: 'catat serah terima prospektus dulu', needs: [] });
    else out.push({ to, locked: null, hint: null, needs: err && NEED_OF[err] ? [NEED_OF[err]] : [] });
  }
  return out;
}

// ---- one card ------------------------------------------------------------------------------

/** What a read of a prospect gives (see BOARD_SELECT). */
export type BoardRow = Prisma.ProspectGetPayload<{ select: typeof BOARD_SELECT }>;

export const BOARD_SELECT = {
  id: true,
  fullName: true,
  city: true,
  stage: true,
  source: true,
  picAccountId: true,
  scoreValue: true,
  scoreLabel: true,
  scoreLabelOverride: true,
  scoreFactors: true,
  nextFollowUpAt: true,
  createdAt: true,
  wonAt: true,
  agreementSignedOn: true,
  legacyApplicationId: true,
  formConsentAt: true,
  phones: { select: { e164: true, isPrimary: true }, orderBy: [{ isPrimary: 'desc' }, { e164: 'asc' }] },
  followUps: { where: { doneAt: null }, select: { dueAt: true } },
  handovers: { where: { status: 'ACTIVE' }, select: { handedOn: true }, take: 1 },
  attributions: { select: { channel: true, sourceBand: true, referralCode: { select: { code: true } } }, take: 1 },
  invoices: { where: { status: 'ISSUED' }, select: { id: true }, take: 1 },
  suggestions: { where: { status: 'BARU' }, select: { id: true, kind: true, text: true, basis: true, picAccountId: true }, orderBy: { createdAt: 'asc' }, take: 1 },
  _count: { select: { followUps: true } },
} satisfies Prisma.ProspectSelect;

export type Card = {
  id: string;
  name: string;
  city: string;
  stage: ProspectStage;
  group: SourceGroup;
  referralCode: string | null;
  /** The PIC's name; null while the lead waits in the form queue. */
  pic: string | null;
  ago: string;
  phone: string | null;
  /** B2B_RISET (AI-AK8b): the contact is public business data, so the card says that instead of a number. */
  publicContact: boolean;
  slaLate: boolean;
  duplicate: { name: string; stage: ProspectStage; /** This record is the newer of the two: only it has its score deferred. */ newer: boolean } | null;
  score: { label: ScoreLabel | null; value: number | null; deferred: boolean };
  reasons: string[];
  next: string;
  /** The 14 days after the prospectus: "Prospektus diserahkan 12 Nov." and "Boleh tanda tangan mulai 26 Nov"; ready once the day has come. */
  cooling: Cooling | null;
  /** "Menang 10 Nov, menunggu pembayaran biaya waralaba". */
  won: string | null;
  moves: MoveOption[];
  /** An open AI suggestion (AI-AK8a): when there is one it stands where "Berikutnya" would. */
  suggestion: { id: string; kind: string; text: string; basis: string } | null;
};

const DAY_MS = 86_400_000;
/** Older leads are not chased (the sweep's horizon, sla.ts). */
export const HORIZON_DAYS = 30;

/** The conditions of the SLA sweep (sla.ts): a NEW lead of a public door, consented, not imported, past the first reminder. */
export const slaLate = (r: { stage: ProspectStage; source: ProspectSource; createdAt: Date; legacyApplicationId: string | null; formConsentAt: Date | null }, now: Date) =>
  r.stage === 'NEW' &&
  (SLA_SOURCES as readonly string[]).includes(r.source) &&
  r.legacyApplicationId === null &&
  r.formConsentAt !== null &&
  now.getTime() - r.createdAt.getTime() <= HORIZON_DAYS * DAY_MS &&
  workingMinutesBetween(r.createdAt, now) >= REMIND_MINUTES;

/** The latest instant a lead could have arrived and still be past the first reminder (working time is monotonic, so a search finds it). */
export function lateCutoff(now: Date): Date {
  let late = now.getTime() - HORIZON_DAYS * DAY_MS; // late by construction when the horizon is long enough
  let ok = now.getTime(); // never late: it has waited 0 minutes
  while (ok - late > 60_000) {
    const mid = Math.floor((late + ok) / 2);
    if (workingMinutesBetween(new Date(mid), now) >= REMIND_MINUTES) late = mid;
    else ok = mid;
  }
  return new Date(late);
}

export type Cooling = { lead: string; rule: string; ready: boolean };

/** What a card says about the 14 days after the prospectus handover, as seen on `today` (WIB dates). */
export function coolingNote(handedOn: string, today: string): Cooling {
  const from = addDays(handedOn, COOLING_OFF_DAYS);
  const lead = `Prospektus diserahkan ${dayMonth(handedOn)}.`;
  if (from > today) return { lead, rule: `Boleh tanda tangan mulai ${dayMonth(from)}`, ready: false };
  if (from === today) return { lead, rule: `Boleh tanda tangan mulai hari ini, ${dayMonth(from)}`, ready: true };
  return { lead, rule: `Boleh tanda tangan sejak ${dayMonth(from)}`, ready: true };
}

export const B2B_CONTACT = 'kontak dari data publik badan usaha';
export const B2B_NEXT = 'Verifikasi kontak dari data publik sebelum dihubungi';

/** `suggestedPic`: the name of an account from the viewer's own PIC list, or null when the list does not hold it. */
export function buildCard(r: BoardRow, ctx: { now: Date; picName: (id: string) => string; duplicate: Card['duplicate']; suggestedPic?: (id: string) => string | null }): Card {
  const { now } = ctx;
  const today = wibDate(now);
  const handedOn = r.handovers[0]?.handedOn ?? null;
  const attr = r.attributions[0];
  const label = r.scoreLabelOverride ?? r.scoreLabel;
  const advice = advise({ stage: r.stage, label, createdAt: r.createdAt, openFollowUps: r.followUps.map((f) => f.dueAt), followUpsEver: r._count.followUps, handedOn }, now)[0];
  const wonDay = r.wonAt ? wibDate(r.wonAt) : r.agreementSignedOn;
  return {
    id: r.id,
    name: r.fullName,
    city: r.city,
    stage: r.stage,
    group: sourceGroup(r.source, attr),
    referralCode: attr?.referralCode?.code ?? null,
    pic: isQueue(r.picAccountId) ? null : ctx.picName(r.picAccountId),
    ago: agoLabel(r.createdAt, now),
    phone: r.source === 'B2B_RISET' ? null : maskPhone(r.phones[0]?.e164),
    publicContact: r.source === 'B2B_RISET',
    slaLate: slaLate(r, now),
    duplicate: ctx.duplicate,
    score: { label, value: r.scoreValue, deferred: ctx.duplicate?.newer === true },
    reasons: ctx.duplicate?.newer ? ['skor ditunda: nomor sama dengan lead lain'] : scoreReasons(r.scoreFactors),
    next: r.nextFollowUpAt ? `Tindak lanjut ${dayLabel(wibDate(r.nextFollowUpAt))}, ${wibClock(r.nextFollowUpAt)}` : r.source === 'B2B_RISET' && r.stage === 'NEW' ? B2B_NEXT : (advice ?? 'belum ada langkah berikutnya'),
    cooling: (r.stage === 'PRESENTATION' || r.stage === 'NEGOTIATION') && handedOn ? coolingNote(handedOn, today) : null,
    won: r.stage === 'WON' ? `Menang${wonDay ? ` ${dayMonth(wonDay)}` : ''}${r.invoices.length > 0 ? ', menunggu pembayaran biaya waralaba' : ''}` : null,
    moves: moveOptions(r.stage, handedOn, today),
    suggestion: r.suggestions[0] ? { id: r.suggestions[0].id, kind: r.suggestions[0].kind, ...fillPic(r.suggestions[0], r.suggestions[0].picAccountId ? (ctx.suggestedPic?.(r.suggestions[0].picAccountId) ?? null) : null) } : null,
  };
}

// ---- reads ---------------------------------------------------------------------------------

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const wibStart = (day: string) => new Date(`${day}T00:00:00+07:00`);

export type Head = { newThisMonth: number; slaLate: number; since: string; signToday: string | null; oldest: { name: string; hours: number } | null };

/** The title's sentence and the two counters. */
export async function readHead(db: PrismaClient, ids: readonly string[], now: Date): Promise<Head> {
  const today = wibDate(now);
  const since = monthStart(today);
  const late: Prisma.ProspectWhereInput = {
    stage: 'NEW',
    source: { in: [...SLA_SOURCES] },
    legacyApplicationId: null,
    formConsentAt: { not: null },
    createdAt: { gte: new Date(now.getTime() - HORIZON_DAYS * DAY_MS), lte: lateCutoff(now) },
  };
  return withLegalEntities(db, ids, async (tx) => {
    const [newThisMonth, slaLateCount, first, sign] = await Promise.all([
      tx.prospect.count({ where: { createdAt: { gte: wibStart(since) } } }),
      tx.prospect.count({ where: late }),
      tx.prospect.findFirst({ where: late, select: { fullName: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
      tx.prospect.findFirst({ where: { stage: { in: ['PRESENTATION', 'NEGOTIATION'] }, handovers: { some: { status: 'ACTIVE', handedOn: addDays(today, -COOLING_OFF_DAYS) } } }, select: { fullName: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      newThisMonth,
      slaLate: slaLateCount,
      since,
      signToday: sign?.fullName ?? null,
      oldest: first ? { name: first.fullName, hours: Math.floor(workingMinutesBetween(first.createdAt, now) / 60) } : null,
    };
  });
}

/** Lead counts this month per PDF group. */
export async function readSources(db: PrismaClient, ids: readonly string[], now: Date, month?: string): Promise<{ since: string; groups: { group: SourceGroup; count: number; perLead: string }[] }> {
  // `month` (YYYY-MM): that whole month instead of the one `now` is in (AK-9b: "Okt rata-rata" beside this month's figure).
  const since = month ? `${month}-01` : monthStart(wibDate(now));
  const until = month ? `${addDays(since, 31).slice(0, 7)}-01` : null;
  const { rows, costs } = await withLegalEntities(db, ids, async (tx) => ({
    rows: await tx.prospect.findMany({
      where: { createdAt: { gte: wibStart(since), ...(until ? { lt: wibStart(until) } : {}) } },
      select: { source: true, attributions: { select: { channel: true, sourceBand: true, referralCode: { select: { code: true } } }, take: 1 } },
      take: 20_000,
    }),
    costs: await monthCosts(tx, since),
  }));
  const counts = new Map<SourceGroup, number>();
  for (const r of rows) {
    const g = sourceGroup(r.source, r.attributions[0]);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return { since, groups: SOURCE_GROUPS.map((group) => ({ group, count: counts.get(group) ?? 0, perLead: perLeadLine(group, counts.get(group) ?? 0, costs) })).filter((g) => g.count > 0 || g.group !== 'Lainnya') };
}

export type OnTime = { day: string; onTime: number; of: number; /** Every window of the day has ended, so the count is final. */ complete: boolean; lastWeek: { day: string; onTime: number; of: number } };

/** Of the leads that came in on `day`, how many left NEW within two working hours. */
export async function readOnTime(db: PrismaClient, ids: readonly string[], now: Date): Promise<OnTime> {
  const day = addDays(wibDate(now), -1);
  const before = addDays(day, -7);
  const rows = await withLegalEntities(db, ids, (tx) =>
    tx.prospect.findMany({
      where: {
        source: { in: [...SLA_SOURCES] },
        OR: [{ createdAt: { gte: wibStart(day), lt: wibStart(addDays(day, 1)) } }, { createdAt: { gte: wibStart(before), lt: wibStart(addDays(before, 1)) } }],
      },
      select: { createdAt: true, history: { where: { kind: 'STAGE', fromValue: 'NEW' }, orderBy: { at: 'asc' }, take: 1, select: { at: true } } },
      take: 5000,
    }),
  );
  const tally = (d: string) => {
    const day = rows.filter((r) => wibDate(r.createdAt) === d);
    const first = (r: (typeof rows)[number]) => r.history[0]?.at;
    // A lead still inside its window and not yet contacted is neither on time nor late: it is left out until the window ends.
    const open = day.filter((r) => !first(r) && workingMinutesBetween(r.createdAt, now) < ON_TIME_MINUTES);
    const of = day.filter((r) => !open.includes(r));
    // A lead nobody has contacted after its window is not on time, however long ago it came.
    return { day: d, of: of.length, onTime: of.filter((r) => { const at = first(r); return at && workingMinutesBetween(r.createdAt, at) <= ON_TIME_MINUTES; }).length, complete: open.length === 0 };
  };
  const y = tally(day);
  return { day, onTime: y.onTime, of: y.of, complete: y.complete, lastWeek: tally(before) };
}

export type Board = { columns: { stage: ProspectStage; count: number; cards: BoardRow[] }[]; duplicates: Map<string, NonNullable<Card['duplicate']>> };

/** Eight columns: the true count of each, and the newest COLUMN_CAP cards; a number shared with another calon mitra is looked up once. */
export async function readBoard(db: PrismaClient, ids: readonly string[], f: ListFilter): Promise<Board> {
  return withLegalEntities(db, ids, async (tx) => {
    const base = filterWhere(f);
    const columns = await Promise.all(
      BOARD_STAGES.map(async (stage) => {
        const where: Prisma.ProspectWhereInput = { AND: [base, { stage }] };
        const [count, cards] = await Promise.all([
          tx.prospect.count({ where }),
          tx.prospect.findMany({ where, select: BOARD_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: COLUMN_CAP }),
        ]);
        return { stage, count, cards };
      }),
    );
    const shown = columns.flatMap((c) => c.cards);
    const numbers = [...new Set(shown.flatMap((c) => c.phones.map((p) => p.e164)))];
    const same =
      numbers.length === 0
        ? []
        : await tx.prospectPhone.findMany({ where: { e164: { in: numbers }, prospectId: { notIn: shown.map((c) => c.id) } }, select: { e164: true, prospect: { select: { id: true, fullName: true, stage: true, createdAt: true } } }, take: 2000 });
    // Every holder of a number, the shown cards and the rest: a card is a duplicate of the first other holder.
    type Holder = { id: string; name: string; stage: ProspectStage; createdAt: Date };
    const holders = new Map<string, Holder[]>();
    const add = (e164: string, h: Holder) => holders.set(e164, [...(holders.get(e164) ?? []), h]);
    for (const c of shown) for (const p of c.phones) add(p.e164, { id: c.id, name: c.fullName, stage: c.stage, createdAt: c.createdAt });
    for (const s of same) add(s.e164, { id: s.prospect.id, name: s.prospect.fullName, stage: s.prospect.stage, createdAt: s.prospect.createdAt });
    const duplicates = new Map<string, NonNullable<Card['duplicate']>>();
    for (const c of shown) {
      for (const p of c.phones) {
        const other = holders.get(p.e164)?.find((h) => h.id !== c.id);
        if (other) {
          // The newer record (later createdAt; on a tie the larger id) has its score deferred; the older keeps its own.
          const newer = c.createdAt > other.createdAt || (c.createdAt.getTime() === other.createdAt.getTime() && c.id > other.id);
          duplicates.set(c.id, { name: other.name, stage: other.stage, newer });
          break;
        }
      }
    }
    return { columns, duplicates };
  });
}

export type Lost = { id: string; name: string; city: string; group: SourceGroup; lostAt: Date | null; reason: string | null };

/** Calon mitra that were lost in the last 30 days. */
export async function readLost(db: PrismaClient, ids: readonly string[], now: Date): Promise<Lost[]> {
  const rows = await withLegalEntities(db, ids, (tx) =>
    tx.prospect.findMany({
      where: { stage: 'LOST', lostAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } },
      select: { id: true, fullName: true, city: true, source: true, lostAt: true, lostReason: true, attributions: { select: { channel: true, sourceBand: true, referralCode: { select: { code: true } } }, take: 1 } },
      orderBy: { lostAt: 'desc' },
      take: 100,
    }),
  );
  return rows.map((r) => ({ id: r.id, name: r.fullName, city: r.city, group: sourceGroup(r.source, r.attributions[0]), lostAt: r.lostAt, reason: r.lostReason }));
}

/** The PICs that have calon mitra, for the filter. */
export async function readPics(db: PrismaClient, ids: readonly string[]): Promise<string[]> {
  const rows = await withLegalEntities(db, ids, (tx) => tx.prospect.groupBy({ by: ['picAccountId'], _count: { _all: true } }));
  return rows.map((r) => r.picAccountId).sort();
}

/** "46 lead baru sejak 1 Des. Ani boleh tanda tangan hari ini; Budi belum dikontak setelah 5 jam." */
export function headSentence(h: Head): string {
  const parts = [];
  if (h.signToday) parts.push(`${h.signToday} boleh tanda tangan hari ini`);
  if (h.oldest) parts.push(`${h.oldest.name} belum dikontak setelah ${h.oldest.hours} jam`);
  return `${h.newThisMonth} lead baru sejak ${dayMonth(h.since)}.${parts.length > 0 ? ` ${parts.join('; ')}.` : ''}`;
}

/** Form leads nobody has taken yet (AI-14), for the "Antrean formulir" link. */
export async function readQueue(db: PrismaClient, ids: readonly string[]): Promise<number> {
  return withLegalEntities(db, ids, (tx) => tx.prospect.count({ where: { source: 'FORM_WARALABA', picAccountId: FORM_QUEUE_ACCOUNT, stage: 'NEW' } }));
}

/** The board's own address with the filter that is in force, for the action to come back to. Built from the validated filter only. */
export function boardHref(f: ListFilter): string {
  const enc = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const parts = Object.entries({ stage: f.stage, source: f.source, label: f.label, pic: f.pic, q: f.q, antrean: f.antrean ? '1' : undefined }).flatMap(([k, v]) => (v ? [`${k}=${enc(v)}`] : []));
  return parts.length ? `/calon-mitra?${parts.join('&')}` : '/calon-mitra';
}

/** Where the board asked to come back to: only /calon-mitra with a plain query, never another site. */
export const safeNext = (raw: string): string | null => (/^\/calon-mitra(\?[A-Za-z0-9=&%._~-]{0,300})?$/.test(raw) && !raw.includes('//') ? raw : null);
