import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { bulanList, LEVEL_NAME, loadHeadline, loadPage, loadShared, parseParams, PAGE_SIZE, MAX_DEPOTS, HEADLINE_ROWS, type Row } from '@/lib/area/wilayah';
import { readerFor, Run } from '@/lib/read/load';
import { count, monthLabel, rupiah } from '@/lib/read/format';

import { Pick, Submit } from '../calon-mitra/ui';
import { gate, MarketAttribution, openPasar } from '../data-pasar/ui';
import { ASSUMED_CHIP, NONE, show, SourceNotes, WilayahFrame } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Wilayah' };

const num = (n: number) => count(Math.round(n), '').trim();
const one = (n: number) => new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
const rp = (n: number) => rupiah(Math.round(n));
const KEC_ONLY = 'hanya tingkat kecamatan';

export default async function WilayahPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openPasar('/wilayah');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <WilayahFrame>
        <div className="mt-4">{stop}</div>
      </WilayahFrame>
    );
  }
  const { reader } = readerFor(session);
  const run = new Run(reader, Date.now(), session.role, '/wilayah');
  const p = parseParams(q, run.now);
  const sh = await loadShared(run, prisma, p, p.tingkat);
  if (!sh) {
    return (
      <WilayahFrame>
        <h1 className="type-display mt-4">Wilayah</h1>
        <div className="mt-4">
          <EmptyNote>
            Belum ada data pasar.{' '}
            <Link variant="action" arrow href="/data-pasar">
              Unggah dulu di Data pasar
            </Link>
          </EmptyNote>
        </div>
      </WilayahFrame>
    );
  }
  const [page, hl] = await Promise.all([loadPage(prisma, sh, p.tingkat, p.hal), loadHeadline(prisma, sh)]);
  const { a, dataset: ds, asked } = sh;
  const bulanOptions = Object.fromEntries(bulanList(run.now).map((m) => [m, monthLabel(`${m}-01`)]));
  const depotOptions = { ...Object.fromEntries(sh.depots.map((d) => [d.code, `${d.name} (${d.code})`])), ...(sh.networkWide ? { luar: 'Di luar area' } : {}) };
  const href = (n: number) => `/wilayah?${new URLSearchParams({ tingkat: p.tingkat, bulan: p.bulan, ...(sh.depot !== undefined ? { depot: sh.depot === '' ? 'luar' : sh.depot } : {}), hal: String(n) })}`;
  const unduh = `/wilayah/unduh?${new URLSearchParams({ bulan: p.bulan, ...(sh.depot !== undefined ? { depot: sh.depot === '' ? 'luar' : sh.depot } : {}) })}`;
  const regionName = (r: Row) => (r.name ? `${r.name} (${r.code})` : `Sel ${r.code}`);
  const depotName = (r: Row) => r.depot || 'luar area';
  const sources = [
    ['Pelanggan (R-01)', asked.r01.note],
    ['Belum terlayani (R-02)', asked.r02.note],
    ['Prospek (B-01)', asked.b01.note],
    ['Jadi pelanggan (B-02)', asked.b02.note],
    ['Kunjungan (B-03)', asked.b03.note],
  ] satisfies [string, string | null][];

  return (
    <WilayahFrame>
      <h1 className="type-display mt-4">Wilayah</h1>
      <p className="mt-2 text-text-2">
        Kolom Celah B2C dan Omzet celah menunjukkan wilayah dengan permintaan tinggi tetapi belum terlayani; ini peta peluang Riset Pasar.{' '}
        <Link variant="action" href="/pesaing">
          Pantauan pesaing
        </Link>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Chip kind="attention">ESTIMASI</Chip>
        <Chip kind="plain">
          {a.version === null ? 'Belum ada versi asumsi tersimpan: nilai awal dari kode' : `Asumsi versi ${a.version}, berlaku mulai ${monthLabel(`${a.effectiveFrom}-01`)}`}
        </Chip>
        {a.isPlaceholder ? <Chip kind="attention">{ASSUMED_CHIP}</Chip> : null}
        <Chip kind="plain">{`Data pasar ${monthLabel(`${ds.period}-01`)}, rilis ${ds.release || 'tidak ada'}`}</Chip>
        <Chip kind="plain">{`Pelanggan dan permintaan: ${monthLabel(`${p.bulan}-01`)}; prospek: keadaan sekarang`}</Chip>
      </div>

      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <Pick label="Depot" name="depot" options={depotOptions} defaultValue={sh.depot === undefined ? '' : sh.depot === '' ? 'luar' : sh.depot} empty="Semua depot" />
        <Pick label="Tingkat" name="tingkat" options={LEVEL_NAME} defaultValue={p.tingkat} />
        <Pick label="Bulan" name="bulan" options={bulanOptions} defaultValue={p.bulan} />
        <Submit tone="secondary">Terapkan</Submit>
        <Link variant="action" arrow href={unduh}>
          Unduh Excel (06 sampai 10)
        </Link>
      </form>
      {sh.depot !== undefined ? (
        <p className="mt-2 text-text-2">Angka ini untuk semua depot yang boleh Anda baca; belum bisa dipilah per depot. Hanya data pasar dan potensi yang mengikuti depot pilihan.</p>
      ) : null}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Potensi per depot (perkiraan kasar, menurut kecamatan)</h2>
      {hl.depots.length === 0 ? (
        <p className="mt-4 text-text-2">Tidak ada baris untuk pilihan ini.</p>
      ) : (
        <div className="mt-3">
          <DenseTable
            columns={[
              { key: 'depot', label: 'Depot' },
              { key: 'cap', label: 'Kapasitas (galon/bulan)', numeric: true },
              { key: 'free', label: 'Potensi tanpa batas (galon/bulan)', numeric: true },
              { key: 'vol', label: 'Potensi dibatasi kapasitas (galon/bulan)', numeric: true },
              { key: 'omzet', label: 'Omzet (per bulan)', numeric: true },
              { key: 'margin', label: 'Margin (per bulan)', numeric: true },
              { key: 'fixed', label: 'Biaya tetap (per bulan)', numeric: true },
              { key: 'after', label: 'Margin setelah biaya tetap', numeric: true },
            ]}
            rows={hl.depots.map((d) => ({
              id: d.code ?? 'luar',
              cells: {
                depot: d.code ?? 'Di luar area (tanpa depot, belum dibatasi kapasitas)',
                cap: d.code === null ? '-' : num(d.p.capacity),
                free: num(d.p.volumeTanpaBatas),
                vol: num(d.p.volume),
                omzet: rp(d.p.omzet),
                margin: rp(d.p.margin),
                fixed: d.code === null ? '-' : rp(d.p.fixedCost),
                after: d.code === null ? '-' : rp(d.p.marginAfterFixed),
              },
            }))}
          />
        </div>
      )}
      <p className="type-caption mt-2 text-label">
        Potensi = usaha ber-telepon x prospek berkualitas x konversi x kenaikan bertahap (bulan ke-6) x (1 - berhenti) x galon per minggu x 4,33, paling banyak sebesar kapasitas depot. Jumlah dihitung dari angka yang belum dibulatkan.
      </p>
      <p className="type-caption text-label">Usaha yang sudah jadi pelanggan tidak dikurangkan (datanya tidak ada). B2C belum dibatasi kapasitas. Angka ini perkiraan kasar: satu kecamatan dihitung untuk depot yang melayani titik tengahnya.</p>
      {hl.truncated ? <p className="type-caption text-label">{`Hanya ${num(HEADLINE_ROWS)} baris dengan usaha terbanyak yang dihitung.`}</p> : null}
      {hl.moreDepots ? <p className="type-caption text-label">{`Hanya ${MAX_DEPOTS} depot pertama ditampilkan.`}</p> : null}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">{`Per wilayah: potensi (${LEVEL_NAME[p.tingkat]})`}</h2>
      {page.rows.length === 0 ? (
        <p className="mt-4 text-text-2">Tidak ada baris untuk pilihan ini.</p>
      ) : (
        <div className="mt-3">
          <DenseTable
            columns={[
              { key: 'area', label: 'Wilayah' },
              { key: 'depot', label: 'Depot' },
              { key: 'biz', label: 'Usaha', numeric: true },
              { key: 'phone', label: 'Punya telepon', numeric: true },
              { key: 'prospek', label: 'Prospek berkualitas', numeric: true },
              { key: 'vol', label: 'Potensi B2B (galon/bulan)', numeric: true },
              { key: 'omzet', label: 'Omzet', numeric: true },
              { key: 'margin', label: 'Margin', numeric: true },
              { key: 'b2c', label: 'Potensi B2C (rumah tangga)', numeric: true },
              { key: 'aktual', label: 'Pelanggan aktual (batas atas)', numeric: true },
              { key: 'celah', label: 'Celah B2C (rumah tangga)', numeric: true },
              { key: 'celahOmzet', label: 'Omzet celah', numeric: true },
            ]}
            rows={page.rows.map((r) => ({
              id: `${p.tingkat}-${r.code}`,
              cells: {
                area: regionName(r),
                depot: depotName(r),
                biz: num(r.businesses),
                phone: num(r.withPhone),
                prospek: one(r.prospek),
                vol: num(r.volume),
                omzet: rp(r.omzet),
                margin: rp(r.margin),
                b2c: b2cCell(r, (c) => c.potensiRt, one),
                aktual: r.aktual ? show(r.aktual, num) : KEC_ONLY,
                celah: b2cCell(r, (c) => c.celahRt, one),
                celahOmzet: b2cCell(r, (c) => c.omzet, rp),
              },
            }))}
          />
        </div>
      )}
      <p className="type-caption mt-2 text-label">
        Potensi B2B di tabel ini belum dibatasi kapasitas depot; pagunya ada di tabel depot. Pelanggan aktual memuat semua pelanggan bernama di kecamatan itu, termasuk usaha, jadi celah B2C cenderung terlalu kecil. Potensi B2C sudah dikurangi pesaing.
      </p>

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Per wilayah: kegiatan dan permintaan</h2>
      {sh.depot !== undefined ? <p className="mt-2 text-text-2">Angka ini untuk semua depot yang boleh Anda baca; belum bisa dipilah per depot.</p> : null}
      {page.rows.length === 0 ? null : (
        <div className="mt-3">
          <DenseTable
            columns={[
              { key: 'area', label: 'Wilayah' },
              { key: 'b01', label: 'Prospek (B-01)', numeric: true },
              { key: 'b02', label: 'Jadi pelanggan bulan ini (B-02)', numeric: true },
              { key: 'b03', label: 'Kunjungan (B-03)', numeric: true },
              { key: 'r01', label: 'Pelanggan (R-01)', numeric: true },
              { key: 'orders', label: 'Pesanan', numeric: true },
              { key: 'galon', label: 'Galon terjual', numeric: true },
              { key: 'r02', label: 'Belum terlayani (R-02)', numeric: true },
            ]}
            rows={page.rows.map((r) => ({
              id: `${p.tingkat}-${r.code}-act`,
              cells: {
                area: regionName(r),
                b01: show(r.b01, num),
                b02: show(r.b02, num),
                b03: show(r.b03, num),
                r01: show(r.r01, num),
                orders: show(r.orders, num),
                galon: show(r.galon, num),
                r02: sh.networkWide ? show(r.r02, num) : 'hanya untuk peran yang membaca semua depot',
              },
            }))}
          />
        </div>
      )}
      <SourceNotes notes={sources} />
      <p className="mt-3 flex items-center gap-4 text-text-2">
        <span>{`Halaman ${page.hal} dari ${page.pages}, ${num(page.total)} wilayah (${PAGE_SIZE} per halaman)`}</span>
        {page.hal > 1 ? <Link href={href(page.hal - 1)}>Sebelumnya</Link> : null}
        {page.hal < page.pages ? <Link href={href(page.hal + 1)}>Berikutnya</Link> : null}
      </p>
      <MarketAttribution lines={ds.attributions} />
      <p className="type-caption mt-2 text-label">
        Pelanggan dan permintaan: sumber Aplikasi Ops HYDROMART, tanpa nama dan tanpa alamat; angka kurang dari 3 ditahan.
      </p>
    </WilayahFrame>
  );
}

function b2cCell(r: Row, pick: (c: NonNullable<Row['b2c']>) => number | null, f: (n: number) => string): string {
  if (!r.b2c) return KEC_ONLY;
  if (r.b2c.reason === 'bps') return 'data BPS belum diisi';
  if (r.b2c.reason === 'provinsi') return 'pangsa provinsi belum diisi';
  const v = pick(r.b2c);
  return v === null ? (r.aktual ? show(r.aktual, num) : NONE) : f(v);
}
