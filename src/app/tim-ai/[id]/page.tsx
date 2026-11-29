import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { flagLinks, mayViewFlags } from '@/lib/agents/finance/view';
import { RULE } from '@/lib/agents/labels';
import { machineConfigured } from '@/lib/agents/machine';
import { loadTeam } from '@/lib/agents/registry';
import { canStop, canSwitchOn, fromMicro, NOT_A_DECISION } from '@/lib/agents/rules';
import { authConfig } from '@/lib/auth/config';
import { prisma } from '@/lib/db';
import { longDate, rupiah, wibClock, wibDate } from '@/lib/read/format';
import { depotsOf, readerFor, SCOPE_PATH } from '@/lib/read/load';

import { AssistStatus } from '../../asisten/draf-status';
import { Act, Area, Field, one, Submit } from '../../calon-mitra/ui';
import { approvePlaybookAction, approveTargetAction, draftPlaybookAction, financeSettingsAction, flagAction, setCapAction, startAgentAction, stopAgentAction } from '../actions';
import { gate, openTeam, Result, StatusChip, TimFrame } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Detail agen' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const AGENT = /^[a-z][a-z0-9-]{1,39}$/;

/** AI-29: one agent: switch, cap and spend, work log, playbook versions, this week's target (and Keuangan's flags). */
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
  const team = await loadTeam(prisma);
  const row = team.rows.find((r) => r.id === id);
  if (!row) notFound();
  const now = new Date();
  const [log, playbooks, targets, cap] = await Promise.all([
    prisma.agentWorkLog.findMany({ where: { agentId: id }, orderBy: { at: 'desc' }, take: 20 }),
    prisma.playbookVersion.findMany({ where: { agentId: id }, orderBy: { version: 'desc' }, take: 20 }),
    prisma.weeklyTarget.findMany({ where: { agentId: id }, orderBy: { weekStart: 'desc' }, take: 4 }),
    prisma.agentSpendCap.findUnique({ where: { agentId: id } }),
  ]);
  const inForce = playbooks.find((p) => p.approvedAt);
  const stopped = row.chip === 'DIHENTIKAN' || row.chip === 'DIKUNCI_ATASAN';
  const agent = { id, bossRole: row.bossRole };
  const mayStop = canStop(access, agent);
  const mayStart = canSwitchOn(access, agent, row.lock);
  const keuangan = id === 'keuangan';
  // The flags are seen by finance, HQ, Direksi and SUPER_ADMIN only (by the viewer's own role), never by every reader.
  const seeFlags = keuangan && mayViewFlags(access.role);
  const [flags, settings] = seeFlags
    ? await Promise.all([prisma.financeFlag.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }), prisma.financeSettings.findUnique({ where: { id: 1 } })])
    : [[], null];
  // Depot names, as far as the viewer's own scope reads them; a short id otherwise.
  const scope = seeFlags && flags.some((f) => f.depotId) ? await readerFor(session).reader.answer(SCOPE_PATH, {}) : null;
  const depots = depotsOf(scope && (scope.kind === 'ok' || scope.kind === 'cached') ? scope.data : null);
  const webOrigin = authConfig()?.webOrigin ?? null;
  return (
    <TimFrame>
      <h1 className="type-display mt-4">{row.name}</h1>
      <p className="mt-2 text-text-2">{row.description}</p>
      <div className="mt-2">
        <StatusChip chip={row.chip} />
      </div>
      <p className="mt-2 text-text-2">Atasan: {row.bossRole}{row.lock ? `. Dihentikan oleh peran ${row.lock.lockedByRole}.` : ''}</p>
      <Result e={one(q.e)} ok={one(q.ok)} />
      {id === 'riset-pasar' ? (
        <p className="mt-4 flex flex-wrap gap-6">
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
      ) : null}
      {id === 'konten' ? (
        <p className="mt-4 flex flex-wrap gap-6">
          <Link variant="action" arrow href="/konten">
            Kalender konten
          </Link>
          <Link variant="action" arrow href="/klaim">
            Registri klaim
          </Link>
        </p>
      ) : null}

      {id === 'cs-faq' || id === 'sales-asisten' ? <AssistStatus /> : null}

      {row.built ? (
        <>
          <h2 className={H2}>Saklar</h2>
          {stopped ? (
            mayStart ? (
              <Act action={startAgentAction} hidden={{ agent: id }}>
                <Area label="Alasan menyalakan" name="alasan" required maxLength={500} />
                <Submit>Nyalakan agen</Submit>
              </Act>
            ) : (
              <p className="mt-2">Agen ini tidak bisa Anda nyalakan{row.chip === 'DIKUNCI_ATASAN' ? ': dikunci atasannya, hanya atasan itu atau Direksi' : ''}.</p>
            )
          ) : mayStop ? (
            <Act action={stopAgentAction} hidden={{ agent: id }}>
              <Area label="Alasan menghentikan" name="alasan" required maxLength={500} />
              <Submit tone="secondary">Hentikan agen</Submit>
            </Act>
          ) : (
            <p className="mt-2">Peran Anda hanya boleh melihat agen ini.</p>
          )}
        </>
      ) : null}

      <h2 className={H2}>Plafon dan biaya</h2>
      <p className="mt-2">
        Terpakai bulan ini {rupiah(row.spentIdr)}
        {row.capIdr === null ? ', tanpa plafon sendiri.' : ` dari plafon ${rupiah(row.capIdr)}.`} Plafon tim {team.teamCapIdr === null ? 'belum diatur' : rupiah(team.teamCapIdr)}; plafon global LLM tetap berlaku.
      </p>
      {access.manage ? (
        <Act action={setCapAction} hidden={{ agent: id }}>
          <Field label="Plafon bulanan (rupiah)" name="plafon" required defaultValue={cap ? fromMicro(cap.monthlyCapMicroIdr) : undefined} maxLength={9} />
          <Submit tone="secondary">Simpan plafon</Submit>
        </Act>
      ) : null}

      <h2 className={H2}>Log kerja</h2>
      {log.length === 0 ? (
        <EmptyNote title="Belum ada pekerjaan" />
      ) : (
        <DenseTable
          columns={[
            { key: 'at', label: 'Waktu' },
            { key: 'kind', label: 'Jenis' },
            { key: 'summary', label: 'Ringkas' },
            { key: 'cost', label: 'Biaya', numeric: true },
          ]}
          rows={log.map((l) => ({ id: l.id, cells: { at: `${longDate(wibDate(l.at))} ${wibClock(l.at)}`, kind: l.kind, summary: l.summary, cost: l.costMicroIdr === 0n ? '-' : rupiah(fromMicro(l.costMicroIdr)) } }))}
        />
      )}

      <h2 className={H2}>Playbook</h2>
      <p className="mt-2">{inForce ? `Versi ${inForce.version} berlaku, disetujui ${longDate(wibDate(inForce.approvedAt!))}.` : 'Belum ada playbook yang disetujui.'}</p>
      {inForce ? <pre className="mt-2 whitespace-pre-wrap rounded-hm border border-rule p-3">{inForce.body}</pre> : null}
      {playbooks.filter((p) => !p.approvedAt).map((p) => (
        <div key={p.id} className="mt-4 rounded-hm border border-dashed border-ink p-3">
          <p className="type-label">Draf versi {p.version}, menunggu persetujuan (versi yang berlaku tidak berubah)</p>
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

      <h2 className={H2}>Target mingguan</h2>
      <p className="mt-2 text-text-2">Usulan Kepala Tim tiap Senin. {NOT_A_DECISION}.</p>
      {targets.length === 0 ? (
        <EmptyNote title="Belum ada usulan target" />
      ) : (
        targets.map((t) => {
          const p = t.proposal as { runs?: number; lastWeekRuns?: number };
          return (
            <div key={t.id} className="mt-3">
              <p>
                Minggu {longDate(t.weekStart)}: {p.runs ?? 0} pekerjaan (minggu sebelumnya {p.lastWeekRuns ?? 0}).{' '}
                {t.approvedAt ? `Disetujui ${longDate(wibDate(t.approvedAt))}.` : 'Menunggu persetujuan.'}
              </p>
              {!t.approvedAt && access.manage ? (
                <Act action={approveTargetAction} hidden={{ agent: id, target: t.id }}>
                  <Submit tone="secondary">Setujui target</Submit>
                </Act>
              ) : null}
            </div>
          );
        })
      )}

      {keuangan && !seeFlags ? (
        <>
          <h2 className={H2}>Tanda dari agen Keuangan</h2>
          <p className="mt-2">Tanda kas hanya dilihat peran Keuangan, kantor pusat, Direksi dan SUPER_ADMIN.</p>
        </>
      ) : null}
      {seeFlags ? (
        <>
          <h2 className={H2}>Tanda dari agen Keuangan</h2>
          <p className="mt-2 text-text-2">
            Agen ini hanya membaca. Tanda ini {NOT_A_DECISION}: buka layar hydromart untuk melihat angkanya sendiri, sesuai cakupan Anda. Pembayaran dan tagihan mitra lewat jatuh tempo belum dicek (angkanya belum ada).
          </p>
          {machineConfigured() ? null : (
            <p role="status" className="mt-2 rounded-hm border border-dashed border-ink p-3">
              Pemindaian kas belum aktif: akun mesin web AI belum terpasang.
            </p>
          )}
          {flags.length === 0 ? (
            <EmptyNote title="Belum ada tanda" />
          ) : (
            <DenseTable
              columns={[
                { key: 'rule', label: 'Aturan' },
                { key: 'depot', label: 'Depot' },
                { key: 'period', label: 'Periode' },
                { key: 'severity', label: 'Tingkat' },
                { key: 'see', label: 'Lihat angkanya' },
                { key: 'status', label: 'Status' },
              ]}
              rows={flags.map((f) => ({
                id: f.id,
                cells: {
                  rule: RULE[f.rule] ?? f.rule,
                  depot: f.depotId ? (depots.find((d) => d.depotId === f.depotId)?.name ?? `Depot ${f.depotId.slice(0, 8)}`) : f.agentId ? `Agen ${f.agentId}` : '-',
                  period: f.period,
                  severity: f.severity === 'HIGH' ? 'Tinggi' : 'Sedang',
                  see: webOrigin
                    ? flagLinks(f.rule, webOrigin).map((l) => (
                        <a key={l.href} href={l.href} className="mr-3 underline">
                          {l.label}
                        </a>
                      ))
                    : '-',
                  status:
                    f.status === 'OPEN' && (access.manage || access.role === row.bossRole) ? (
                      <span className="flex gap-3">
                        <Act action={flagAction} hidden={{ flag: f.id, to: 'ACKNOWLEDGED' }} className="m-0">
                          <Submit tone="secondary">Sudah dilihat</Submit>
                        </Act>
                        <Act action={flagAction} hidden={{ flag: f.id, to: 'DISMISSED' }} className="m-0">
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
          )}
          {settings && access.manage ? (
            <>
              <h3 className="type-h2 mt-6">Batas aturan</h3>
              <Act action={financeSettingsAction}>
                <Field label="Jendela hari tertutup" name="windowDays" required defaultValue={settings.windowDays} maxLength={2} />
                <Field label="Selisih berulang: minimal berapa hari" name="repeatDays" required defaultValue={settings.repeatDays} maxLength={2} />
                <Field label="Selisih satu hari di atas (rupiah)" name="singleShortfallIdr" required defaultValue={settings.singleShortfallIdr} maxLength={9} />
                <Field label="Pembayaran menunggu 8 hari atau lebih di atas (rupiah)" name="bucket8LimitIdr" required defaultValue={settings.bucket8LimitIdr} maxLength={11} />
                <Field label="Biaya agen di atas jatah, persen" name="paceFactorPercent" required defaultValue={settings.paceFactorPercent} maxLength={4} />
                <Submit tone="secondary">Simpan batas</Submit>
              </Act>
            </>
          ) : null}
        </>
      ) : null}
      <p className="type-caption mt-8 text-label">Dibaca {longDate(wibDate(now))} {wibClock(now)}.</p>
    </TimFrame>
  );
}
