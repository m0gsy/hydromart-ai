import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { loadTeam } from '@/lib/agents/registry';
import { NOT_A_DECISION } from '@/lib/agents/rules';
import { ASSISTANT_IDS, ASSISTANTS, assistantKeyReady } from '@/lib/assistants/registry';
import { assistantUsage } from '@/lib/assistants/spend';
import { prisma } from '@/lib/db';
import { rupiah } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';

import { Act, Area, Field, one, Submit } from '../calon-mitra/ui';
import { assistantSwitchAction, setAssistantCapAction, stopAllAction } from './actions';
import { gate, openTeam, Result, StatusChip, TimFrame } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tim AI' };

/** AI-29: the twelve agents of the Plan, their status, cap and this month's spend. */
export default async function TimAiPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access, session } = await openTeam('/tim-ai');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame>
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const team = await loadTeam(prisma);
  const run = new Run(readerFor(session).reader, Date.now(), session.role, '/tim-ai');
  const scope = await run.scope(yesterdayOf(run.now));
  const usage = await assistantUsage(prisma, scope.view.data?.scope.legalEntityIds ?? []);
  const engaged = new Set((await prisma.killSwitch.findMany({ where: { engaged: true } }).catch(() => null))?.map((k) => k.scope) ?? ['all']);
  const ready = await Promise.all(ASSISTANT_IDS.map((id) => assistantKeyReady(ASSISTANTS[id])));
  const off = (id: string) => engaged.has(`assistant:${id}`);
  const confirming = one(q.hentikan) === 'semua' && (access.manage || access.stop);
  return (
    <TimFrame>
      <h1 className="type-display mt-4">Tim AI</h1>
      <p className="mt-2 text-text-2">
        Agen bekerja dari angka dan menulis saran; semua saran {NOT_A_DECISION}. Biaya tim bulan ini {rupiah(team.teamSpentIdr)}
        {team.teamCapIdr === null ? '' : ` dari plafon ${rupiah(team.teamCapIdr)}`}.
      </p>
      <Result e={one(q.e)} ok={one(q.ok)} />
      <div className="mt-4">
        <DenseTable
          columns={[
            { key: 'name', label: 'Agen' },
            { key: 'status', label: 'Status' },
            { key: 'boss', label: 'Atasan' },
            { key: 'cap', label: 'Plafon bulanan', numeric: true },
            { key: 'spent', label: 'Terpakai bulan ini', numeric: true },
          ]}
          rows={team.rows.map((r) => ({
            id: r.id,
            cells: {
              name: (
                <Link variant="action" href={`/tim-ai/${r.id}`}>
                  {r.name}
                </Link>
              ),
              status: <StatusChip chip={r.chip} />,
              boss: r.bossRole,
              cap: r.capIdr === null ? 'tanpa plafon sendiri' : rupiah(r.capIdr),
              spent: rupiah(r.spentIdr),
            },
          }))}
        />
      </div>
      <section className="mt-8 border-t border-ink pt-4" aria-label="Asisten">
        <h2 className="type-h2">Asisten</h2>
        <p className="mt-1 text-text-2">Asisten Supervisor, Keuangan dan SDM punya plafon sendiri, di luar plafon tim agen. Biaya per akun memakai id yang dipendekkan dan peran, tanpa nama.</p>
        <div className="mt-3">
          <DenseTable
            columns={[
              { key: 'name', label: 'Asisten' },
              { key: 'status', label: 'Status' },
              { key: 'cap', label: 'Plafon bulanan', numeric: true },
              { key: 'spent', label: 'Terpakai bulan ini', numeric: true },
              { key: 'answers', label: 'Jawaban tertulis', numeric: true },
              { key: 'edit', label: 'Ubah plafon' },
              { key: 'switch', label: 'Hentikan atau nyalakan' },
            ]}
            rows={usage.map((u, i) => ({
              id: u.id,
              cells: {
                name: ASSISTANTS[u.id].name,
                status: <Chip kind={off(u.id) ? 'hold' : u.cap.capped ? 'attention' : ready[i] ? 'complete' : 'empty'}>{off(u.id) ? 'Dihentikan' : u.cap.capped ? 'Plafon tercapai' : ready[i] ? 'Siap' : 'Belum aktif'}</Chip>,
                cap: u.cap.capIdr === null ? 'belum diatur' : rupiah(u.cap.capIdr),
                spent: rupiah(u.cap.spentIdr),
                answers: String(u.answers),
                edit: access.manage ? (
                  <Act action={setAssistantCapAction} hidden={{ assistant: u.id }} className="flex items-end gap-2">
                    <Field label="Plafon (Rp)" name="plafon" required maxLength={9} />
                    <Submit tone="secondary">Simpan</Submit>
                  </Act>
                ) : (
                  'hanya dibaca'
                ),
                switch:
                  access.manage || access.stop ? (
                    <Act action={assistantSwitchAction} hidden={{ assistant: u.id, aksi: off(u.id) ? 'start' : 'stop' }} className="flex items-end gap-2">
                      <Field label="Alasan" name="alasan" required maxLength={500} />
                      <Submit tone="secondary">{off(u.id) ? 'Nyalakan' : 'Hentikan'}</Submit>
                    </Act>
                  ) : (
                    'hanya dibaca'
                  ),
              },
            }))}
          />
        </div>
        {usage.some((u) => u.users.length > 0) ? (
          <ul className="mt-3 list-disc pl-5">
            {usage.flatMap((u) =>
              u.users.map((x) => (
                <li key={`${u.id}-${x.actorId}`}>
                  {ASSISTANTS[u.id].name}: akun {x.actorId.slice(0, 8)} ({x.role}), {x.answers} jawaban, {rupiah(x.costIdr)}
                </li>
              )),
            )}
          </ul>
        ) : null}
      </section>
      {access.manage || access.stop ? (
        confirming ? (
          <section className="mt-8 border-t border-ink pt-4" aria-label="Konfirmasi hentikan semua agen">
            <h2 className="type-h2">Hentikan semua agen?</h2>
            <p className="mt-2">
              Setiap agen dimatikan lewat saklarnya sendiri dan pekerjaan yang berjalan disimpan sebagai draf. Tanya AI tetap berjalan. Menyalakan lagi dilakukan per agen.
            </p>
            <Act action={stopAllAction}>
              <Area label="Alasan" name="alasan" required maxLength={500} />
              <label className="flex items-center gap-2">
                <input type="checkbox" name="yakin" value="ya" required />
                <span>Ya, hentikan semua agen sekarang</span>
              </label>
              <div className="flex gap-4">
                <Submit>Hentikan semua agen</Submit>
                <Link variant="action" href="/tim-ai">
                  Batal
                </Link>
              </div>
            </Act>
          </section>
        ) : (
          <div className="mt-8">
            <Link variant="action" arrow href="/tim-ai?hentikan=semua">
              Hentikan semua agen
            </Link>
          </div>
        )
      ) : null}
      <p className="type-caption mt-6 text-label">Briefing pagi ada di halaman Briefing.</p>
      <Link variant="action" arrow href="/briefing">
        Buka briefing pagi
      </Link>
    </TimFrame>
  );
}
