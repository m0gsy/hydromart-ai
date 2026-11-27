// AI-16: the pieces the simulation page, the saved run and the print view share.
import { DenseTable } from '@/components/cards';
import { Chip } from '@/components/data-state';
import { versionHistory } from '@/lib/area/read';
import { prisma } from '@/lib/db';
import { longDate, monthLabel, wibDate } from '@/lib/read/format';
import { HEADER, SCENARIOS, shown, type ParamRow, type Scenario, type ScenarioResult, type SimResult } from '@/lib/sim/depot';

const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
export const idr = (n: number) => `${n < 0 ? '-' : ''}Rp${nf.format(Math.abs(n))}`;
const NAME: Record<Scenario, string> = { pesimis: 'Pesimis', dasar: 'Dasar', optimis: 'Optimis' };
const AREA_SOURCE = { ASSUMED: 'belum dikonfirmasi HQ', TYPED: 'diketik', SURVEY: 'hasil survei' } as const;
export const PACKAGE_NAME = { OWNER: 'Paket Owner', GROUP: 'Paket Grup' } as const;

/** "Parameter versi n, berlaku mulai ..., diubah ... oleh ...", or the code-defaults sentence. */
export async function versionLine(version: number | null, effectiveFrom: string | null): Promise<string> {
  if (version === null || effectiveFrom === null) return 'Parameter: belum ada versi tersimpan, memakai nilai bawaan kode.';
  const row = (await versionHistory(prisma, 50).catch(() => [])).find((h) => h.number === version);
  const base = `Parameter versi ${version}, berlaku mulai ${monthLabel(`${effectiveFrom}-01`)}`;
  return row ? `${base}, diubah ${longDate(wibDate(row.createdAt))} oleh ${row.createdByRole}` : base;
}

export const prospectusLine = (h: { versionLabel: string; handedOn: string } | null): string =>
  h
    ? `Prospektus yang diserahkan ke calon mitra ini: versi ${h.versionLabel}, diserahkan ${longDate(h.handedOn)}`
    : 'Belum ada serah terima prospektus. Simulasi ini hanya alat internal dan belum boleh ditunjukkan ke calon mitra.';

export function Disclaimer({ rows }: { rows: readonly ParamRow[] }) {
  return (
    <div className="mt-3">
      <p className="font-semibold">{HEADER}</p>
      {rows.some((r) => r.areaSource === 'ASSUMED') ? <p className="mt-1">Sebagian nilai belum dikonfirmasi HQ.</p> : null}
    </div>
  );
}

export function ParamTable({ rows }: { rows: readonly ParamRow[] }) {
  return (
    <>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Asumsi yang dipakai</h2>
      <DenseTable
        columns={[
          { key: 'what', label: 'Asumsi' },
          { key: 'value', label: 'Nilai', numeric: true },
          { key: 'source', label: 'Sumber' },
        ]}
        rows={rows.map((r) => ({
          id: `${r.key}-${r.scope}`,
          cells: {
            what: r.label,
            value: `${nf.format(shown(r))} ${r.unit}`.trim(),
            source: (
              <span>
                {r.source} <Chip kind={r.areaSource === 'ASSUMED' ? 'attention' : 'note'}>{AREA_SOURCE[r.areaSource]}</Chip>
              </span>
            ),
          },
        }))}
      />
    </>
  );
}

const month = (n: number | null) => (n === null ? 'lebih dari 36 bulan' : `bulan ke-${n}`);

export function Scenarios({ result }: { result: SimResult }) {
  const cell = (f: (s: ScenarioResult) => string) => Object.fromEntries(SCENARIOS.map((s) => [s, f(result.scenarios[s])]));
  return (
    <>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Tiga skenario</h2>
      <p className="mt-2 text-text-2">
        {PACKAGE_NAME[result.package]}, {result.depotCount} depot, harga rata-rata {idr(result.avgPriceIdr)} per galon.
        {result.package === 'GROUP' ? ` Paket Grup dihitung sebagai ${result.depotCount} depot yang sama; belum memasukkan biaya bersama atau jadwal buka bertahap.` : ''}
      </p>
      <DenseTable
        columns={[
          { key: 'what', label: 'Ukuran' },
          ...SCENARIOS.map((s) => ({ key: s, label: NAME[s], numeric: true })),
        ] as [{ key: string; label: string; numeric?: boolean }, ...{ key: string; label: string; numeric?: boolean }[]]}
        rows={[
          { id: 'invest', cells: { what: 'Modal awal', ...cell(() => idr(result.investmentIdr)) } },
          { id: 'bep', cells: { what: 'Titik impas bulanan (BEP)', ...cell((s) => month(s.bepMonth)) } },
          { id: 'payback', cells: { what: 'Periode pengembalian modal', ...cell((s) => month(s.paybackMonth)) } },
          { id: 'vol', cells: { what: 'Volume bulan ke-12 (galon)', ...cell((s) => nf.format(s.stableMonthly.volGallons)) } },
          { id: 'omzet', cells: { what: 'Omzet bulan ke-12', ...cell((s) => idr(s.stableMonthly.omzet)) } },
          { id: 'net', cells: { what: 'Laba bersih bulan ke-12', ...cell((s) => idr(s.stableMonthly.net)) } },
        ]}
      />
      {SCENARIOS.some((s) => result.scenarios[s].capped) ? <p className="mt-2">Volume dibatasi kapasitas depot ({nf.format(result.capacityGallons)} galon per bulan).</p> : null}
      {result.investmentOverridden ? <p className="mt-1">Modal awal diubah Sales untuk simulasi ini.</p> : null}
    </>
  );
}

export function MonthlyTable({ scenario }: { scenario: ScenarioResult }) {
  return (
    <>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">36 bulan, skenario dasar</h2>
      <DenseTable
        columns={[
          { key: 't', label: 'Bulan' },
          { key: 'vol', label: 'Volume (galon)', numeric: true },
          { key: 'omzet', label: 'Omzet', numeric: true },
          { key: 'royalty', label: 'Royalti dan biaya HQ', numeric: true },
          { key: 'net', label: 'Laba bersih', numeric: true },
          { key: 'cum', label: 'Kumulatif', numeric: true },
        ]}
        rows={scenario.monthly.map((m) => ({
          id: String(m.t),
          cells: { t: String(m.t), vol: nf.format(m.volGallons), omzet: idr(m.omzet), royalty: idr(m.royalty), net: idr(m.net), cum: idr(m.cumulative) },
        }))}
      />
    </>
  );
}
