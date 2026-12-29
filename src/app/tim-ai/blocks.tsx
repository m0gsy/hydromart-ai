// AK-4d: the live blocks of the Tim AI screens. Each is a server component that reads what it needs, builds a view model and
// hands it to the presentational view (views.tsx). Each sits in its own Suspense on its page, and a read that fails is that
// block's own state: never a crash, and never a 0 that was not read.
import { Chip, DataState, type ChipKind } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { isNearCap, isOftenRejected, trendOf } from '@/lib/agents/angka';
import { approvalCell, approvalKpi, approvalNote, trendSentence, verdictText, windowText } from '@/lib/agents/angka-text';
import { type BriefingBody, crmFor, decisionsFor } from '@/lib/agents/briefing';
import { canStop, canSwitchOn, fromMicro, NOT_A_DECISION, type TeamAccess } from '@/lib/agents/rules';
import { maySeeSensitive, workSentence } from '@/lib/agents/work-text';
import { agentSpendBetween } from '@/lib/agents/spend';
import { timOfRequest, type TimRow } from '@/lib/agents/tim-load';
import { rejectionOf, ruleName } from '@/lib/agents/reject-rules';
import { selfSuggestion } from '@/lib/agents/suggest';
import { agentHeadline, breakdown, briefingHeadline, capPercent, contactSentence, isPausedOrOff, listHeadline, matches, pace, sortAgents, paceOf, STATUS, type Filter } from '@/lib/agents/tim';
import { isOverdue } from '@/lib/approvals/rules';
import { NO_COST, NO_LEADS } from '@/lib/crm/cost';
import { addDays, dayMonth, monthLabel, rupiah, span, waktuPendek, wibClock, wibDate, weekdayName } from '@/lib/read/format';
import { roleName } from '@/lib/role-name';
import type { Run } from '@/lib/read/load';
import { orderDecisions, type AiDecision } from '@/lib/ringkasan/model';
import { ON_TIME_TARGET } from '@/lib/crm/board';
import { Link } from '@/components/ui';
import { CheckCircleIcon, PowerIcon } from '@/components/icons';

import { Act, Submit } from '../calon-mitra/ui';
import type { Brief } from './brief';
import { KepalaTimInfo } from './kepala-tim';
import { AlertsView, CardState, Card, Counters, DataBar, DecisionsView, Sentence, type AlertRow, type Counter, type DecisionRow } from '../ringkasan/views';
import { AgentSwitch } from './agent-switch';
import { acceptSuggestionAction, composeBriefingAction, decideCapAction, ignoreSuggestionAction, startAgentAction, stopAgentAction } from './actions';
import { switchCaption, TQ } from './questions';
import { AgentHead, ApprovalView, CostView, ExamplesView, FilterBar, type InfoRow, KpiStrip, ListCard, ListHeading, LogView, OffAgentsView, PlaybookView, ResultsView, Section, SuggestionView, TeamList, TrendView, type AgentRowView, type Example, type LogRow, type PlaybookRow, type ResultRow } from './views';

export type { Brief };
type B = { run: Run; session: Pick<Session, 'token' | 'role'>; brief: Brief };

/** A block that could not read: its own state, saying so (not a 0). A redirect is not a failure. */
export async function Safe({ title, make, card = true }: { title: string; make: () => Promise<React.ReactNode>; card?: boolean }): Promise<React.ReactNode> {
  try {
    return await make();
  } catch (e) {
    if (typeof e === 'object' && e !== null && 'digest' in e && String((e as { digest: unknown }).digest).startsWith('NEXT_')) throw e;
    const status = { state: 'empty' as const, reason: `${title} belum bisa dibaca sekarang. Ini bukan nol. Muat ulang sebentar lagi.` };
    return card ? <CardState title={title} status={status} /> : <DataState status={status} />;
  }
}

const roleOf = (r: TimRow) => roleName(r.bossRole);
const entityIds = (b: B) => b.brief.entities?.map((e) => e.id) ?? [];
const bodyOf = (b: B): BriefingBody => {
  if (!b.brief.body) throw new Error('no briefing');
  return b.brief.body;
};
/** The reader's own CRM figures from the stored body; null without CRM access, or when one of their entities has none stored. */
const crmOf = (b: B) => (b.brief.entities ? crmFor(bodyOf(b), entityIds(b)) : null);

// ---------- Briefing ----------

/** "<N> hal menunggu keputusan Anda pagi ini." and, for those who may read CRM counts, the first-contact sentence. */
export async function BriefingHeadline(b: B) {
  const waiting = decisionsFor(bodyOf(b), b.brief.kinds, entityIds(b))?.length ?? null;
  const m = crmOf(b)?.onTime ?? null;
  return <Sentence sentence={[briefingHeadline(waiting), contactSentence(m)].filter(Boolean).join(' ')} />;
}

/**
 * "Data per 06.30 WIB, sudah 3 jam": the instant the briefing was composed. A stale one (not today's, or over 24 hours old) says
 * so; whoever manages the team may compose it now, the others see the note only.
 */
export function BriefingBar({ now, brief }: { now: number; brief: Pick<Brief, 'composedAt' | 'stale' | 'manage'> }) {
  const sources = 'Disusun agen Kepala Tim dari CRM, inbox persetujuan, dan platform agen.';
  const again = brief.manage ? 'Tekan Muat ulang untuk menyusunnya sekarang.' : 'Briefing baru disusun otomatis pukul 06.30 WIB.';
  if (!brief.composedAt) return <DataBar stale label={`Briefing hari ini belum disusun. ${brief.manage ? again : 'Briefing disusun otomatis pukul 06.30 WIB.'}`} action={brief.manage ? <ComposeNow /> : null} />;
  // Composed today: just the clock; another day, with its date.
  const when = wibDate(brief.composedAt) === wibDate(now) ? wibClock(brief.composedAt) : `${dayMonth(wibDate(brief.composedAt))} ${wibClock(brief.composedAt)}`;
  const at = `Data per ${when}, sudah ${span(now - brief.composedAt.getTime())}`;
  if (!brief.stale) return <DataBar stale={false} short={at} label={`${at}. ${sources}`} />;
  return <DataBar stale label={`${at}: basi. ${again}`} action={brief.manage ? <ComposeNow /> : null} />;
}

/** "Muat ulang" of a stale briefing: composes it now (the same composition as the 06.30 job). */
function ComposeNow() {
  return (
    <Act action={composeBriefingAction} className="m-0">
      <Submit tone="secondary">Muat ulang</Submit>
    </Act>
  );
}

export async function BriefingCounters(b: B) {
  const body = bodyOf(b);
  const decisions = decisionsFor(body, b.brief.kinds, entityIds(b));
  const m = crmOf(b)?.onTime ?? null;
  const items: Counter[] = [
    { value: decisions ? decisions.length : null, label: 'Perlu keputusan Anda' },
    { value: body.agents ? body.agents.length : null, label: 'Agen perlu dicek', warn: true },
  ];
  const ink = { tone: 'ink' } as const;
  // CRM counters only for those who may read CRM counts; "5 dari 7" is a text, not a count.
  if (b.brief.entities) {
    // Three tiles on a phone (PDF page 20): the fourth is from 48rem.
    items.push({ value: m ? m.of : null, label: 'Lead baru kemarin', short: 'Lead kemarin', ...ink });
    items.push({ value: m ? `${m.onTime} dari ${m.of}` : null, label: 'Dikontak dalam 2 jam kerja', hideOnPhone: true, ...ink });
  }
  return <Counters items={items} />;
}

export async function BriefingDecide(b: B) {
  const decisions = decisionsFor(bodyOf(b), b.brief.kinds, entityIds(b));
  const now = b.run.now;
  const notes: string[] = [];
  const ai: AiDecision[] = [];
  if (!decisions) notes.push('Inbox AI belum bisa dibaca');
  else {
    for (const i of decisions) {
      const created = new Date(i.createdAt);
      const due = new Date(i.dueAt);
      ai.push({ kind: 'ai', id: `${i.kind}:${i.id}`, title: i.title, meta: `Diajukan ${waktuPendek(created)} · jatuh tempo ${waktuPendek(due)}`, dueAt: due.getTime(), overdue: isOverdue(due, new Date(now)), href: '/inbox' });
    }
  }
  const rows: DecisionRow[] = orderDecisions(ai, []).map((d) => ({
    key: d.kind === 'ai' ? d.id : d.key,
    title: d.kind === 'ai' ? d.title : d.key,
    body: d.kind === 'ai' && d.overdue ? 'Lewat jatuh tempo.' : undefined,
    meta: d.kind === 'ai' ? d.meta : '',
    action: { label: 'Buka di inbox', href: '/inbox' },
  }));
  return <DecisionsView inline rows={rows} notes={notes} title={TQ.decide} link={{ label: 'Lihat inbox', href: '/inbox' }} />;
}

/** One card per agent that needs a check: its cost at 90 % of the cap, its latest work failed, or its results are often rejected. */
export async function BriefingAttention(b: B) {
  const agents = bodyOf(b).agents;
  if (!agents) return <CardState title={TQ.attention} status={{ state: 'empty', reason: 'Agen yang perlu dicek belum bisa dibaca. Ini bukan nol.' }} />;
  const rows: AlertRow[] = agents.map((a) => ({ key: a.id, title: a.title, body: a.body, source: a.source, action: { label: a.name, href: `/tim-ai/${a.id}` } }));
  const link = { label: 'Lihat tim agen', href: '/tim-ai' };
  if (rows.length === 0) {
    return (
      <Card title={TQ.attention} link={link}>
        <p>{TQ.attentionNone}</p>
      </Card>
    );
  }
  return <AlertsView linked rows={rows} title={TQ.attention} link={link} />;
}

const RP_PREFIX = 'Biaya per lead ';
const without = (line: string) => (line.startsWith(RP_PREFIX) ? line.slice(RP_PREFIX.length) : line);
const NO_DATA = 'Belum ada data, bukan nol';

/** "Hasil kerja tim kemarin": only the rows whose figures exist. A row that could not be read is said, not left as 0. */
export async function BriefingResults(b: B) {
  const body = bodyOf(b);
  const day = addDays(body.day, -1);
  const wd = weekdayName(day);
  const crm = crmOf(b);
  const rows: ResultRow[] = [];
  let unread = 0;
  const on = `${dayMonth(day)}`;
  if (b.brief.entities) {
    if (crm?.scored) rows.push({ key: 'skor', icon: 'tray', title: 'Lead baru disaring dan diberi skor', value: `${crm.scored.n} lead`, compare: `${wd} lalu ${crm.scored.lastWeek} lead`, source: `Penerima Lead · CRM, ${on}` });
    else unread += 1;
    const v = crm?.onTime;
    if (v && v.of > 0) {
      rows.push({
        key: 'kontak',
        icon: 'clock',
        title: 'Kontak pertama dalam 2 jam kerja',
        value: `${v.onTime} dari ${v.of}`,
        compare: `${Math.round((v.onTime / v.of) * 100)}%; target ${ON_TIME_TARGET}%${v.complete ? '' : '. Belum lengkap: ada lead yang masih dalam jam kerja kontak.'}`,
        source: `Penerima Lead dan Sales · CRM, ${on}`,
      });
    } else if (!v) unread += 1;
  }
  const c = body.content;
  if (c === undefined || c === null) rows.push({ key: 'konten', icon: 'file', title: 'Konten disetujui untuk terbit', value: NO_DATA, chip: true, compare: 'Keputusan atas draf kemarin belum bisa dibaca.', source: `Konten · inbox persetujuan, ${on}` });
  else if (c.of === 0) rows.push({ key: 'konten', icon: 'file', title: 'Konten disetujui untuk terbit', value: 'Belum ada keputusan', chip: true, compare: `Tidak ada draf yang diputuskan kemarin. ${wd} lalu ${c.lastWeek.approved} dari ${c.lastWeek.of}.`, source: `Konten · inbox persetujuan, ${on}` });
  else rows.push({ key: 'konten', icon: 'file', title: 'Konten disetujui untuk terbit', value: `${c.approved} dari ${c.of} draf`, compare: `${c.revisi} diminta revisi; ${wd} lalu ${c.lastWeek.approved} dari ${c.lastWeek.of}`, source: `Konten · inbox persetujuan, ${on}` });
  // Proposals sent: CRM-side, so only for a reader of CRM counts, and only when every one of their entities was read.
  if (b.brief.entities) {
    const mine = b.brief.entities.map((e) => body.crm[e.id]?.proposals ?? null);
    if (mine.length === 0 || mine.includes(null)) rows.push({ key: 'proposal', icon: 'file', title: 'Proposal terkirim', value: NO_DATA, chip: true, compare: 'Proposal kemarin belum bisa dibaca.', source: `Proposal · CRM, ${on}` });
    else {
      const sum = (f: (p: NonNullable<(typeof mine)[number]>) => number) => mine.reduce((n, p) => n + (p ? f(p) : 0), 0);
      rows.push({ key: 'proposal', icon: 'file', title: 'Proposal terkirim', value: `${sum((p) => p.sent)} proposal`, compare: `${sum((p) => p.withdrawn)} ditarik; ${wd} lalu ${sum((p) => p.lastWeekSent)} proposal`, source: `Proposal · CRM, ${on}` });
    }
  }
  // AK-9b: Google reviews are not read until Google Business Profile is on (its own gate): the row says so, it is not a 0.
  rows.push(
    body.gbp === true
      ? { key: 'ulasan', icon: 'file', title: 'Ulasan dijawab', value: 'Belum ada data', chip: true, compare: 'Bukan nol: ulasan belum dihitung di briefing ini.', source: 'Reputasi · Google Business Profile' }
      : { key: 'ulasan', icon: 'file', title: 'Ulasan dijawab', value: 'Belum dibuka', chip: true, compare: 'Ulasan Google belum dibuka: dibuka setelah Google Business Profile aktif.', source: 'Reputasi · Google Business Profile, belum dibuka' },
  );
  // Biaya per lead: the lines of the Sumber page (src/lib/crm/cost.ts), as the CRM stored them; never recomputed here.
  const mine = (b.brief.entities ?? []).map((e) => ({ e, line: body.crm[e.id]?.perLead?.find((g) => g.group === 'Iklan') ?? null, prev: body.crm[e.id]?.perLeadPrev ?? null }));
  for (const { e, line, prev } of mine) {
    if (!line) {
      unread += 1;
      continue;
    }
    const before = prev?.perLead.find((g) => g.group === 'Iklan')?.perLead;
    const month = prev ? dayMonth(`${prev.month}-01`).split(' ')[1] : '';
    rows.push({
      key: `perlead-${e.id}`,
      icon: 'coins',
      title: mine.length > 1 ? `Biaya per lead iklan, ${e.name}` : 'Biaya per lead iklan',
      value: without(line.perLead),
      chip: line.perLead === NO_COST || line.perLead === NO_LEADS,
      compare:
        line.perLead === NO_COST
          ? 'Isi biaya iklan mingguan di Setelan calon mitra.'
          : line.perLead === NO_LEADS
            ? 'Belum ada lead iklan bulan ini.'
            : before && before !== NO_COST && before !== NO_LEADS
              ? `${month} rata-rata ${without(before)}`
              : `${monthLabel(body.day).split(' ')[0]}, dari ${line.count} lead iklan.`,
      source: `Iklan · CRM dan biaya iklan mingguan, ${on}`,
    });
  }
  if (body.cost) {
    const k = body.cost;
    const month = dayMonth(`${body.day.slice(0, 7)}-01`).split(' ')[1];
    rows.push({
      key: 'biaya',
      icon: 'coins',
      title: 'Biaya tim agen kemarin',
      value: rupiah(k.yesterdayIdr),
      compare: k.monthAvgIdr === null ? 'Rata-rata harian bulan ini belum ada: hari pertama bulan.' : `Rata-rata harian ${month} ${rupiah(k.monthAvgIdr)}`,
      source: `Log biaya platform agen, ${on}`,
    });
  } else unread += 1;
  return <ResultsView caption={`${wd}, ${dayMonth(day)}. Pembanding: ${wd} sebelumnya atau target.`} rows={rows} note={unread > 0 ? `${unread} baris belum bisa dibaca, bukan nol` : undefined} />;
}

/** "Info lainnya": each built agent that a person switched off or whose boss locked it, then the two questions that stay closed until their switch is on. */
export async function BriefingOther(b: B) {
  const body = bodyOf(b);
  const gbp: InfoRow = body.gbp === true
    ? { key: 'ulasan', question: TQ.reviewsIn, chip: 'Belum ada data, bukan nol', text: 'Google Business Profile aktif, tetapi ulasan yang diteruskan ke CS belum dihitung di briefing ini. Isi dan nama pengulas tidak ditampilkan di sini.' }
    : { key: 'ulasan', question: TQ.reviewsIn, chip: 'Ulasan Google belum dibuka', text: 'Dibuka setelah Google Business Profile aktif. Isi dan nama pengulas tetap disembunyikan dari briefing.' };
  const kt = await KepalaTimInfo({ manage: b.brief.manage, now: b.run.now });
  return <OffAgentsView rows={body.off} info={[gbp, kt]} />;
}

// ---------- List ----------

export async function ListHeadline() {
  const tim = await timOfRequest();
  return <Sentence sentence={listHeadline(tim.rows)} />;
}

export async function ListKpis() {
  const tim = await timOfRequest();
  const now = tim.at;
  const built = tim.rows.filter((r) => r.built);
  const normal = built.filter((r) => r.status === 'BERJALAN').length;
  const check = tim.rows.filter((r) => r.needsCheck);
  const run = paceOf(tim.teamSpentIdr, tim.teamCapIdr, now);
  const notBuilt = tim.rows.length - built.length;
  const ok = approvalKpi(tim.approval);
  // "Kemarin 8 dari 11" from the daily snapshot; no snapshot yet is said, a snapshot that could not be read is left out.
  const yesterday = tim.yesterday === undefined ? [] : [tim.yesterday === null ? 'Belum ada data kemarin' : `Kemarin ${tim.yesterday.normal} dari ${tim.yesterday.of}`];
  return (
    <>
      <KpiStrip
        items={[
          {
            question: TQ.cost,
            icon: 'coins',
            value: rupiah(tim.teamSpentIdr),
            lines: [
              tim.teamCapIdr === null ? 'Plafon tim belum diatur' : capPercent(tim.teamSpentIdr, tim.teamCapIdr) === null ? `Plafon tim ${rupiah(tim.teamCapIdr)}` : `${capPercent(tim.teamSpentIdr, tim.teamCapIdr)}% dari plafon ${rupiah(tim.teamCapIdr)}`,
              ...(run ? [`${run.over ? 'Di atas' : 'Di bawah'} laju plafon berjalan ${rupiah(run.runningCap)}`] : []),
            ],
            warn: run?.over === true,
            short: 'Biaya bulan ini',
            detail: tim.teamCapIdr === null ? 'Plafon tim belum diatur' : capPercent(tim.teamSpentIdr, tim.teamCapIdr) === null ? `Plafon tim ${rupiah(tim.teamCapIdr)}` : `${capPercent(tim.teamSpentIdr, tim.teamCapIdr)}% dari plafon ${rupiah(tim.teamCapIdr)}`,
          },
          { question: TQ.approvalKpi, icon: 'check', value: ok.value, lines: ok.lines, short: 'Hasil disetujui', detail: ok.lines[0] ?? '' },
          { question: TQ.normal, icon: 'play', value: `${normal} dari ${built.length}`, lines: [breakdown(built) || 'Tidak ada yang bermasalah', ...(notBuilt > 0 ? [`${notBuilt} agen belum dibangun`] : []), ...yesterday], short: 'Agen berjalan', detail: yesterday[0] ?? (breakdown(built) || 'Tidak ada yang bermasalah') },
          { question: TQ.check, icon: 'warning', value: `${check.length} agen`, lines: [check.map((r) => r.name).join(', ') || 'Tidak ada', 'Lihat daftar di bawah'], warn: check.length > 0, short: 'Perlu dicek', detail: check.map((r) => r.name).join(', ') || 'Tidak ada' },
        ]}
      />
      <p className="type-caption mt-2 text-text-2">
        Biaya: log platform agen, tanpa belanja iklan, 1 s.d. {dayMonth(wibDate(now))} (hari ini belum lengkap). Persetujuan: inbox, {windowText(now)}. Data per {wibClock(now)}.
      </p>
    </>
  );
}

/** What the switch says, so it never contradicts the status chip. */
function switchWord(r: TimRow, stopped: boolean): string {
  if (stopped) return r.chip === 'DIKUNCI_ATASAN' ? 'Mati' : 'Dijeda';
  return r.chip === 'AKTIF' ? 'Aktif' : 'Menyala';
}

/**
 * The switch of one agent, or what stands in for it. The rules are rules.ts's, asked again by the action. "Dikunci <peran>" is
 * written only when a lock row exists; an unreadable lock table fails closed (disabled, no caption).
 */
export function controlFor(r: TimRow, access: TeamAccess): React.ReactNode {
  if (!r.built) return <span className="text-text-2">Belum ada saklar</span>;
  // A switch that reads "Menyala" beside an agent that cannot run says two things at once: the reason takes its place.
  if (r.offReason) return <span className="text-text-2">{r.offReason}</span>;
  const stopped = r.chip === 'DIHENTIKAN' || r.chip === 'DIKUNCI_ATASAN';
  const agent = { id: r.id, bossRole: r.bossRole };
  const mayStart = canSwitchOn(access, agent, r.lock);
  const may = !r.lockUnreadable && (stopped ? mayStart : canStop(access, agent));
  const caption = stopped && !mayStart && r.lock && !r.lockUnreadable ? roleName(r.lock.lockedByRole) : undefined;
  return <AgentSwitch id={r.id} name={r.name} on={!stopped} word={switchWord(r, stopped)} canChange={may} locked={caption} startAction={startAgentAction} stopAction={stopAgentAction} />;
}

export function rowView(r: TimRow, access: TeamAccess, now: Date): AgentRowView {
  const run = pace(r.capIdr, now);
  const hidden = r.lastWork?.sensitive && !maySeeSensitive(access, r);
  return {
    id: r.id,
    name: r.name,
    boss: roleOf(r),
    status: r.status,
    lastAt: r.lastWork ? waktuPendek(r.lastWork.at) : null,
    lastUnreadable: r.lastUnreadable,
    lastText: r.lastWork && !hidden ? workSentence(r.lastWork) : null,
    lastHidden: hidden ? `Memuat nama atau data pribadi; hanya ${roleOf(r)} yang melihat.` : null,
    approval: approvalCell(r.approval, { built: r.built, off: r.status === 'MATI' }),
    needsCheck: r.needsCheck,
    nearCap: r.built && isNearCap(capPercent(r.spentIdr, r.capIdr)),
    spent: rupiah(r.spentIdr),
    cap: r.capIdr === null ? null : rupiah(r.capIdr),
    percent: capPercent(r.spentIdr, r.capIdr),
    pacePct: r.capIdr && run !== null ? (run / r.capIdr) * 100 : null,
    control: controlFor(r, access),
  };
}

export async function ListTable({ access, filter }: { access: TeamAccess; filter: Filter }) {
  const tim = await timOfRequest();
  const counts = { semua: tim.rows.length, dicek: tim.rows.filter((r) => matches(r, 'dicek')).length, dijeda: tim.rows.filter(isPausedOrOff).length };
  const shown = sortAgents(tim.rows.filter((r) => matches(r, filter)));
  const stopAll =
    access.manage || access.stop ? (
      <Link variant="secondary" href="/tim-ai?hentikan=semua" className="gap-2">
        {TQ.stopAll}
        <PowerIcon />
      </Link>
    ) : null;
  return (
    <>
      <ListHeading />
      <ListCard bar={<FilterBar counts={counts} current={filter} stopAll={stopAll} />}>
        <TeamList rows={shown.map((r) => rowView(r, access, tim.at))} />
      </ListCard>
      {stopAll ? (
        <section className="rounded-hm bg-paper p-4 @min-[64rem]:hidden">
          <h2 className="type-h2">Perlu menghentikan semua agen?</h2>
          <p className="mt-2">Setiap agen dimatikan lewat saklarnya sendiri, termasuk yang menjawab WhatsApp. Tanya AI tetap berjalan. Anda akan diminta konfirmasi sekali lagi.</p>
          <div className="mt-3">{stopAll}</div>
        </section>
      ) : null}
    </>
  );
}

// ---------- Detail ----------

const OUTCOME: Record<string, { kind: ChipKind; text: string }> = { DONE: { kind: 'complete', text: 'Selesai' }, FAILED: { kind: 'failed', text: 'Gagal' } };
const outcomeChip = (o: string) => OUTCOME[o] ?? { kind: 'plain' as ChipKind, text: o.toLowerCase().replace(/_/g, ' ') };

export async function AgentHeadBlock({ id, access }: { id: string; access: TeamAccess }) {
  const tim = await timOfRequest();
  const r = tim.rows.find((x) => x.id === id);
  if (!r) return null;
  const rejection = await rejectionOf(prisma, r, tim.at);
  const headline = agentHeadline({ name: r.name, status: r.status, percent: capPercent(r.spentIdr, r.capIdr), lastAt: r.lastWork ? waktuPendek(r.lastWork.at) : null, lastUnreadable: r.lastUnreadable, rejection });
  return (
    <AgentHead
      id={id}
      crumb={
        <>
          <Link href="/tim-ai">Tim agen AI</Link> / Agen {r.name}
        </>
      }
      name={r.name}
      description={r.description}
      boss={roleOf(r)}
      chips={
        <>
          <Chip kind={STATUS[r.status].kind}>{STATUS[r.status].text}</Chip>
          {r.lock ? <Chip kind="hold">Dikunci {roleName(r.lock.lockedByRole)}</Chip> : null}
          {r.needsCheck ? <Chip kind="attention">Perlu dicek</Chip> : null}
          {r.built && isNearCap(capPercent(r.spentIdr, r.capIdr)) ? <Chip kind="partial">Hampir habis</Chip> : null}
          {r.approval && isOftenRejected(r.approval.percent) && r.status !== 'MATI' ? <Chip kind="rejected">Sering ditolak</Chip> : null}
        </>
      }
      headline={headline}
      control={r.built ? controlFor(r, access) : null}
      caption={!r.built ? 'Agen ini belum dibangun, jadi belum ada saklar.' : r.offReason ? 'Saklar agen muncul di sini setelah itu selesai.' : switchCaption(r.id)}
    />
  );
}

export async function CostBlock({ id, now }: { id: string; now: Date }) {
  const tim = await timOfRequest();
  const r = tim.rows.find((x) => x.id === id);
  if (!r) return null;
  const today = wibDate(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const prevStart = `${addDays(monthStart, -1).slice(0, 7)}-01`;
  const days = Number(today.slice(8, 10));
  const prevEnd = addDays(prevStart, days) < monthStart ? addDays(prevStart, days) : monthStart;
  // A failed read is said so; a month without spend is simply not written.
  const prev = await agentSpendBetween(prisma, id, new Date(`${prevStart}T00:00:00+07:00`), new Date(`${prevEnd}T00:00:00+07:00`)).then(fromMicro, () => null);
  const run = paceOf(r.spentIdr, r.capIdr, now);
  return (
    <CostView
      m={{
        spent: rupiah(r.spentIdr),
        cap: r.capIdr === null ? null : rupiah(r.capIdr),
        percent: capPercent(r.spentIdr, r.capIdr),
        pacePct: run && r.capIdr ? (run.runningCap / r.capIdr) * 100 : null,
        lastMonth: prev === null ? 'Periode sama bulan lalu tidak terbaca.' : prev > 0 ? `${dayMonth(prevStart).split(' ')[1]} periode sama ${rupiah(prev)}.` : null,
        runningCap: run ? rupiah(run.runningCap) : null,
        over: run?.over ?? null,
        upTo: dayMonth(addDays(today, -1)),
        today: dayMonth(today),
        source: `Log biaya platform agen, 1 s.d. ${dayMonth(today)}. Data per ${wibClock(now)}.`,
      }}
    />
  );
}

/** What an agent used, as the labels the log line carries (a stored list that is not the expected shape is left out, never shown raw). */
function sourceLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => (typeof x === 'object' && x !== null && typeof (x as { label?: unknown }).label === 'string' ? [(x as { label: string }).label] : []));
}

/** The work log in sentences, with what each line used. A line with names is counted, not shown, to a reader without the agent's access. */
export async function LogBlock({ id, now, access, bossRole }: { id: string; now: Date; access: TeamAccess; bossRole: string }) {
  const log = await prisma.agentWorkLog.findMany({ where: { agentId: id }, orderBy: { at: 'desc' }, take: 10 });
  const may = maySeeSensitive(access, { bossRole });
  const seen = log.filter((l) => !l.sensitive || may);
  const rows: LogRow[] = seen.map((l) => ({ id: l.id, at: waktuPendek(l.at), text: workSentence(l), outcome: outcomeChip(l.outcome), sources: sourceLabels(l.sources), dataAt: `${wibClock(l.at)} WIB` }));
  return <LogView rows={rows} hidden={log.length - seen.length} stamp={`Log kerja platform agen, ${log.length} entri terakhir. Data per ${wibClock(now)}.`} />;
}

/** "Hasil disetujui, 30 hari" of one agent, against the target and the team's average. */
export async function ApprovalBlock({ id }: { id: string }) {
  const tim = await timOfRequest();
  const r = tim.rows.find((x) => x.id === id);
  if (!r) return null;
  if (!r.approval) return <CardState title={TQ.approval} status={{ state: 'empty', reason: 'Angka persetujuan belum bisa dibaca sekarang. Ini bukan nol. Muat ulang sebentar lagi.' }} />;
  const cell = approvalCell(r.approval, { built: r.built, off: r.status === 'MATI' });
  return <ApprovalView m={{ value: cell.value, lines: cell.lines, often: cell.often, note: approvalNote(r.approval, tim.approval), source: `Inbox persetujuan, ${windowText(tim.at)}.` }} />;
}

/** "Apakah persetujuan membaik per minggu?": the weeks that exist, six before it says anything. */
export async function TrendBlock({ id }: { id: string }) {
  const tim = await timOfRequest();
  if (!tim.decisions) return <CardState title={TQ.trend} status={{ state: 'empty', reason: 'Angka persetujuan belum bisa dibaca sekarang. Ini bukan nol. Muat ulang sebentar lagi.' }} />;
  const t = trendOf(tim.decisions, tim.at, id);
  return <TrendView m={{ enough: t.enough, verdict: t.verdict ? verdictText(t.verdict) : null, sentence: trendSentence(t), source: `Inbox persetujuan. Data per ${wibClock(tim.at)}.` }} />;
}

/** The latest approved and the latest rejected item of the agent, for the two agents whose results carry a recorded decision. */
export async function ExamplesBlock({ id }: { id: string }) {
  type Item = { title: string; at: Date; note: string | null };
  const find = async (rejected: boolean): Promise<Item | null> => {
    if (id === 'konten') {
      const r = await prisma.contentItem.findFirst({ where: { status: rejected ? 'REJECTED' : { in: ['APPROVED', 'TAYANG'] }, decidedAt: { not: null } }, orderBy: { decidedAt: 'desc' }, select: { title: true, decidedAt: true, rejectNote: true } });
      return r?.decidedAt ? { title: r.title, at: r.decidedAt, note: r.rejectNote } : null;
    }
    const r = await prisma.adVariant.findFirst({ where: { status: rejected ? 'REJECTED' : { in: ['APPROVED', 'LIVE', 'ENDED'] }, decidedAt: { not: null } }, orderBy: { decidedAt: 'desc' }, select: { headline: true, decidedAt: true, rejectNote: true } });
    return r?.decidedAt ? { title: r.headline, at: r.decidedAt, note: r.rejectNote } : null;
  };
  const [ok, no] = await Promise.all([find(false), find(true)]);
  const rows: Example[] = [];
  if (ok) rows.push({ kind: 'approved', chip: `Disetujui ${waktuPendek(ok.at)}`, title: ok.title });
  if (no) rows.push({ kind: 'rejected', chip: `Ditolak ${waktuPendek(no.at)}`, title: no.title, note: no.note ?? undefined });
  return <ExamplesView rows={rows} />;
}

const dayYear = (at: Date) => `${dayMonth(wibDate(at))} ${wibDate(at).slice(0, 4)}`;
const short = (s: string) => (s.length > 200 ? `${s.slice(0, 200)}...` : s);

export async function PlaybookBlock({ id, children }: { id: string; children?: (p: { inForce: number | null; drafts: { id: string; version: number; body: string; activate: boolean }[] }) => React.ReactNode }) {
  const [playbooks, tim] = await Promise.all([prisma.playbookVersion.findMany({ where: { agentId: id }, orderBy: { version: 'desc' }, take: 20 }), timOfRequest()]);
  const approved = playbooks.filter((p) => p.approvedAt);
  const inForce = approved[0] ?? null;
  const rows: PlaybookRow[] = approved.map((p) => ({
    id: p.id,
    version: p.version,
    body: p === inForce ? p.body : short(p.body),
    since: p === inForce ? `Berlaku sejak ${dayYear(p.approvedAt as Date)}.` : `Disetujui ${dayYear(p.approvedAt as Date)}, sudah diganti versi lebih baru.`,
  }));
  const drafts = playbooks.filter((p) => !p.approvedAt).map((p) => ({ id: p.id, version: p.version, body: p.body, activate: p.activateOnApproval }));
  return (
    <PlaybookView agent={tim.rows.find((r) => r.id === id)?.name ?? id} rows={rows} empty={inForce ? null : 'Belum ada playbook yang disetujui.'}>
      {children?.({ inForce: inForce?.version ?? null, drafts })}
    </PlaybookView>
  );
}


/**
 * The agent's own suggestion (PDF pages 24 and 25): the rule its rejected work names most, as a sentence. "Terima" makes the normal
 * playbook draft (it still waits in the inbox); "Abaikan" keeps a note. Nothing renders when there is no suggestion.
 */
export async function SuggestionBlock({ id, name, access, bossRole, now }: { id: string; name: string; access: TeamAccess; bossRole: string; now: Date }) {
  const s = await selfSuggestion(prisma, id, now);
  if (!s) return null;
  const may = access.manage || access.role === bossRole;
  const form = `abaikan-${id}`;
  const BTN = 'inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-control px-5 font-semibold';
  return (
    <SuggestionView
      title={TQ.suggestion(name)}
      text={s.text}
      basis={`Dasar: ${s.n} dari ${s.of} penolakan dalam 30 hari karena ${ruleName(s.rule)}. Sumber: inbox persetujuan, ${dayMonth(s.from)} s.d. ${dayMonth(s.to)}, data per ${wibClock(now)}.`}
      approver={roleName('DIREKTUR')}
      below={
        may ? (
          <label className="mt-3 flex flex-col gap-1">
            <span className="type-caption text-text-2">Alasan mengabaikan (wajib untuk Abaikan)</span>
            <input form={form} name="catatan" required maxLength={300} className="min-h-12 w-full rounded-control border border-ink bg-paper px-3 text-ink" />
          </label>
        ) : null
      }
    >
      {may ? (
        <>
          <Act action={acceptSuggestionAction} hidden={{ agent: id, aturan: s.rule }} className="m-0">
            <button type="submit" className={`${BTN} bg-data text-paper`}>
              <CheckCircleIcon className="size-5" />
              Terima
            </button>
          </Act>
          <form id={form} action={ignoreSuggestionAction} className="m-0">
            <input type="hidden" name="agent" value={id} />
            <input type="hidden" name="aturan" value={s.rule} />
            <button type="submit" className={`${BTN} border border-ink bg-paper text-ink`}>
              Abaikan
            </button>
          </form>
        </>
      ) : null}
    </SuggestionView>
  );
}

/** AK-9b: the Kepala Tim's proposal to raise this agent's cap to the end of the month: decided here, or opened from the inbox. */
export async function CapProposalBlock({ id, access }: { id: string; access: TeamAccess }) {
  const p = await prisma.capProposal.findFirst({ where: { agentId: id, decidedAt: null } });
  if (!p) return null;
  return (
    <Section title={TQ.proposals}>
      <p>
        Naikkan plafon dari {rupiah(fromMicro(p.previousCapMicroIdr))} ke {rupiah(fromMicro(p.capMicroIdr))} untuk sisa {monthLabel(`${p.month}-01`).split(' ')[0]}. Biaya bulan ini {rupiah(fromMicro(p.spentMicroIdr))}, 7 hari terakhir {rupiah(fromMicro(p.weekMicroIdr))}, akhir bulan diperkirakan {rupiah(fromMicro(p.projectedMicroIdr))}.
      </p>
      <p className="text-text-2">Usulan agen Kepala Tim, {NOT_A_DECISION}. Menyetujui tidak mengubah saklar atau kunci agen. Plafon kembali ke angka semula bulan depan.</p>
      {access.manage ? (
        <div className="flex flex-wrap gap-3">
          <Act action={decideCapAction} hidden={{ agent: id, usulan: p.id, aksi: 'setuju' }} className="m-0">
            <Submit>Setujui plafon baru</Submit>
          </Act>
          <Act action={decideCapAction} hidden={{ agent: id, usulan: p.id, aksi: 'tolak' }} className="m-0">
            <Submit tone="secondary">Tolak</Submit>
          </Act>
        </div>
      ) : (
        <p className="text-text-2">Diputuskan oleh peran yang mengelola tim agen.</p>
      )}
    </Section>
  );
}
