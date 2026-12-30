import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Card, Wait } from '@/app/ringkasan/views';
import { Reload } from '@/components/reload';
import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { RULE_AGENTS } from '@/lib/agents/feature';
import { flagLinks, mayViewFlags } from '@/lib/agents/finance/view';
import { RULE } from '@/lib/agents/labels';
import { machineConfigured } from '@/lib/agents/machine';
import { isOpsAgent, mayViewOpsFlags, OPS_RULE, opsLinks } from '@/lib/agents/ops/view';
import { fromMicro, NOT_A_DECISION, type TeamAccess } from '@/lib/agents/rules';
import { timOfRequest } from '@/lib/agents/tim-load';
import { authConfig } from '@/lib/auth/config';
import type { Session } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { longDate, rupiah, wibClock, wibDate } from '@/lib/read/format';
import { depotsOf, readerFor, SCOPE_PATH } from '@/lib/read/load';

import { AssistStatus } from '../../asisten/draf-status';
import { Act, Area, Field, one, Submit } from '../../calon-mitra/ui';
import { approvePlaybookAction, approveTargetAction, draftPlaybookAction, financeSettingsAction, flagAction, opsFlagAction, setCapAction } from '../actions';
import { AgentHeadBlock, ApprovalBlock, CapProposalBlock, CostBlock, ExamplesBlock, LogBlock, PlaybookBlock, Safe, SuggestionBlock, TrendBlock } from '../blocks';
import { AgentLayout } from '../compose';
import { TQ } from '../questions';
import { RejectTargetForm } from '../target-form';
import { gate, openTeam, Result, TimFrame } from '../ui';
import { AnchorTabs, Section } from '../views';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Detail agen' };

const AGENT = /^[a-z][a-z0-9-]{1,39}$/;

/** The weekly targets (Kepala Tim sets them, in force at once; aiTeamManage may reject one), in a card. */
async function Targets({ id, access }: { id: string; access: TeamAccess }) {
  const targets = await prisma.weeklyTarget.findMany({ where: { agentId: id }, orderBy: { weekStart: 'desc' }, take: 4 });
  return (
    <Section id="target" title="Target mingguan">
      <p className="text-text-2">{RULE_AGENTS.has(id) ? 'Agen ini bekerja menurut jadwal dan aturan tetap, jadi tidak diberi target mingguan.' : 'Target dari Kepala Tim berlaku otomatis tiap Senin, tanpa menunggu persetujuan. Anda bisa menolaknya di sini.'}</p>
      {targets.length === 0 ? RULE_AGENTS.has(id) ? null : (
        <EmptyNote title="Belum ada target" />
      ) : (
        targets.map((t) => {
          const p = t.proposal as { runs?: number; lastWeekRuns?: number };
          return (
            <div key={t.id}>
              <p>
                Minggu {longDate(t.weekStart)}: {p.runs ?? 0} pekerjaan (minggu sebelumnya {p.lastWeekRuns ?? 0}). {t.approvedAt && !t.approvedBy ? 'Berlaku otomatis.' : t.approvedAt ? `Disetujui ${longDate(wibDate(t.approvedAt))}.` : t.rejectedAt ? `Ditolak ${longDate(wibDate(t.rejectedAt))}: ${t.rejectedNote ?? ''}` : 'Menunggu persetujuan.'}
              </p>
              {!t.approvedBy && !t.rejectedAt && access.manage ? (
                <>
                  {t.approvedAt ? null : (
                    <Act action={approveTargetAction} hidden={{ agent: id, target: t.id }}>
                      <Submit tone="secondary">Setujui target</Submit>
                    </Act>
                  )}
                  <RejectTargetForm agent={id} target={t.id} />
                </>
              ) : null}
            </div>
          );
        })
      )}
    </Section>
  );
}

/** The cap form (whoever manages the team) and the team's cap, in a card of their own under the cost card. */
async function CapForm({ id, access }: { id: string; access: TeamAccess }) {
  const [tim, cap] = await Promise.all([timOfRequest(), prisma.agentSpendCap.findUnique({ where: { agentId: id } })]);
  return (
    <Section title="Plafon">
      <p>Plafon tim {tim.teamCapIdr === null ? 'belum diatur' : rupiah(tim.teamCapIdr)}; plafon global LLM tetap berlaku.</p>
      {access.manage ? (
        <Act action={setCapAction} hidden={{ agent: id }}>
          <Field label="Plafon bulanan (rupiah)" name="plafon" required defaultValue={cap ? fromMicro(cap.monthlyCapMicroIdr) : undefined} maxLength={9} />
          <Submit tone="secondary">Simpan plafon</Submit>
        </Act>
      ) : (
        <p className="text-text-2">Plafon diubah oleh peran yang mengelola tim agen.</p>
      )}
    </Section>
  );
}

type FlagRow = { id: string; rule: string; depot: string; period: string; severity: string; status: 'OPEN' | 'ACKNOWLEDGED' | 'DISMISSED'; links: { label: string; href: string }[] };

const depotName = (depots: { depotId: string; name: string }[], id: string) => depots.find((d) => d.depotId === id)?.name ?? `Depot ${id.slice(0, 8)}`;

/** The flags of an agent, newest first: what, where, when, the hydromart screen with the figures, and the two buttons for whoever answers for it. */
function FlagTable({ rows, action, mayAct, agent }: { rows: FlagRow[]; action: (form: FormData) => Promise<void>; mayAct: boolean; agent?: string }) {
  const hidden = (flag: string, to: string) => ({ flag, to, ...(agent ? { agent } : {}) });
  return (
    <DenseTable
      columns={[
        { key: 'rule', label: 'Aturan' },
        { key: 'depot', label: 'Depot' },
        { key: 'period', label: 'Periode' },
        { key: 'severity', label: 'Tingkat' },
        { key: 'see', label: 'Lihat angkanya' },
        { key: 'status', label: 'Status' },
      ]}
      rows={rows.map((f) => ({
        id: f.id,
        cells: {
          rule: f.rule,
          depot: f.depot,
          period: f.period,
          severity: f.severity === 'HIGH' ? 'Tinggi' : 'Sedang',
          see:
            f.links.length > 0
              ? f.links.map((l) => (
                  <a key={l.href} href={l.href} className="mr-3 underline">
                    {l.label}
                  </a>
                ))
              : '-',
          status:
            f.status === 'OPEN' && mayAct ? (
              <span className="flex gap-3">
                <Act action={action} hidden={hidden(f.id, 'ACKNOWLEDGED')} className="m-0">
                  <Submit tone="secondary">Sudah dilihat</Submit>
                </Act>
                <Act action={action} hidden={hidden(f.id, 'DISMISSED')} className="m-0">
                  <Submit tone="secondary">Tutup</Submit>
                </Act>
              </span>
            ) : f.status === 'OPEN' ? (
              'Menunggu'
            ) : f.status === 'ACKNOWLEDGED' ? (
              'Sudah dilihat'
            ) : (
              'Ditutup'
            ),
        },
      }))}
    />
  );
}

/** The flags of Stok Depot, Kepatuhan or SDM dan Operasional: seen by the agent's boss, head office, Direksi and SUPER_ADMIN. */
async function OpsFlags({ id, name, session, access, bossRole }: { id: string; name: string; session: Session; access: TeamAccess; bossRole: string }) {
  const title = `Tanda dari agen ${name}`;
  if (!mayViewOpsFlags(access.role, bossRole)) {
    return (
      <Section title={title}>
        <p>Tanda agen ini hanya dilihat atasannya, kantor pusat, Direksi dan SUPER_ADMIN.</p>
      </Section>
    );
  }
  const flags = await prisma.opsFlag.findMany({ where: { agentId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
  const scope = flags.some((f) => f.depotId) ? await readerFor(session).reader.answer(SCOPE_PATH, {}) : null;
  const depots = depotsOf(scope && (scope.kind === 'ok' || scope.kind === 'cached') ? scope.data : null);
  const webOrigin = authConfig()?.webOrigin ?? null;
  return (
    <Section title={title}>
      <p className="text-text-2">Agen ini hanya membaca. Tanda ini {NOT_A_DECISION}: buka layar hydromart untuk melihat angkanya sendiri, sesuai cakupan Anda. Tanda tidak hilang sendiri setelah masalahnya selesai: tutup lewat tombolnya.</p>
      {flags.length === 0 ? (
        <EmptyNote title="Belum ada tanda" />
      ) : (
        <FlagTable
          action={opsFlagAction}
          agent={id}
          mayAct={access.manage || access.role === bossRole}
          rows={flags.map((f) => ({
            ...f,
            rule: OPS_RULE[f.rule as keyof typeof OPS_RULE] ?? f.rule,
            depot: f.depotId ? depotName(depots, f.depotId) : f.depots ? `${f.depots} depot` : 'Seluruh jaringan',
            links: webOrigin ? opsLinks(f.rule, webOrigin) : [],
          }))}
        />
      )}
    </Section>
  );
}

/** Keuangan's flags and its rule settings: as they were, in cards. The flags are seen by finance, HQ, Direksi and SUPER_ADMIN only. */
async function Finance({ session, access, bossRole }: { session: Session; access: TeamAccess; bossRole: string }) {
  if (!mayViewFlags(access.role)) {
    return (
      <Section title="Tanda dari agen Keuangan">
        <p>Tanda kas hanya dilihat peran Keuangan, kantor pusat, Direksi dan SUPER_ADMIN.</p>
      </Section>
    );
  }
  const [flags, settings] = await Promise.all([prisma.financeFlag.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }), prisma.financeSettings.findUnique({ where: { id: 1 } })]);
  // Depot names, as far as the viewer's own scope reads them; a short id otherwise.
  const scope = flags.some((f) => f.depotId) ? await readerFor(session).reader.answer(SCOPE_PATH, {}) : null;
  const depots = depotsOf(scope && (scope.kind === 'ok' || scope.kind === 'cached') ? scope.data : null);
  const webOrigin = authConfig()?.webOrigin ?? null;
  return (
    <>
      <Section title="Tanda dari agen Keuangan">
        <p className="text-text-2">
          Agen ini hanya membaca. Tanda ini {NOT_A_DECISION}: buka layar hydromart untuk melihat angkanya sendiri, sesuai cakupan Anda. Pembayaran dan tagihan mitra lewat jatuh tempo belum dicek (angkanya belum ada).
        </p>
        {machineConfigured() ? null : (
          <p role="status" className="rounded-hm border border-dashed border-ink p-3">
            Pemindaian kas belum aktif: akun mesin web AI belum terpasang.
          </p>
        )}
        {flags.length === 0 ? (
          <EmptyNote title="Belum ada tanda" />
        ) : (
          <FlagTable
            action={flagAction}
            mayAct={access.manage || access.role === bossRole}
            rows={flags.map((f) => ({
              ...f,
              rule: RULE[f.rule] ?? f.rule,
              depot: f.depotId ? depotName(depots, f.depotId) : f.agentId ? `Agen ${f.agentId}` : '-',
              links: webOrigin ? flagLinks(f.rule, webOrigin) : [],
            }))}
          />
        )}
      </Section>
      {settings && access.manage ? (
        <Section title="Batas aturan">
          <Act action={financeSettingsAction}>
            <Field label="Jendela hari tertutup" name="windowDays" required defaultValue={settings.windowDays} maxLength={2} />
            <Field label="Selisih berulang: minimal berapa hari" name="repeatDays" required defaultValue={settings.repeatDays} maxLength={2} />
            <Field label="Selisih satu hari di atas (rupiah)" name="singleShortfallIdr" required defaultValue={settings.singleShortfallIdr} maxLength={9} />
            <Field label="Pembayaran menunggu 8 hari atau lebih di atas (rupiah)" name="bucket8LimitIdr" required defaultValue={settings.bucket8LimitIdr} maxLength={11} />
            <Field label="Biaya agen di atas jatah, persen" name="paceFactorPercent" required defaultValue={settings.paceFactorPercent} maxLength={4} />
            <Submit tone="secondary">Simpan batas</Submit>
          </Act>
        </Section>
      ) : null}
    </>
  );
}

/** AK-4d: one agent (Desain Akrab pages 24 and 25): the head with its switch, anchor tabs, cost, work log, playbook, examples and, below, the rest the page always had. */
export default async function AgentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/tim-ai/${AGENT.test(id) ? id : ''}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame>
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!AGENT.test(id)) notFound();
  // One failed query must not crash the page: it becomes a state card of its own, with "Muat ulang".
  const tim = await timOfRequest().catch(() => null);
  if (!tim) {
    return (
      <TimFrame>
        <div className="mt-4">
          <Card title="Gagal memuat">
            <p>Data agen belum bisa dibaca sekarang. Ini bukan nol.</p>
            <div className="mt-3">
              <Reload>Muat ulang</Reload>
            </div>
          </Card>
        </div>
      </TimFrame>
    );
  }
  const row = tim.rows.find((r) => r.id === id);
  if (!row) notFound();
  const now = new Date();
  const examples = id === 'konten' || id === 'iklan';
  const links =
    id === 'riset-pasar' ? (
      <p className="flex flex-wrap gap-6">
        <Link variant="action" arrow href="/pesaing">
          Pantauan pesaing
        </Link>
        <Link variant="action" arrow href="/wilayah">
          Peta peluang wilayah
        </Link>
        <Link variant="action" arrow href="/wilayah?depot=luar">
          Wilayah di luar area depot
        </Link>
      </p>
    ) : id === 'konten' ? (
      <p className="flex flex-wrap gap-6">
        <Link variant="action" arrow href="/konten">
          Kalender konten
        </Link>
        <Link variant="action" arrow href="/klaim">
          Registri klaim
        </Link>
      </p>
    ) : null;
  return (
    <TimFrame now={now.getTime()}>
      <Result e={one(q.e)} ok={one(q.ok)} />
      <AgentLayout
        head={
          <Wait title={`Agen ${row.name}`}>
            <Safe title={`Agen ${row.name}`} make={() => AgentHeadBlock({ id, access })} />
          </Wait>
        }
        suggestion={
          examples ? (
            <Wait title={TQ.suggestion(row.name)}>
              <Safe title={TQ.suggestion(row.name)} make={() => SuggestionBlock({ id, name: row.name, access, bossRole: row.bossRole, now })} />
            </Wait>
          ) : null
        }
        tabs={
          <AnchorTabs
            tabs={[
              { id: 'ringkasan', label: 'Ringkasan' },
              { id: 'log', label: 'Log kerja' },
              { id: 'playbook', label: 'Playbook' },
              ...(examples ? [{ id: 'contoh', label: 'Contoh hasil' }] : []),
            ]}
          />
        }
        cost={
          <Wait title={TQ.costMonth}>
            <Safe title={TQ.costMonth} make={() => CostBlock({ id, now })} />
          </Wait>
        }
        approval={
          <Wait title={TQ.approval}>
            <Safe title={TQ.approval} make={() => ApprovalBlock({ id })} />
          </Wait>
        }
        trend={
          <Wait title={TQ.trend}>
            <Safe title={TQ.trend} make={() => TrendBlock({ id })} />
          </Wait>
        }
        log={
          <Wait title={TQ.log}>
            <Safe title={TQ.log} make={() => LogBlock({ id, now, access, bossRole: row.bossRole })} />
          </Wait>
        }
        playbook={
          <Wait title={TQ.playbook}>
            <Safe
              title={TQ.playbook}
              make={() =>
                PlaybookBlock({
                  id,
                  children: ({ drafts }) => (
                    <>
                      {drafts.map((p) => (
                        <div key={p.id} className="mt-4 rounded-hm border border-dashed border-ink p-3">
                          <p className="type-label">Draf versi {p.version}, menunggu persetujuan (versi yang berlaku tidak berubah)</p>
                          {p.activate ? <p className="mt-1">Usulan agen Kepala Tim, {NOT_A_DECISION}: menyetujui draf ini juga menyalakan agen, kecuali atasannya mengunci agen ini.</p> : null}
                          <pre className="mt-2 whitespace-pre-wrap">{p.body}</pre>
                          {access.manage ? (
                            <Act action={approvePlaybookAction} hidden={{ agent: id, versi: String(p.version) }}>
                              <Submit>Setujui versi {p.version}</Submit>
                            </Act>
                          ) : null}
                        </div>
                      ))}
                      {access.manage || access.role === row.bossRole ? (
                        <Act action={draftPlaybookAction} hidden={{ agent: id }}>
                          <Area label="Draf playbook baru" name="isi" required maxLength={20000} />
                          <Submit tone="secondary">Simpan sebagai draf</Submit>
                        </Act>
                      ) : null}
                      <p className="type-caption mt-3 text-label">Versi yang berlaku tidak berubah sampai draf disetujui.</p>
                    </>
                  ),
                })
              }
            />
          </Wait>
        }
        examples={
          examples ? (
            <Wait title={TQ.examples}>
              <Safe title={TQ.examples} make={() => ExamplesBlock({ id })} />
            </Wait>
          ) : null
        }
        more={
          <>
            {links ? <Section title="Tautan">{links}</Section> : null}
            {id === 'cs-faq' || id === 'sales-asisten' ? <AssistStatus /> : null}
            {isOpsAgent(id) ? (
              <Wait title={`Tanda dari agen ${row.name}`}>
                <Safe title={`Tanda dari agen ${row.name}`} make={() => OpsFlags({ id, name: row.name, session, access, bossRole: row.bossRole })} />
              </Wait>
            ) : null}
            <Wait title={TQ.proposals}>
              <Safe title={TQ.proposals} make={() => CapProposalBlock({ id, access })} />
            </Wait>
            <Wait title="Plafon">
              <Safe title="Plafon" make={() => CapForm({ id, access })} />
            </Wait>
            <Wait title="Target mingguan">
              <Safe title="Target mingguan" make={() => Targets({ id, access })} />
            </Wait>
            {id === 'keuangan' ? (
              <Wait title="Tanda dari agen Keuangan">
                <Safe title="Tanda dari agen Keuangan" make={() => Finance({ session, access, bossRole: row.bossRole })} />
              </Wait>
            ) : null}
            <p className="type-caption px-4 text-label @min-[64rem]:px-0">
              Dibaca {longDate(wibDate(now))} {wibClock(now)}.
            </p>
          </>
        }
      />
    </TimFrame>
  );
}
