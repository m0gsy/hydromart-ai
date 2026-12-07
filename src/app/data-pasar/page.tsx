import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { CATEGORIES, categoryLabel } from '@/lib/area/categories';
import { DEPOT_CODE } from '@/lib/area/depot-code';
import {
  datasetCoverage,
  getCurrentDataset,
  listDatasets,
  pageMarketRows,
  type DatasetInfo,
  type Level,
} from '@/lib/area/read';
import { prisma } from '@/lib/db';
import { count, longDate, monthLabel, percent, rupiah, wibClock, wibDate } from '@/lib/read/format';

import { Act, Pick, Submit, one } from '../calon-mitra/ui';
import { setCurrentAction } from './actions';
import { gate, MarketAttribution, openPasar, PasarFrame, Result } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Data pasar' };

const PAGE = 50;
const LEVELS: Record<string, Level> = { kecamatan: 'kecamatan', kelurahan: 'kelurahan', sel: 'cell1km' };
const LEVEL_NAME: Record<string, string> = { kecamatan: 'Kecamatan', kelurahan: 'Kelurahan', sel: 'Sel 1 km' };
const CATEGORY_OPTIONS: Record<string, string> = {
  all: 'Semua kategori (total)',
  ...Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label])),
  unmapped: categoryLabel('unmapped'),
};
const when = (at: Date) => `${longDate(wibDate(at))}, ${wibClock(at)}`;
const DEPOT = new RegExp(`^${DEPOT_CODE}$`);
const num = (n: number) => count(n, '').trim();

/** Numbers of the run report that the panel shows: `dropped` per reason, when it holds plain counts. */
function dropped(report: DatasetInfo['runReport']): [string, number][] {
  const d = report?.dropped;
  if (typeof d !== 'object' || d === null) return [];
  return Object.entries(d).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0);
}

export default async function DataPasarPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openPasar('/data-pasar');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <PasarFrame>
        <div className="mt-4">{stop}</div>
      </PasarFrame>
    );
  }
  const [cur, history] = await Promise.all([getCurrentDataset(prisma), listDatasets(prisma)]);
  const manage = access.manage;

  if (!cur) {
    return (
      <PasarFrame>
        <h1 className="type-display mt-4">Data pasar</h1>
        <Result q={q} />
        <div className="mt-4">
          <EmptyNote>
            {manage ? (
              <>
                Belum ada data pasar. Unggah hasil <code>npm run area -- aggregate</code>.{' '}
                <Link variant="action" arrow href="/data-pasar/unggah">
                  Unggah data
                </Link>
              </>
            ) : (
              'Belum ada data pasar.'
            )}
          </EmptyNote>
        </div>
      </PasarFrame>
    );
  }

  const tingkat = one(q.tingkat) ?? 'kecamatan';
  const level = LEVELS[tingkat] ? tingkat : 'kecamatan';
  const kategori = one(q.kategori) ?? 'all';
  const category = Object.hasOwn(CATEGORY_OPTIONS, kategori) ? kategori : 'all';
  const depotParam = one(q.depot) ?? '';
  const depot = depotParam === 'luar' ? '' : DEPOT.test(depotParam) ? depotParam : undefined;
  const hal = Math.max(1, Number(one(q.hal)) || 1);
  const [{ rows, total }, cover] = await Promise.all([
    pageMarketRows(prisma, { datasetId: cur.id, level: LEVELS[level] as Level, category, servedByDepot: depot }, hal, PAGE),
    datasetCoverage(prisma, cur.id),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const href = (p: number) => `/data-pasar?${new URLSearchParams({ tingkat: level, kategori: category, ...(depotParam ? { depot: depotParam } : {}), hal: String(p) })}`;
  const lost = dropped(cur.runReport);

  return (
    <PasarFrame>
      <h1 className="type-display mt-4">Data pasar</h1>
      <Result q={q} />
      <dl className="mt-4 grid gap-x-8 gap-y-1 @min-[40rem]:grid-cols-2">
        <div>
          <dt className="type-caption text-label">Periode</dt>
          <dd>{monthLabel(`${cur.period}-01`)}</dd>
        </div>
        <div>
          <dt className="type-caption text-label">Dijalankan</dt>
          <dd>{longDate(cur.runDate)}</dd>
        </div>
        <div>
          <dt className="type-caption text-label">Rilis data</dt>
          <dd>{cur.release || 'tidak ada'}</dd>
        </div>
        <div>
          <dt className="type-caption text-label">Diunggah</dt>
          <dd>{`oleh peran ${cur.uploadedByRole} pada ${when(cur.uploadedAt)}`}</dd>
        </div>
        <div>
          <dt className="type-caption text-label">Isi</dt>
          <dd>{`${num(cur.counts.businesses)} usaha, ${num(cur.counts.kecamatan)} kecamatan, ${num(cur.counts.kelurahan)} kelurahan, ${num(cur.counts.cell1km)} sel 1 km`}</dd>
        </div>
        <div>
          <dt className="type-caption text-label">Biaya pihak ketiga</dt>
          <dd>{rupiah(cur.thirdPartyCostIdr)}</dd>
        </div>
      </dl>

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Umur dan cakupan data</h2>
      <ul className="mt-2">
        <li>{`Yang punya nomor telepon: ${cover.businesses ? percent(Math.round((cover.withPhone / cover.businesses) * 100)) : 'belum ada'} dari ${num(cover.businesses)} usaha.`}</li>
        <li>{cover.oldestDays === null ? 'Umur data: tidak diketahui.' : `Data tertua berumur ${num(cover.oldestDays)} hari saat dijalankan.`}</li>
        {lost.length > 0 ? <li>{`Tidak ikut dihitung: ${lost.map(([reason, n]) => `${reason} ${num(n)}`).join(', ')}.`}</li> : null}
      </ul>

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Menurut wilayah</h2>
      <form method="get" className="mt-3 flex flex-wrap items-end gap-3">
        <Pick label="Tingkat" name="tingkat" options={LEVEL_NAME} defaultValue={level} />
        <Pick label="Kategori" name="kategori" options={CATEGORY_OPTIONS} defaultValue={category} />
        <label className="flex flex-col gap-1">
          <span className="type-label text-ink">Depot (kode, atau luar)</span>
          <input name="depot" defaultValue={depotParam} maxLength={30} className="min-h-12 rounded-hm border border-ink bg-surface px-3 text-ink" />
        </label>
        <Submit tone="secondary">Terapkan</Submit>
      </form>
      {rows.length === 0 ? (
        <p className="mt-4 text-text-2">Tidak ada baris untuk pilihan ini.</p>
      ) : (
        <div className="mt-4">
          <DenseTable
            columns={[
              { key: 'area', label: 'Wilayah' },
              { key: 'depot', label: 'Depot' },
              { key: 'businesses', label: 'Usaha', numeric: true },
              { key: 'withPhone', label: 'Punya telepon', numeric: true },
              { key: 'pct', label: '% telepon', numeric: true },
              { key: 'age', label: 'Umur data (median / tertua)', numeric: true },
            ]}
            rows={rows.map((r) => ({
              id: `${r.level}-${r.code}-${r.category}`,
              cells: {
                area: r.name ? `${r.name} (${r.code})` : `Sel ${r.code}`,
                depot: r.servedByDepot || 'luar area',
                businesses: num(r.businesses),
                withPhone: num(r.withPhone),
                pct: percent(Math.round(r.pctWithPhone * 100)),
                age: r.dataAgeDaysMedian === null ? 'tidak ada' : `${r.dataAgeDaysMedian} / ${r.dataAgeDaysMax} hari`,
              },
            }))}
          />
        </div>
      )}
      <p className="mt-3 flex items-center gap-4 text-text-2">
        <span>{`Halaman ${Math.min(hal, pages)} dari ${pages}, ${num(total)} baris`}</span>
        {hal > 1 ? <Link href={href(hal - 1)}>Sebelumnya</Link> : null}
        {hal < pages ? <Link href={href(hal + 1)}>Berikutnya</Link> : null}
      </p>
      <MarketAttribution lines={cur.attributions} />

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Riwayat unggahan</h2>
      <DenseTable
        columns={[
          { key: 'period', label: 'Periode' },
          { key: 'run', label: 'Dijalankan' },
          { key: 'at', label: 'Diunggah' },
          { key: 'role', label: 'Peran' },
          { key: 'rows', label: 'Baris', numeric: true },
          { key: 'state', label: 'Keadaan' },
        ]}
        rows={history.map((h) => ({
          id: h.id,
          cells: {
            period: monthLabel(`${h.period}-01`),
            run: longDate(h.runDate),
            at: when(h.uploadedAt),
            role: h.uploadedByRole,
            rows: num(h.rowCount),
            state: h.current ? (
              <Chip kind="complete">Terkini</Chip>
            ) : manage ? (
              <Act action={setCurrentAction} hidden={{ dataset: h.id }} className="">
                <Submit tone="secondary">Jadikan terkini</Submit>
              </Act>
            ) : (
              <Chip kind="empty">Lama</Chip>
            ),
          },
        }))}
      />
      <p className="type-caption mt-3 text-label">
        Unggahan tidak bisa dihapus dari layar. Kalau salah unggah, pilih unggahan sebelumnya sebagai data terkini.
      </p>
      {manage ? (
        <div className="mt-4">
          <Link variant="action" arrow href="/data-pasar/unggah">
            Unggah data bulan ini
          </Link>
        </div>
      ) : null}
    </PasarFrame>
  );
}
