import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { longDate } from '@/lib/read/format';
import { siteStats, STATS_DAYS } from '@/lib/site/read';

import { gate, openTeam, TimFrame } from '../../tim-ai/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Statistik situs' };

/** AI-15 S3: the first-party counts of the last 30 days per page. Reading follows the CMS: anyone who may read the team area. */
export default async function StatistikSitusPage() {
  const { access } = await openTeam('/kelola-situs/statistik');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Statistik situs">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const { from, rows } = await siteStats(prisma, Date.now());
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((sum, r) => sum + pick(r), 0);
  return (
    <TimFrame section="Statistik situs">
      <h1 className="type-display mt-4">Statistik situs</h1>
      <p className="mt-2 max-w-3xl text-text-2">{`${STATS_DAYS} hari terakhir, sejak ${longDate(from)}. Hanya hitungan per halaman per hari.`}</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left">
          <caption className="sr-only">Kunjungan situs per halaman</caption>
          <thead>
            <tr className="border-b border-rule">
              <th scope="col" className="p-2">Halaman</th>
              <th scope="col" className="p-2 text-right">Tampilan</th>
              <th scope="col" className="p-2 text-right">Klik WhatsApp</th>
              <th scope="col" className="p-2 text-right">Formulir terkirim</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.path} className="border-b border-rule">
                <th scope="row" className="p-2 font-normal">{r.nav}</th>
                <td className="p-2 text-right">{r.views}</td>
                <td className="p-2 text-right">{r.waClicks}</td>
                <td className="p-2 text-right">{r.formsSent}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="p-2">Jumlah</th>
              <td className="p-2 text-right font-semibold">{total((r) => r.views)}</td>
              <td className="p-2 text-right font-semibold">{total((r) => r.waClicks)}</td>
              <td className="p-2 text-right font-semibold">{total((r) => r.formsSent)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <Note title="Tanpa cookie, tanpa pengunjung unik">
        Situs tidak menyimpan alamat IP, cookie, atau tanda pengenal pengunjung. Yang dihitung hanya jumlah tampilan halaman, klik WhatsApp, dan formulir terkirim, jadi tidak ada angka pengunjung unik.
      </Note>
      <p className="mt-4">
        <Link variant="action" href="/kelola-situs">Kembali ke Kelola situs</Link>
      </p>
    </TimFrame>
  );
}
