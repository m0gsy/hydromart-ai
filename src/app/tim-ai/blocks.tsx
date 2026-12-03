// AK-4d: the live blocks of the Tim AI screens. Each is a server component that reads what it needs, builds a view model and
// hands it to the presentational view (views.tsx). Each sits in its own Suspense on its page, and a read that fails is that
// block's own state: never a crash, and never a 0 that was not read.
import { Chip, DataState, type ChipKind } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { decided, isNearCap, isOftenRejected, trendOf, windows } from '@/lib/agents/angka';
import { RULE_TEXT } from '@/lib/content/labels';
import { approvalCell, approvalKpi, mainRejectRule, approvalNote, trendSentence, verdictText, windowText } from '@/lib/agents/angka-text';
import { canStop, canSwitchOn, fromMicro, type TeamAccess } from '@/lib/agents/rules';
import { maySeeSensitive, workSentence } from '@/lib/agents/work-text';
import { agentSpendBetween } from '@/lib/agents/spend';
import { scoredLeads, teamCostYesterday } from '@/lib/agents/tim-day';
import { timOfRequest, type TimRow } from '@/lib/agents/tim-load';
import { agentHeadline, breakdown, briefingHeadline, capDate, capPercent, contactSentence, isPausedOrOff, listHeadline, matches, pace, sortAgents, paceOf, STATUS, type Filter } from '@/lib/agents/tim';
import { addDays, dayLabel, dayMonth, hariSingkat, rupiah, waktuPendek, wibClock, wibDate, weekdayName } from '@/lib/read/format';
import { roleName } from '@/lib/role-name';
import type { Run } from '@/lib/read/load';
import { readCrm, readInbox } from '@/lib/ringkasan/inbox';
import { orderDecisions, type AiDecision } from '@/lib/ringkasan/model';
import { readOnTime, ON_TIME_TARGET, type OnTime } from '@/lib/crm/board';
import { Link } from '@/components/ui';
import { PowerIcon } from '@/components/icons';

import { AlertsView, CardState, Card, Counters, DataBar, DecisionsView, Sentence, type AlertRow, type Counter, type DecisionRow } from '../ringkasan/views';
import { AgentSwitch } from './agent-switch';
import { startAgentAction, stopAgentAction } from './actions';
import { SWITCH_CAPTION, TQ } from './questions';
import { AgentHead, ApprovalView, CostView, ExamplesView, FilterBar, KpiStrip, ListCard, ListHeading, LogView, OffAgentsView, PlaybookView, ResultsView, TeamList, TrendView, type AgentRowView, type Example, type LogRow, type PlaybookRow, type ResultRow } from './views';

type B = { run: Run; session: Pick<Session, 'token' | 'role'> };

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

const dayDate = (day: string) => new Date(`${day}T12:00:00+07:00`);
const roleOf = (r: TimRow) => roleName(r.bossRole);

/** The legal entities whose CRM counts this person may read; null when they may read none. */
async function crmIds(b: B): Promise<string[] | null> {
  const crm = await readCrm(b.run, b.session);
  return crm.kind === 'full' || crm.kind === 'aggregate' ? crm.legalEntities.map((e) => e.id) : null;
}

async function onTime(b: B): Promise<OnTime | null> {
  const ids = await crmIds(b);
  return ids ? readOnTime(prisma, ids, new Date(b.run.now)) : null;
}

// ---------- Briefing ----------

/** "<N> hal menunggu keputusan Anda pagi ini." and, for those who may read CRM counts, the first-contact sentence. */
export async function BriefingHeadline(b: B) {
  const [inbox, m] = await Promise.all([readInbox(b.run, b.session), onTime(b).catch(() => null)]);
  const waiting = inbox.ai === 'failed' ? null : inbox.ai.length;
  const sentence = [briefingHeadline(waiting), contactSentence(m)].filter(Boolean).join(' ');
  return <Sentence sentence={sentence} />;
}

/** "Data per HH.MM WIB. Dihitung ... saat Anda membuka halaman ini": a figure made now is never stale. */
export function BriefingBar({ now }: { now: number }) {
  return <DataBar stale={false} label={`Data per ${wibClock(now)}. Dihitung agen Kepala Tim saat Anda membuka halaman ini, dari CRM, inbox persetujuan, dan platform agen.`} />;
}

export async function BriefingCounters(b: B) {
  const [inbox, tim, m] = await Promise.all([readInbox(b.run, b.session), timOfRequest().catch(() => null), onTime(b).catch(() => null)]);
  const ids = await crmIds(b).catch(() => null);
  const items: Counter[] = [
    { value: inbox.ai === 'failed' ? null : inbox.ai.length, label: 'Perlu keputusan Anda' },
    { value: tim ? tim.rows.filter((r) => r.needsCheck).length : null, label: 'Agen perlu dicek', warn: true },
  ];
  // CRM counters only for those who may read CRM counts; "5 dari 7" is a text, not a count.
  if (ids) {
    items.push({ value: m ? m.of : null, label: 'Lead baru kemarin' });
    items.push({ value: m ? `${m.onTime} dari ${m.of}` : null, label: 'Dikontak dalam 2 jam kerja' });
  }
  return <Counters items={items} />;
}

export async function BriefingDecide(b: B) {
  const inbox = await readInbox(b.run, b.session);
  const notes: string[] = [];
  const ai: AiDecision[] = [];
  if (inbox.ai === 'failed') notes.push('Inbox AI belum bisa dibaca');
  else {
    for (const i of inbox.ai) ai.push({ kind: 'ai', id: `${i.kind}:${i.id}`, title: i.title, meta: `Diajukan ${waktuPendek(i.createdAt)} · jatuh tempo ${waktuPendek(i.dueAt)}`, dueAt: i.dueAt.getTime(), overdue: i.overdue, href: '/inbox' });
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

/** One card per agent that needs a check by today's rule: cost at 90 % of its cap, or its latest work failed. */
export async function BriefingAttention(b: B) {
  const tim = await timOfRequest();
  const now = new Date(b.run.now);
  const today = wibDate(now);
  const stamp = `Data per ${wibClock(now)}`;
  const rows: AlertRow[] = tim.rows
    .filter((r) => r.needsCheck)
    .map((r) => {
      const cost = r.reasons.some((x) => x.kind === 'cost');
      const failed = r.reasons.some((x) => x.kind === 'failed');
      const date = cost ? capDate(r.spentIdr, r.capIdr, r.weekSpentIdr, now) : null;
      const costBody = `${rupiah(r.spentIdr)} dari ${rupiah(r.capIdr as number)} per ${dayMonth(today)}.${date ? ` Dengan laju 7 hari terakhir, plafon terlewati sekitar ${dayMonth(date)} dan agen berhenti otomatis.` : ''}`;
      const failText = `Kerja terakhir agen ${r.name} gagal, ${r.lastWork ? waktuPendek(r.lastWork.at) : 'waktunya tidak tercatat'}.`;
      return {
        key: r.id,
        title: cost ? `Agen ${r.name} di ${capPercent(r.spentIdr, r.capIdr)}% plafon bulan ini` : failText,
        body: cost ? (failed ? `${costBody} ${failText}` : costBody) : 'Buka halaman agen untuk melihat log kerjanya.',
        source: [cost ? `Sumber: log biaya platform agen. ${stamp}` : '', failed ? `Sumber: log kerja platform agen. ${stamp}` : ''].filter(Boolean).join(' ') + '.',
        action: { label: r.name, href: `/tim-ai/${r.id}` },
      };
    });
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

/** "Hasil kerja tim kemarin": only the rows whose figures exist today. A row that could not be read is said, not left as 0. */
export async function BriefingResults(b: B) {
  const now = new Date(b.run.now);
  const day = addDays(wibDate(now), -1);
  const ids = await crmIds(b).catch(() => null);
  const [scored, m, cost] = await Promise.allSettled([ids ? scoredLeads(prisma, ids, now) : Promise.reject(new Error('no crm')), ids ? readOnTime(prisma, ids, now) : Promise.reject(new Error('no crm')), teamCostYesterday(prisma, now)]);
  const rows: ResultRow[] = [];
  let unread = 0;
  const crmSource = `Sumber: CRM, ${hariSingkat(dayDate(day))}.`;
  if (scored.status === 'fulfilled') {
    rows.push({ key: 'skor', icon: 'tray', title: 'Lead baru disaring dan diberi skor', value: `${scored.value.n} lead`, compare: `${weekdayName(day)} lalu ${scored.value.lastWeek.n} lead`, source: crmSource });
  } else if (ids) unread += 1;
  if (m.status === 'fulfilled' && m.value.of > 0) {
    const v = m.value;
    rows.push({
      key: 'kontak',
      icon: 'clock',
      title: 'Kontak pertama dalam 2 jam kerja',
      value: `${v.onTime} dari ${v.of}`,
      compare: `${Math.round((v.onTime / v.of) * 100)}%; target ${ON_TIME_TARGET}%${v.complete ? '' : '. Belum lengkap: ada lead yang masih dalam jam kerja kontak.'}`,
      source: crmSource,
    });
  } else if (m.status === 'rejected' && ids) unread += 1;
  if (cost.status === 'fulfilled') {
    const c = cost.value;
    const month = dayMonth(`${wibDate(now).slice(0, 7)}-01`).split(' ')[1];
    rows.push({
      key: 'biaya',
      icon: 'coins',
      title: 'Biaya tim agen kemarin',
      value: rupiah(c.yesterdayIdr),
      compare: c.monthAvgIdr === null ? 'Rata-rata harian bulan ini belum ada: hari pertama bulan.' : `Rata-rata harian ${month} ${rupiah(c.monthAvgIdr)}`,
      source: `Sumber: log biaya platform agen, ${hariSingkat(dayDate(day))}.`,
    });
  } else unread += 1;
  if (rows.length === 0) return <CardState title={TQ.results} status={{ state: 'empty', reason: `Belum ada angka kemarin yang bisa dibaca. Ini bukan nol.` }} />;
  return <ResultsView caption={`${dayLabel(day)}. Pembanding: hari yang sama minggu lalu, target, atau rata-rata bulan ini.`} rows={rows} note={unread > 0 ? `${unread} baris belum bisa dibaca, bukan nol` : undefined} />;
}

/** "Info lainnya": each built agent that a person switched off, or whose boss locked it. Nothing to show, nothing rendered. */
export async function BriefingOther() {
  const tim = await timOfRequest();
  const rows = tim.rows
    .filter((r) => r.built && (r.chip === 'DIHENTIKAN' || r.chip === 'DIKUNCI_ATASAN'))
    .map((r) => {
      const since = r.lockedAt ?? r.offSince;
      return { id: r.id, name: r.name, text: `Agen ini dimatikan${r.lock ? ` ${roleName(r.lock.lockedByRole)}` : ''}${since ? ` sejak ${dayMonth(wibDate(since))}` : ''}.` };
    });
  return rows.length === 0 ? null : <OffAgentsView rows={rows} />;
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
          <p className="mt-2">Setiap agen dimatikan lewat saklarnya sendiri. Tanya AI tetap berjalan. Anda akan diminta konfirmasi sekali lagi.</p>
          <div className="mt-3">{stopAll}</div>
        </section>
      ) : null}
    </>
  );
}

// ---------- Detail ----------

const OUTCOME: Record<string, { kind: ChipKind; text: string }> = { DONE: { kind: 'complete', text: 'Selesai' }, FAILED: { kind: 'failed', text: 'Gagal' } };
const outcomeChip = (o: string) => OUTCOME[o] ?? { kind: 'plain' as ChipKind, text: o.toLowerCase().replace(/_/g, ' ') };

/** For an agent flagged "Sering ditolak": its rejections over 30 days and the rule most of them name (read for posts and ads only; a failed read leaves the cause out). */
async function rejectionOf(r: TimRow, now: Date): Promise<{ n: number; of: number; cause: string | null } | undefined> {
  const a = r.approval;
  if (!a || !r.built || r.status === 'MATI' || !isOftenRejected(a.percent)) return undefined;
  const n = a.counts.rejected + a.counts.revisi;
  const w = windows(now).current;
  const where = { status: 'REVISI' as const, decidedAt: { gte: new Date(`${w.from}T00:00:00+07:00`), lt: new Date(`${addDays(w.to, 1)}T00:00:00+07:00`) } };
  const rules =
    r.id === 'konten' ? await prisma.contentItem.findMany({ where: { ...where, author: { not: 'PERSON' } }, select: { rejectRule: true } }).catch(() => null)
    : r.id === 'iklan' ? await prisma.adVariant.findMany({ where: { ...where, author: { not: 'PERSON' } }, select: { rejectRule: true } }).catch(() => null)
    : null;
  const top = rules ? mainRejectRule(rules.map((x) => x.rejectRule), n) : null;
  return { n, of: decided(a.counts), cause: top ? (RULE_TEXT[top] ?? null) : null };
}

export async function AgentHeadBlock({ id, access }: { id: string; access: TeamAccess }) {
  const tim = await timOfRequest();
  const r = tim.rows.find((x) => x.id === id);
  if (!r) return null;
  const rejection = await rejectionOf(r, tim.at);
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
      caption={r.built ? SWITCH_CAPTION : 'Agen ini belum dibangun, jadi belum ada saklar.'}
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

export async function PlaybookBlock({ id, children }: { id: string; children?: (p: { inForce: number | null; drafts: { id: string; version: number; body: string }[] }) => React.ReactNode }) {
  const [playbooks, tim] = await Promise.all([prisma.playbookVersion.findMany({ where: { agentId: id }, orderBy: { version: 'desc' }, take: 20 }), timOfRequest()]);
  const approved = playbooks.filter((p) => p.approvedAt);
  const inForce = approved[0] ?? null;
  const rows: PlaybookRow[] = approved.map((p) => ({
    id: p.id,
    version: p.version,
    body: p === inForce ? p.body : short(p.body),
    since: p === inForce ? `Berlaku sejak ${dayYear(p.approvedAt as Date)}.` : `Disetujui ${dayYear(p.approvedAt as Date)}, sudah diganti versi lebih baru.`,
  }));
  const drafts = playbooks.filter((p) => !p.approvedAt).map((p) => ({ id: p.id, version: p.version, body: p.body }));
  return (
    <PlaybookView agent={tim.rows.find((r) => r.id === id)?.name ?? id} rows={rows} empty={inForce ? null : 'Belum ada playbook yang disetujui.'}>
      {children?.({ inForce: inForce?.version ?? null, drafts })}
    </PlaybookView>
  );
}

