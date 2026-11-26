import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Link } from '@/components/ui';
import { loadTeam } from '@/lib/agents/registry';
import { NOT_A_DECISION } from '@/lib/agents/rules';
import { prisma } from '@/lib/db';
import { rupiah } from '@/lib/read/format';

import { Act, Area, one, Submit } from '../calon-mitra/ui';
import { stopAllAction } from './actions';
import { gate, openTeam, Result, StatusChip, TimFrame } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tim AI' };

/** AI-29: the twelve agents of the Plan, their status, cap and this month's spend. */
export default async function TimAiPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/tim-ai');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame>
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const team = await loadTeam(prisma);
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
