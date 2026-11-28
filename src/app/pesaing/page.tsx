import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { EmptyNote, Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { getCurrentDataset, getMarketRows } from '@/lib/area/read';
import { COMPETITOR_DONE, COMPETITOR_ERROR, KIND_LABEL, PRODUCT_LABEL, REASON_LABEL, SOURCE_LABEL } from '@/lib/competitors/labels';
import { mayDeleteSighting, mayWriteCompetitor } from '@/lib/competitors/rules';
import type { Summary } from '@/lib/competitors/summary';
import { prisma } from '@/lib/db';
import { longDate, rupiah, wibDate } from '@/lib/read/format';

import { Act, Area, Field, one, Pick, Submit } from '../calon-mitra/ui';
import { MarketAttribution } from '../data-pasar/ui';
import { Notice } from '../klaim/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { addCompetitorAction, addSightingAction, deactivateCompetitorAction, deleteSightingAction, eraseCompetitorAction } from './actions';
import { WeeklySummary } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Pesaing' };

/** AI-30: the competitor register and the weekly summary of the Riset Pasar agent. Public data only. Read by aiTeamRead; Marketing writes. */
export default async function PesaingPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/pesaing');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Pesaing">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const [dataset, weekly] = await Promise.all([getCurrentDataset(prisma), prisma.competitorWeekly.findFirst({ orderBy: { weekStart: 'desc' } })]);
  const regions = dataset ? await getMarketRows(prisma, { datasetId: dataset.id, level: 'kecamatan', category: 'all', limit: 20_000 }) : [];
  const kecamatan = Object.fromEntries(regions.map((r) => [r.code, `${r.name} (${r.code})`]));
  const kind = Object.hasOwn(KIND_LABEL, one(q.jenis) ?? '') ? one(q.jenis) : undefined;
  const region = Object.hasOwn(kecamatan, one(q.kecamatan) ?? '') ? one(q.kecamatan) : undefined;
  const [competitors, recent] = await Promise.all([
    prisma.competitor.findMany({
      where: { ...(kind ? { kind: kind as never } : {}), ...(region ? { kecamatanCode: region } : {}) },
      include: { sightings: { orderBy: [{ seenOn: 'desc' }, { enteredAt: 'desc' }], take: 1 } },
      orderBy: { name: 'asc' },
      take: 200,
    }),
    prisma.competitorSighting.findMany({ orderBy: [{ seenOn: 'desc' }, { enteredAt: 'desc' }], take: 20, include: { competitor: { select: { name: true } } } }),
  ]);
  const write = mayWriteCompetitor(access);
  const names = Object.fromEntries(competitors.map((c) => [c.id, c.name]));
  return (
    <TimFrame section="Pesaing">
      <h1 className="type-display mt-4">Pantauan pesaing</h1>
      <p className="mt-2 text-text-2">
        Hanya data publik: yang diamati staf dari tempat umum atau halaman publik, dan hitungan usaha dari data terbuka. Tidak ada nomor telepon, alamat jalan, atau data pribadi. Tidak mengambil data otomatis dari situs lain.
      </p>
      <p className="mt-2 flex flex-wrap gap-6">
        <Link variant="action" arrow href="/wilayah">
          Peta peluang wilayah
        </Link>
        <Link variant="action" arrow href="/wilayah?depot=luar">
          Wilayah di luar area depot
        </Link>
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={COMPETITOR_ERROR} done={COMPETITOR_DONE} />

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Ringkasan minggu ini</h2>
      {weekly ? (
        <WeeklySummary s={weekly.summary as unknown as Summary} createdAt={weekly.createdAt} />
      ) : (
        <div className="mt-4">
          <EmptyNote title="Belum ada ringkasan">Ringkasan pertama disusun Senin pagi oleh agen Riset Pasar.</EmptyNote>
        </div>
      )}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Register pesaing</h2>
      <form method="get" className="mt-3 flex flex-wrap items-end gap-4">
        <Pick label="Kecamatan" name="kecamatan" options={kecamatan} defaultValue={region} empty="Semua" />
        <Pick label="Jenis" name="jenis" options={KIND_LABEL} defaultValue={kind} empty="Semua" />
        <Submit tone="secondary">Terapkan</Submit>
      </form>
      <div className="mt-4">
        {competitors.length === 0 ? (
          <EmptyNote title="Belum ada pesaing di register">Tambahkan yang diamati staf di tempat umum.</EmptyNote>
        ) : (
          <DenseTable
            columns={[
              { key: 'name', label: 'Nama' },
              { key: 'brand', label: 'Merek' },
              { key: 'kind', label: 'Jenis' },
              { key: 'kec', label: 'Kecamatan' },
              { key: 'last', label: 'Pengamatan terakhir' },
              { key: 'price', label: 'Harga terakhir', numeric: true },
              { key: 'source', label: 'Sumber' },
              ...(mayDeleteSighting(access) ? [{ key: 'manage', label: 'Kelola' }] : []),
            ]}
            rows={competitors.map((c) => ({
              id: c.id,
              cells: {
                name: c.name,
                brand: c.brand || '-',
                kind: KIND_LABEL[c.kind] ?? c.kind,
                kec: kecamatan[c.kecamatanCode] ?? c.kecamatanCode,
                last: c.sightings[0] ? `${longDate(c.sightings[0].seenOn)} (${PRODUCT_LABEL[c.sightings[0].product] ?? c.sightings[0].product})` : '-',
                price: c.sightings[0]?.priceIdr != null ? rupiah(c.sightings[0].priceIdr) : '-',
                source: `${SOURCE_LABEL[c.source] ?? c.source}${c.active ? '' : ' (nonaktif)'}`,
                manage: mayDeleteSighting(access) ? (
                  <div className="flex flex-col gap-2">
                    {c.active ? (
                      <Act action={deactivateCompetitorAction} hidden={{ id: c.id }} className="flex flex-wrap items-end gap-2">
                        <Pick label="Alasan" name="alasan" options={REASON_LABEL} />
                        <Submit tone="secondary">Nonaktifkan</Submit>
                      </Act>
                    ) : null}
                    <Act action={eraseCompetitorAction} hidden={{ id: c.id }} className="flex flex-wrap items-end gap-2">
                      <Pick label="Alasan" name="alasan" options={REASON_LABEL} />
                      <Submit tone="secondary">Hapus beserta pengamatan</Submit>
                    </Act>
                  </div>
                ) : null,
              },
            }))}
          />
        )}
      </div>

      {write ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Tambah pesaing</h2>
          {dataset ? (
            <Act action={addCompetitorAction}>
              <Field label="Nama usaha" name="nama" required maxLength={100} />
              <Field label="Merek (opsional)" name="merek" maxLength={60} />
              <Pick label="Jenis" name="jenis" options={KIND_LABEL} />
              <Pick label="Kecamatan" name="kecamatan" options={kecamatan} />
              <Pick label="Sumber" name="sumber" options={SOURCE_LABEL} />
              <Area label="Catatan (opsional, tanpa nomor telepon, email, atau tautan)" name="catatan" maxLength={300} />
              <Submit>Tambah ke register</Submit>
            </Act>
          ) : (
            <p className="mt-2 text-text-2">Unggah data pasar dulu di Data pasar, supaya kecamatan bisa dipilih.</p>
          )}
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Catat pengamatan harga</h2>
          {competitors.length === 0 ? (
            <p className="mt-2 text-text-2">Tambahkan pesaing dulu.</p>
          ) : (
            <Act action={addSightingAction}>
              <Pick label="Pesaing" name="pesaing" options={names} />
              <Field label="Hari diamati" name="hari" type="date" required defaultValue={wibDate(Date.now())} />
              <Pick label="Produk" name="produk" options={PRODUCT_LABEL} />
              <Field label="Harga (Rp, opsional)" name="harga" hint="Bilangan bulat rupiah, 0 sampai 1.000.000." />
              <Field label="Tautan halaman publik (opsional)" name="tautan" maxLength={300} hint="Harus diawali https://." />
              <Area label="Catatan (opsional)" name="catatan" maxLength={300} />
              <Submit>Catat pengamatan</Submit>
            </Act>
          )}
        </>
      ) : (
        <div className="mt-8">
          <Note title="Peran Anda hanya boleh melihat pantauan pesaing.">Register ditulis oleh Marketing atau pemegang hak aiTeamManage.</Note>
        </div>
      )}

      {recent.length > 0 ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Pengamatan terbaru</h2>
          <div className="mt-3">
            <DenseTable
              columns={[
                { key: 'day', label: 'Hari' },
                { key: 'who', label: 'Pesaing' },
                { key: 'product', label: 'Produk' },
                { key: 'price', label: 'Harga', numeric: true },
                { key: 'act', label: 'Tindakan' },
              ]}
              rows={recent.map((s) => ({
                id: s.id,
                cells: {
                  day: longDate(s.seenOn),
                  who: s.competitor.name,
                  product: PRODUCT_LABEL[s.product] ?? s.product,
                  price: s.priceIdr !== null ? rupiah(s.priceIdr) : '-',
                  act: mayDeleteSighting(access) ? (
                    <Act action={deleteSightingAction} hidden={{ id: s.id }} className="flex">
                      <Submit tone="secondary">Hapus</Submit>
                    </Act>
                  ) : null,
                },
              }))}
            />
          </div>
        </>
      ) : null}
      <MarketAttribution lines={dataset?.attributions ?? ['Hitungan usaha depot air per kecamatan: belum ada data pasar.']} />
    </TimFrame>
  );
}
