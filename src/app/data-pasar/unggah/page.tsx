import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { LockIcon } from '@/components/icons';

import { Act, Submit } from '../../calon-mitra/ui';
import { uploadMarketAction } from '../actions';
import { gate, openPasar, PasarFrame, Result } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Unggah data pasar' };

const FILE =
  'min-h-12 w-full rounded-hm border border-ink bg-surface px-3 py-2 text-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';

/** AREA-4: the monthly upload of what `npm run area -- aggregate` writes. Direksi and SUPER_ADMIN only. */
export default async function UnggahPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openPasar('/data-pasar/unggah');
  const stop = gate(access);
  if (stop || access.kind !== 'ok' || !access.manage) {
    return (
      <PasarFrame>
        <div className="mt-4">
          {stop ?? (
            <Note title="Hanya Direksi dan SUPER_ADMIN yang boleh mengunggah." icon={<LockIcon />} look="border-dashed border-ink">
              Peran Anda boleh melihat data pasar, tetapi tidak mengunggahnya.
            </Note>
          )}
        </div>
      </PasarFrame>
    );
  }
  return (
    <PasarFrame>
      <h1 className="type-display mt-4">Unggah data pasar</h1>
      <Result q={q} />
      <p className="mt-2 text-text-2">Yang diunggah hanya hasil hitungan per wilayah dari perintah di bawah. Berkas calon mitra (nama, telepon, alamat) ditolak dan tidak disimpan.</p>
      <ul className="mt-3 list-disc pl-6">
        <li>
          Jalankan <code>npm run area -- aggregate</code> di laptop IT, lalu pilih tiga berkasnya di bawah.
        </li>
        <li>CSV paling besar 15 MB dan 300.000 baris; berkas meta 256 KB; laporan 1 MB.</li>
        <li>Berkas CSV yang sama tidak bisa diunggah dua kali. Bulan yang sama boleh diunggah lagi: yang terbaru jadi data terkini, yang lama tetap tersimpan.</li>
        <li>Salah unggah tidak bisa dihapus dari layar. Pilih unggahan sebelumnya sebagai data terkini di halaman Data pasar.</li>
      </ul>
      <Act action={uploadMarketAction} enctype="multipart/form-data">
        <label className="flex flex-col gap-1">
          <span className="type-label text-ink">market-aggregates.csv (wajib)</span>
          <input name="csv" type="file" accept=".csv" required className={FILE} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="type-label text-ink">market-aggregates.meta.json (wajib)</span>
          <input name="meta" type="file" accept=".json" required className={FILE} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="type-label text-ink">run-report.json (boleh dikosongkan)</span>
          <input name="laporan" type="file" accept=".json" className={FILE} />
        </label>
        <Submit>Unggah dan jadikan terkini</Submit>
      </Act>
    </PasarFrame>
  );
}
