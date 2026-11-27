import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, Note } from '@/components/data-state';
import {
  ASSUMPTION_KEYS,
  defaultEntries,
  entryId,
  GROUP_TITLE,
  percentOf,
  type Entry,
  type Group,
  type KeyDef,
} from '@/lib/area/assumptions';
import { categoryLabel } from '@/lib/area/categories';
import { loadStored, versionHistory } from '@/lib/area/read';
import { prisma } from '@/lib/db';
import { count, longDate, monthLabel, wibClock, wibDate } from '@/lib/read/format';

import { Act, Area, Field, Submit } from '../../calon-mitra/ui';
import { importHouseholdsAction, saveAssumptionsAction } from '../actions';
import { gate, openPasar, PasarFrame, Result } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Asumsi harga dan biaya' };

const FILE =
  'min-h-11 w-full rounded-hm border border-ink bg-surface px-3 py-2 text-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const INPUT = 'min-h-11 w-40 rounded-hm border border-ink bg-surface px-3 text-right text-ink focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const GROUPS: Group[] = ['volume', 'harga', 'biaya', 'b2c', 'pesaing', 'simulasi'];
const when = (at: Date) => `${longDate(wibDate(at))}, ${wibClock(at)}`;

/** The row's name: a category, a month since start, a segment, a province, or the key's own label. */
function scopeLabel(def: KeyDef, scope: string): string {
  const [kind = '', rest = ''] = scope.split(':');
  if (kind === 'cat') return categoryLabel(rest);
  if (kind === 'ramp') return `Bulan ke-${rest}${rest === '6' ? ' dan seterusnya' : ''}`;
  if (kind === 'seg') return `Harga ${rest.toLowerCase()}`;
  if (kind === 'prov') return `Provinsi ${rest}`;
  if (kind === 'depot') return `${def.label}, depot ${rest}`;
  return def.label;
}

const SOURCE_CHIP = {
  ASSUMED: <Chip kind="attention">ASUMSI AWAL, ganti dengan hasil survei Tahap 1</Chip>,
  TYPED: <Chip kind="note">diketik</Chip>,
  SURVEY: <Chip kind="complete">hasil survei</Chip>,
} as const;

/** AREA-4: the prices, costs and volume inputs of the market model, versioned by effective month. */
export default async function AsumsiPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openPasar('/data-pasar/asumsi');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <PasarFrame>
        <div className="mt-4">{stop}</div>
      </PasarFrame>
    );
  }
  const manage = access.manage;
  const month = wibDate(Date.now()).slice(0, 7);
  const [stored, history] = await Promise.all([loadStored(prisma, month), versionHistory(prisma)]);
  const have = new Map<string, Entry>(defaultEntries().map((e) => [entryId(e.key, e.scope), e]));
  for (const e of stored.entries) have.set(entryId(e.key, e.scope), e);

  const input = (def: KeyDef, scope: string, e: Entry | undefined) => {
    const name = `${def.options ? 't' : 'v'}:${def.key}|${scope}`;
    if (!manage) return def.options ? (e?.text ?? '') : e?.num === null || e?.num === undefined ? '' : String(def.percent ? percentOf(e.num) : e.num).replace('.', ',');
    if (def.options) {
      return (
        <select name={name} defaultValue={e?.text ?? ''} aria-label={scopeLabel(def, scope)} className={INPUT}>
          {def.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    const value = e?.num === null || e?.num === undefined ? '' : String(def.percent ? percentOf(e.num) : e.num);
    return <input name={name} defaultValue={value} inputMode="decimal" aria-label={scopeLabel(def, scope)} className={INPUT} />;
  };

  const section = (group: Group) => (
    <section key={group}>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">{GROUP_TITLE[group]}</h2>
      {group === 'simulasi' ? (
        <p className="mt-2 text-text-2">
          Tarif royalti dan biaya: isi hanya dari prospektus terdaftar; ubah tarif lewat perubahan prospektus, perjanjian, dan STPW (PP 35/2024 Ps. 18) sebelum dipakai di sini. Sampai
          itu, 5% dari omzet tanpa biaya tetap adalah asumsi HQ sementara.
        </p>
      ) : null}
      {ASSUMPTION_KEYS.filter((d) => d.group === group).map((def) => {
        if (def.key === 'households') {
          const filled = stored.entries.filter((e) => e.key === 'households').length;
          return (
            <p key={def.key} className="mt-3">
              {filled > 0 ? `${def.label}: ${count(filled, 'kecamatan')} terisi.` : `${def.label}: data BPS belum diisi.`}
            </p>
          );
        }
        const scopes = [...def.rows, ...stored.entries.filter((e) => e.key === def.key && e.scope.startsWith('depot:')).map((e) => e.scope)];
        return (
          <div key={def.key} className="mt-4">
            <h3 className="type-label text-ink">{`${def.label} (${def.unit})`}</h3>
            <DenseTable
              columns={[
                { key: 'what', label: 'Isian' },
                { key: 'value', label: 'Nilai', numeric: true },
                { key: 'source', label: 'Asal nilai' },
              ]}
              rows={scopes.map((scope) => {
                const e = have.get(entryId(def.key, scope));
                return { id: `${def.key}-${scope}`, cells: { what: scopeLabel(def, scope), value: input(def, scope, e), source: SOURCE_CHIP[e?.source ?? 'ASSUMED'] } };
              })}
            />
          </div>
        );
      })}
    </section>
  );

  const body = GROUPS.map(section);
  return (
    <PasarFrame>
      <h1 className="type-display mt-4">Asumsi harga dan biaya</h1>
      <p className="mt-2 text-text-2">
        {stored.version === null
          ? 'Belum ada versi tersimpan: yang tampil nilai awal dari kode, semuanya ASUMSI AWAL.'
          : `Versi ${stored.version} berlaku sejak ${monthLabel(`${stored.effectiveFrom}-01`)}.`}{' '}
        Harga, biaya dan kapasitas depot diketik tangan: Ops HYDROMART belum punya datanya.
      </p>
      <Result q={q} />
      {manage ? (
        <Act action={saveAssumptionsAction} className="mt-3 flex flex-col gap-3">
          <div className="grid max-w-xl gap-3">
            <Field label="Berlaku mulai" name="bulan" type="month" defaultValue={month} required />
            <Area label="Alasan" name="alasan" required maxLength={300} />
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="survei" value="ya" className="size-6" />
              <span>Nilai yang saya ubah berasal dari survei Tahap 1</span>
            </label>
          </div>
          {body}
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Pengecualian per depot</h2>
          <div className="grid max-w-xl gap-3">
            <Field label="Kode depot" name="depotKode" maxLength={24} hint="Kosongkan kalau tidak ada." />
            <Field label="Biaya tetap depot ini (Rp/bulan)" name="depotBiaya" />
            <Field label="Kapasitas depot ini (galon/bulan)" name="depotKapasitas" />
          </div>
          <div>
            <Submit>Simpan versi baru</Submit>
          </div>
        </Act>
      ) : (
        <>
          <div className="mt-4">
            <Note title="Anda boleh melihat, tidak mengubah.">Hanya Direksi dan SUPER_ADMIN yang boleh menyimpan versi asumsi.</Note>
          </div>
          {body}
        </>
      )}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Riwayat versi</h2>
      {history.length === 0 ? (
        <p className="mt-2 text-text-2">Belum ada versi tersimpan.</p>
      ) : (
        <DenseTable
          columns={[
            { key: 'number', label: 'Versi' },
            { key: 'from', label: 'Berlaku mulai' },
            { key: 'who', label: 'Peran' },
            { key: 'at', label: 'Disimpan' },
            { key: 'changed', label: 'Nilai berubah', numeric: true },
            { key: 'note', label: 'Alasan' },
          ]}
          rows={history.map((h) => ({
            id: String(h.number),
            cells: {
              number: String(h.number),
              from: monthLabel(`${h.effectiveFrom}-01`),
              who: h.createdByRole,
              at: when(h.createdAt),
              changed: String(h.changed),
              note: h.fromSurvey ? `${h.note} (hasil survei Tahap 1)` : h.note,
            },
          }))}
        />
      )}

      {manage && access.role === 'SUPER_ADMIN' ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Impor rumah tangga BPS</h2>
          <p className="mt-2 text-text-2">
            Berkas CSV dengan dua kolom: <code>kecamatanCode,households</code> (kode kecamatan 7 digit, jumlah rumah tangga). Paling banyak 1.000 baris dan 1 MB. Hasilnya jadi
            versi asumsi baru.
          </p>
          <Act action={importHouseholdsAction} enctype="multipart/form-data">
            <input name="berkas" type="file" accept=".csv" required className={FILE} aria-label="Berkas CSV rumah tangga" />
            <Submit>Impor</Submit>
          </Act>
        </>
      ) : null}
    </PasarFrame>
  );
}
