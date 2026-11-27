import { depotRows, u04Shortfall } from '@/lib/agents/finance/scan';
import { mayViewFlags } from '@/lib/agents/finance/view';
import { RULE } from '@/lib/agents/labels';
import { formatNumber, type NumberKind, type NumberSlot, type NumberSlots } from '@/lib/llm/numbers';
import { monthShare, splitOf, targetsOf } from '@/lib/read/league';
import type { Answer } from '@/lib/read/types';

import type { Intent } from './plan';
import { dataOf, type Got, type Snapshot, whyNot } from './read';
import { type DepotInput, hasNumber, rankDepots, type Ranked, reasonText, TOP, WEIGHTS } from './supervisor-rank';

/**
 * AI-21: the facts of an intent, written once as sentences with number placeholders. The same
 * facts are the deterministic answer (every placeholder filled by the app: also the "no key yet"
 * state) and what the LLM is given to word. A figure that cannot be shown says why, never 0.
 */
export type FlagRow = { rule: string; depotId: string | null; period: string };

export type FactsCtx = {
  snap: Snapshot;
  now: number;
  role: string;
  /** Open finance flags (Keuangan). */
  flags?: FlagRow[];
  /** Quality hold by depot: true active, false ended; a depot with no event is absent (unknown). */
  holds?: Map<string, boolean>;
  /** A depot the reader asked to focus on (already checked against their scope). */
  focus?: string | null;
};

export type Facts = {
  /** For the person: complete sentences, with HD's own reasons. */
  lines: string[];
  /** For the model: the same facts without a digit anywhere but in a placeholder. */
  llm: string[];
  slots: NumberSlots;
  /** What was read, for the citation. */
  used: Got[];
  rank?: Ranked[];
};

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const field = (o: unknown, k: string): unknown => (isObj(o) ? o[k] : undefined);

/** The unsplit value of an answer, or the total of a split one. */
const totalOf = (a: Answer): unknown => (isObj(a.value) && 'byDepot' in a.value && 'total' in a.value ? a.value.total : a.value);

class Builder {
  lines: string[] = [];
  llm: string[] = [];
  slots: Record<string, NumberSlot> = {};
  used: Got[] = [];

  constructor(private ctx: FactsCtx) {}

  /** A number the answer may cite; returns its placeholder. */
  slot(key: string, value: number, kind: NumberKind, label: string): string {
    this.slots[key] = { value, kind, label };
    return `{{${key}}}`;
  }

  /** `llm` undefined: the same text; null: nothing for the model. */
  say(text: string, llm?: string | null): void {
    this.lines.push(text);
    if (llm !== null) this.llm.push(llm ?? text);
  }

  use(g: Got | undefined): Answer | null {
    if (g) this.used.push(g);
    return dataOf(g);
  }

  /** A metric that cannot be shown: its reason for the person, a plain "not answerable" for the model. */
  none(name: string, g: Got | undefined): void {
    this.say(`${name}: ${g ? whyNot(g) : 'tidak dibaca'}`, `${name}: belum bisa dijawab; jangan menyebut angka, katakan alasannya ada di halaman.`);
  }

  name(depotId: string): string {
    return this.ctx.snap.depots.find((d) => d.depotId === depotId)?.name ?? 'depot tanpa nama';
  }

  facts(extra: Partial<Facts> = {}): Facts {
    return { lines: this.lines, llm: this.llm, slots: this.slots, used: this.used, ...extra };
  }
}

/** The sentences with every placeholder filled by the app. */
export const fill = (text: string, slots: NumberSlots): string =>
  text.replace(/\{\{\s*([a-z][a-z0-9_.]*)\s*\}\}/g, (whole, k: string) => (Object.hasOwn(slots, k) ? formatNumber(slots[k]!) : whole));

export const plain = (f: Facts): string => fill(f.lines.join(' '), f.slots);

// ---------- Supervisor ----------

/** The inputs of the ranking, per readable depot, from what was read. */
export function supervisorInputs(ctx: FactsCtx): DepotInput[] {
  const { gots, depots } = ctx.snap;
  const rows = (g: Got | undefined) => {
    const a = dataOf(g);
    return a && isObj(a.value) && Array.isArray(a.value.byDepot) ? (a.value.byDepot as unknown[]).filter(isObj) : null;
  };
  const days = rows(gots['V-02']);
  const follow = rows(gots['V-03']);
  const findings = splitOf(dataOf(gots['V-04']));
  const targets = targetsOf(dataOf(gots['T-01']));
  const share = monthShare(ctx.snap.today, ctx.now);
  const cod = (() => {
    const a = dataOf(gots['U-04']);
    const r = a ? depotRows(a) : null;
    return r ? new Map(r.map((x) => [x.depotId, u04Shortfall(x.value)])) : null;
  })();
  return depots.map((d): DepotInput => {
    const dRow = days?.find((r) => r.depotId === d.depotId);
    const fRow = follow?.find((r) => r.depotId === d.depotId);
    const pct = targets?.get(d.depotId);
    return {
      depotId: d.depotId,
      name: d.name,
      daysSince: !dRow ? undefined : dRow.days === null ? null : (num(dRow.days) ?? undefined),
      followUps: fRow && num(fRow.open) !== null && num(fRow.overdue) !== null ? { open: fRow.open as number, overdue: fRow.overdue as number } : null,
      findings30: findings ? (findings.byDepot.get(d.depotId) ?? 0) : null,
      hold: ctx.holds?.get(d.depotId) ?? null,
      targetBehind: share !== null && pct !== undefined ? share * 100 - pct : null,
      shortfall7: cod?.get(d.depotId) ?? null,
    };
  });
}

/** The supervisor tiles: null where the metric could not be read. */
export function supervisorTiles(ctx: FactsCtx) {
  const inputs = supervisorInputs(ctx);
  const visits = splitOf(dataOf(ctx.snap.gots['V-01']));
  const follow = inputs.length > 0 && inputs.every((d) => d.followUps !== null);
  const seen = inputs.length > 0 && inputs.every((d) => d.daysSince !== undefined);
  return {
    visitsMonth: visits ? visits.total : null,
    open: follow ? inputs.reduce((s, d) => s + (d.followUps?.open ?? 0), 0) : null,
    overdue: follow ? inputs.reduce((s, d) => s + (d.followUps?.overdue ?? 0), 0) : null,
    notVisited: seen ? inputs.filter((d) => d.daysSince === null || (d.daysSince ?? 0) > WEIGHTS.staleAfterDays).length : null,
  };
}

const LABEL: Record<string, string> = {
  overdue: 'tindak lanjut lewat tenggat',
  open: 'tindak lanjut masih terbuka',
  stale: 'hari sejak kunjungan terakhir',
  findings: 'temuan dalam sebulan terakhir',
  target: 'poin omzet di belakang laju target',
};

function supervisor(intent: Intent, ctx: FactsCtx): Facts {
  const b = new Builder(ctx);
  const { gots } = ctx.snap;
  const inputs = supervisorInputs(ctx);
  for (const k of intent.reads) b.use(gots[k]);
  if (intent.key === 'priority') {
    const rank = rankDepots(inputs, TOP);
    rank.slice(0, 5).forEach((r, i) => {
      const parts = r.reasons.slice(0, 3).map((x) => reasonText(x, hasNumber(x) ? b.slot(`d${i + 1}_${x.code}`, x.n ?? 0, 'jumlah', LABEL[x.code] ?? 'angka') : ''));
      b.say(`${r.name}: ${parts.join(', ')}.`);
    });
    if (rank.length === 0) b.say('Tidak ada depot yang perlu diprioritaskan menurut data yang terbaca.');
    // A list built without the visit data is not the whole picture: say so, with HD's reason.
    const down = ['V-02', 'V-03'].map((k) => gots[k]).find((g) => g && !dataOf(g));
    if (down) b.none('Data kunjungan', down);
    return b.facts({ rank });
  }
  if (intent.key === 'overdue') {
    const t = supervisorTiles(ctx);
    if (t.overdue === null) b.none('Tindak lanjut', gots['V-03']);
    else {
      b.say(`Tindak lanjut yang lewat tenggat: ${b.slot('overdue_total', t.overdue, 'jumlah', 'tindak lanjut lewat tenggat')}, dari ${b.slot('open_total', t.open ?? 0, 'jumlah', 'tindak lanjut yang masih terbuka')} yang terbuka.`);
      inputs
        .filter((d) => (d.followUps?.overdue ?? 0) > 0)
        .sort((a, c) => (c.followUps?.overdue ?? 0) - (a.followUps?.overdue ?? 0) || a.name.localeCompare(c.name, 'id'))
        .slice(0, 3)
        .forEach((d, i) => b.say(`Terbanyak: ${d.name}, ${b.slot(`top${i + 1}_overdue`, d.followUps!.overdue, 'jumlah', 'tindak lanjut lewat tenggat di depot ini')}.`));
    }
    return b.facts();
  }
  if (intent.key === 'stale') {
    if (!dataOf(gots['V-02'])) b.none('Data kunjungan', gots['V-02']);
    else {
      const late = inputs.filter((d) => d.daysSince === null || (d.daysSince ?? 0) > WEIGHTS.staleAfterDays);
      if (late.length === 0) b.say('Semua depot yang terbaca dikunjungi dalam dua minggu terakhir.');
      late
        .sort((a, c) => (c.daysSince ?? WEIGHTS.neverDays) - (a.daysSince ?? WEIGHTS.neverDays) || a.name.localeCompare(c.name, 'id'))
        .slice(0, 5)
        .forEach((d, i) =>
          b.say(d.daysSince === null ? `${d.name}: belum pernah dikunjungi.` : `${d.name}: ${b.slot(`d${i + 1}_days`, d.daysSince ?? 0, 'jumlah', 'hari sejak kunjungan terakhir')} hari sejak kunjungan terakhir.`),
        );
    }
    return b.facts();
  }
  // target
  const t = targetsOf(dataOf(gots['T-01']));
  const share = monthShare(ctx.snap.today, ctx.now);
  if (!t) b.none('Capaian target', gots['T-01']);
  else if (share === null) b.say('Target belum dipakai di awal bulan: tiga hari pertama terlalu pendek untuk dibandingkan.');
  else {
    const pace = b.slot('pace', share * 100, 'persen', 'bagian bulan yang sudah lewat');
    const focus = ctx.focus && t.has(ctx.focus) ? ctx.focus : null;
    if (focus) b.say(`Capaian omzet ${b.name(focus)} bulan ini ${b.slot('pct', t.get(focus)!, 'persen', 'capaian omzet depot terhadap target')} dari target; pada tanggal ini seharusnya sekitar ${pace}.`);
    else if (t.size === 0) b.say('Belum ada depot yang punya target bulan ini.');
    else
      [...t]
        .sort((a, c) => a[1] - c[1])
        .slice(0, 3)
        .forEach(([id, pct], i) => b.say(`${b.name(id)}: capaian ${b.slot(`pct${i + 1}`, pct, 'persen', 'capaian omzet terhadap target')}${i === 0 ? `, seharusnya sekitar ${pace}` : ''}.`));
  }
  return b.facts();
}

// ---------- Keuangan ----------

function keuangan(intent: Intent, ctx: FactsCtx): Facts {
  const b = new Builder(ctx);
  const { gots } = ctx.snap;
  if (intent.key === 'glossary') return b.facts();
  if (intent.key === 'cash-cod') {
    const g = gots['U-04'];
    const a = b.use(g);
    const t = a ? totalOf(a) : null;
    if (!a || !isObj(t)) b.none('Kas COD', g);
    else {
      const part = (k: string, label: string, word: string) => {
        const v = num(t[k]);
        return v === null ? null : `${word} ${b.slot(k.replace('Idr', ''), v, 'rupiah', label)}`;
      };
      const parts = [
        part('collectedIdr', 'COD tertagih bulan ini', 'tertagih'),
        part('depositedIdr', 'COD yang sudah disetor', 'disetor'),
        part('undepositedIdr', 'COD yang belum disetor', 'belum disetor'),
        part('shortfallIdr', 'kekurangan setoran COD', 'kekurangan setoran'),
        part('surplusIdr', 'kelebihan setoran COD', 'kelebihan setoran'),
      ].filter((p) => p !== null);
      b.say(`Kas COD bulan ini sampai hari ini: ${parts.join(', ')}.`);
      const top = (depotRows(a) ?? []).map((r) => ({ id: r.depotId, v: u04Shortfall(r.value) ?? 0 })).sort((x, y) => y.v - x.v)[0];
      if (top && top.v > 0) b.say(`Kekurangan terbesar ada di ${b.name(top.id)}: ${b.slot('top_shortfall', top.v, 'rupiah', 'kekurangan setoran COD terbesar di satu depot')}.`);
    }
    return b.facts();
  }
  if (intent.key === 'waiting-8') {
    const g = gots['U-02'];
    const a = b.use(g);
    const t = a ? totalOf(a) : null;
    if (!a || !isObj(t) || !isObj(t.byAge)) b.none('Pembayaran menunggu', g);
    else {
      const old = t.byAge['8+'];
      const amount = num(field(old, 'amountIdr')) ?? num(field(old, 'totalIdr')) ?? 0;
      const count = num(field(old, 'count')) ?? 0;
      b.say(`Pembayaran yang menunggu delapan hari atau lebih: ${b.slot('count', count, 'jumlah', 'transaksi menunggu delapan hari atau lebih')} transaksi senilai ${b.slot('amount', amount, 'rupiah', 'nilai pembayaran menunggu delapan hari atau lebih')}.`);
    }
    return b.facts();
  }
  if (intent.key === 'profit-last') {
    const one = (key: string, name: string, kind: NumberKind, slotKey: string) => {
      const g = gots[key];
      const v = num(b.use(g)?.value);
      if (v === null) b.none(`${name} bulan lalu`, g);
      else b.say(`${name} bulan lalu ${b.slot(slotKey, v, kind, `${name.toLowerCase()} bulan lalu`)}.`);
    };
    one('L-07.prev', 'Laba bersih', 'rupiah', 'net_profit');
    one('L-08.prev', 'Margin bersih', 'persen', 'net_margin');
    one('L-06.prev', 'Laba kotor', 'rupiah', 'gross_profit');
    return b.facts();
  }
  if (intent.key === 'flags') {
    if (!mayViewFlags(ctx.role)) b.say('Tanda kejanggalan kas hanya terlihat oleh peran keuangan dan pimpinan.');
    else if (!ctx.flags || ctx.flags.length === 0) b.say('Tidak ada tanda kejanggalan kas yang masih terbuka.');
    else {
      b.say(`Ada ${b.slot('open_flags', ctx.flags.length, 'jumlah', 'tanda kejanggalan kas yang masih terbuka')} tanda yang masih terbuka.`);
      const byRule = new Map<string, number>();
      for (const f of ctx.flags) byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1);
      [...byRule].forEach(([rule, n], i) => b.say(`${RULE[rule] ?? 'Tanda kas'}: ${b.slot(`rule${i + 1}`, n, 'jumlah', 'tanda untuk aturan ini')}.`));
      ctx.flags.slice(0, 5).forEach((f) => b.say(`Rincian: ${RULE[f.rule] ?? 'Tanda kas'}, ${f.depotId ? b.name(f.depotId) : 'seluruh jaringan'}, periode ${f.period}.`, null));
    }
    return b.facts();
  }
  // omzet
  const v3 = num(b.use(gots['P-03'])?.value);
  const v2 = num(b.use(gots['P-02'])?.value);
  if (v3 === null) b.none('Omzet bersih', gots['P-03']);
  else b.say(`Omzet bersih bulan ini sampai hari ini ${b.slot('net', v3, 'rupiah', 'omzet bersih bulan ini setelah refund')}, sudah dikurangi refund${v2 === null ? '' : ` sebesar ${b.slot('refunds', v2, 'rupiah', 'refund bulan ini')}`}.`);
  return b.facts();
}

// ---------- SDM ----------

const SMALL = 'kurang dari 3 karyawan';
const HELD = 'ditahan karena kelompoknya kurang dari tiga; jangan menyebut jumlahnya.';

function sdm(intent: Intent, ctx: FactsCtx): Facts {
  const b = new Builder(ctx);
  const { gots } = ctx.snap;
  /** H-02's rate of a month: a number, or why there is none. */
  const rate = (key: string): { value: number } | { why: string } | null => {
    const g = gots[key];
    const a = b.use(g);
    if (!a) return g ? { why: whyNot(g) } : null;
    const r = field(a.value, 'rate');
    if (isObj(r) && r.status === 'ok' && num(r.value) !== null) return { value: r.value as number };
    return { why: isObj(r) && typeof r.reason === 'string' ? r.reason : `${SMALL} di baliknya` };
  };
  if (intent.key === 'headcount') {
    const g = gots['H-01'];
    const a = b.use(g);
    const total = num(field(a?.value, 'total'));
    if (!a) b.none('Karyawan aktif', g);
    else if (total === null) b.say(`Jumlah karyawan aktif ditahan: ${SMALL}.`, `Jumlah karyawan aktif ${HELD}`);
    else b.say(`Karyawan aktif saat ini: ${b.slot('active', total, 'jumlah', 'karyawan aktif saat ini')}.`);
  } else if (intent.key === 'late') {
    const g = gots['H-02'];
    const a = b.use(g);
    const late = num(field(a?.value, 'late'));
    if (!a) b.none('Keterlambatan', g);
    else if (late === null) b.say(`Hari terlambat ditahan: ${SMALL}.`, `Hari terlambat ${HELD}`);
    else b.say(`Hari terlambat pada bulan terakhir yang sudah tutup: ${b.slot('late', late, 'jumlah', 'hari terlambat bulan terakhir yang sudah tutup')} hari.`);
  } else if (intent.key === 'turnover') {
    const g = gots['H-07'];
    const a = b.use(g);
    const v = num(a?.value) ?? num(field(a?.value, 'rate'));
    if (v === null) b.none('Turnover bulan lalu', g);
    else b.say(`Turnover bulan lalu ${b.slot('turnover', v, 'persen', 'turnover bulan lalu')}.`);
  } else {
    const now = rate('H-02');
    const prev = rate('H-02.prev');
    if (!now || 'why' in now) b.say(`Tingkat kehadiran: ${now ? now.why : 'tidak dibaca'}`, 'Tingkat kehadiran belum bisa dijawab atau ditahan; jangan menyebut angka.');
    else if (!prev || 'why' in prev) b.say(`Tingkat kehadiran bulan terakhir yang sudah tutup ${b.slot('rate_now', now.value, 'persen', 'tingkat kehadiran bulan terakhir yang sudah tutup')}; pembanding bulan sebelumnya belum tersedia.`);
    else {
      const diff = Math.round(Math.abs(now.value - prev.value) * 10) / 10;
      const word = diff === 0 ? 'sama dengan' : now.value > prev.value ? 'naik' : 'turun';
      const delta = diff === 0 ? '' : ` ${b.slot('rate_diff', diff, 'persen', 'selisih tingkat kehadiran')}`;
      b.say(`Tingkat kehadiran bulan terakhir yang sudah tutup ${b.slot('rate_now', now.value, 'persen', 'tingkat kehadiran bulan terakhir yang sudah tutup')}, ${word}${delta} dari bulan sebelumnya yang ${b.slot('rate_prev', prev.value, 'persen', 'tingkat kehadiran bulan sebelumnya')}.`);
    }
  }
  return b.facts();
}

export function buildFacts(intent: Intent, ctx: FactsCtx): Facts {
  const f = intent.assistant === 'supervisor' ? supervisor(intent, ctx) : intent.assistant === 'keuangan' ? keuangan(intent, ctx) : sdm(intent, ctx);
  const used = f.used.length > 0 ? f.used : intent.reads.flatMap((k) => (ctx.snap.gots[k] ? [ctx.snap.gots[k]] : []));
  return { ...f, used };
}
