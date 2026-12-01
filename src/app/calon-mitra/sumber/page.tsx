import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { monthChoices, money } from '@/lib/attribution/format';
import { sourceReport } from '@/lib/attribution/report';
import { attributionOn, MONTH } from '@/lib/attribution/rules';
import { prisma } from '@/lib/db';
import { longDate, monthLabel, wibDate } from '@/lib/read/format';

import { Pick, blocked, CrmFrame, one, openCrm, SubNav } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sumber dan biaya iklan' };

/** AI-17a: where the calon mitra of a month came from, and what the campaigns cost per calon mitra, per berkualitas and per menang. Off until ATTRIBUTION_ENABLED. */
export default async function SumberPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!attributionOn()) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openCrm('/calon-mitra/sumber');
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const now = Date.now();
  const months = monthChoices(now);
  const month = months.find((m) => m === one(q.bulan) && MONTH.test(m)) ?? months[0]!;
  const rows = await sourceReport(prisma, access.legalEntities.map((e) => e.id), month, { mask: access.kind === 'aggregate' });
  return (
    <CrmFrame access={access} now={now}>
      <SubNav access={access} current="sumber" />
      <h1 className="type-display mt-4">Sumber dan biaya iklan</h1>
      <p className="mt-2 text-text-2">
        Calon mitra yang masuk pada bulan terpilih (hari WIB), menurut asalnya. Data per {longDate(wibDate(now))}; angka berkualitas dan menang masih bisa bertambah, jadi jangan menghentikan kampanye
        karena biaya per menang bulan terbaru.
      </p>
      <form method="get" className="mt-4 flex flex-wrap items-end gap-4">
        <Pick label="Bulan" name="bulan" options={Object.fromEntries(months.map((m) => [m, monthLabel(`${m}-01`)]))} defaultValue={month} />
        <button type="submit" className="inline-flex min-h-12 items-center rounded-hm border border-ink px-5 font-semibold">
          Terapkan
        </button>
      </form>
      {rows.length === 0 ? (
        <div className="mt-4">
          <EmptyNote title="Belum ada calon mitra di bulan ini" />
        </div>
      ) : (
        <div className="mt-4">
          <DenseTable
            columns={[
              { key: 'sumber', label: 'Sumber' },
              { key: 'masuk', label: 'Calon mitra', numeric: true },
              { key: 'panas', label: 'Panas atau hangat', numeric: true },
              { key: 'kualitas', label: 'Berkualitas', numeric: true },
              { key: 'menang', label: 'Menang', numeric: true },
              { key: 'biaya', label: 'Biaya', numeric: true },
              { key: 'perLead', label: 'Per calon mitra', numeric: true },
              { key: 'perKualitas', label: 'Per berkualitas', numeric: true },
              { key: 'perMenang', label: 'Per menang', numeric: true },
            ]}
            rows={rows.map((r) => ({
              id: r.key,
              cells: r.small
                ? { sumber: r.label, masuk: 'kurang dari 3', panas: '', kualitas: '', menang: '', biaya: '', perLead: '', perKualitas: '', perMenang: '' }
                : { sumber: r.label, masuk: r.leads, panas: r.warm, kualitas: r.qualified, menang: r.won, biaya: r.spend === null ? '' : money(r.spend), perLead: r.spend === null ? '' : money(r.perLead), perKualitas: r.spend === null ? '' : money(r.perQualified), perMenang: r.spend === null ? '' : money(r.perWon) },
            }))}
          />
        </div>
      )}
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Cara membaca</h2>
      <ul className="mt-2 list-disc pl-5 text-text-2">
        <li>Berkualitas: pernah mencapai tahap Berkualitas atau sesudahnya; kalah di kemudian hari tidak menghapusnya. Menang: tanggal menang sudah tercatat.</li>
        <li>Biaya diisi tangan per kampanye per bulan di Iklan; baris tanpa kampanye tidak punya biaya. Biaya per calon mitra, per berkualitas dan per menang tertulis belum ada bila belum ada biaya atau belum ada hitungannya.</li>
        <li>Kode belum terdaftar: kode di tautan yang belum didaftarkan sebagai kampanye. Begitu didaftarkan di Iklan, calon mitra itu otomatis masuk ke kampanyenya. Tanpa data sumber: calon mitra dari sebelum pencatatan sumber dinyalakan.</li>
        <li>
          Wilayah sasaran kampanye dipilih dari{' '}
          <Link variant="action" href="/wilayah">
            peta peluang
          </Link>
          ; calon mitra dihitung per kota dan provinsi, bukan per kecamatan.
        </li>
      </ul>
    </CrmFrame>
  );
}
