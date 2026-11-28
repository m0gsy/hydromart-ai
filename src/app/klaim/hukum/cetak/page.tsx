import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { EXPORT_CAP, exportRows } from '@/lib/claims/export';
import { prisma } from '@/lib/db';
import { longDate, wibDate } from '@/lib/read/format';

import { gate, openTeam } from '../../../tim-ai/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Klaim untuk peninjau hukum (cetak)' };

/** AI-15: the approved claims not yet cleared, one per row with source and validity, for a reviewer who wants paper or PDF. Read by aiTeamRead. */
export default async function HukumCetakPage() {
  const { access } = await openTeam('/klaim/hukum/cetak');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') return <main className="px-4 py-4">{stop}</main>;
  const today = wibDate(Date.now());
  const { rows, truncated } = await exportRows(prisma, { open: true, day: today });
  return (
    <main className="mx-auto max-w-4xl px-4 py-4 print:max-w-none print:px-0">
      <p className="type-caption text-label print:hidden">Tekan Ctrl+P lalu pilih Simpan sebagai PDF.</p>
      <h1 className="type-display mt-2">Klaim untuk ditinjau hukum</h1>
      <p className="mt-2">
        Klaim Hydromart yang disetujui dan belum lolos tinjauan hukum, per {longDate(today)}: {rows.length} klaim.
      </p>
      {truncated ? (
        <p role="status" className="mt-2 font-semibold">
          Daftar dipotong pada {EXPORT_CAP} klaim pertama; masih ada klaim lain yang belum lolos.
        </p>
      ) : null}
      {rows.length === 0 ? (
        <div className="mt-4">
          <Note title="Tidak ada klaim yang menunggu tinjauan">Semua klaim yang disetujui sudah lolos.</Note>
        </div>
      ) : (
        <table className="mt-4 w-full border-collapse text-left align-top">
          <thead>
            <tr className="border-b border-ink">
              <th className="py-1 pr-3">No</th>
              <th className="py-1 pr-3">Klaim</th>
              <th className="py-1 pr-3">Sumber</th>
              <th className="py-1 pr-3">Berlaku</th>
              <th className="py-1">Status hukum</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className="break-inside-avoid border-b border-rule align-top">
                <td className="py-2 pr-3">{i + 1}</td>
                <td className="py-2 pr-3">
                  {r.text}
                  <span className="block text-text-2">
                    {r.category}
                    {r.figureKey ? `, angka ${r.figureKey}` : ''}
                  </span>
                </td>
                <td className="py-2 pr-3">
                  {r.sourceKind}: {r.sourceRef}
                  {r.prospectus ? <span className="block text-text-2">Prospektus versi {r.prospectus}</span> : null}
                  {r.sourceSha256 ? <span className="block break-all text-text-2">SHA-256 {r.sourceSha256}</span> : null}
                </td>
                <td className="py-2 pr-3">
                  {longDate(r.validFrom)}
                  {r.validTo ? ` sampai ${longDate(r.validTo)}` : ', tanpa batas akhir'}
                </td>
                <td className="py-2">{r.legal}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
