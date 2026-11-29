// AI-30c: the fields of an ad variant, empty for a new one and filled for a draft being edited.
import { AD_CTA, AD_DESTINATION, AD_FORMAT } from '@/lib/ads/labels';
import { LIMITS } from '@/lib/ads/rules';
import type { AdInput } from '@/lib/ads/service';

import { Area, Field, Pick } from '../calon-mitra/ui';
import type { PickableClaim } from '../konten/ui';

// ponytail: only an image or a carousel until AI-18 gives the video format an approved video item to point at.
const FORMATS = { GAMBAR: AD_FORMAT.GAMBAR!, KARUSEL: AD_FORMAT.KARUSEL! };

export function VariantFields({ v, claims, cited = [] }: { v?: Partial<AdInput>; claims: PickableClaim[]; cited?: string[] }) {
  return (
    <>
      <Pick label="Format" name="format" options={FORMATS} defaultValue={v?.format} />
      <Field label={`Judul (paling banyak ${LIMITS.headline} karakter)`} name="judul" required maxLength={LIMITS.headline} defaultValue={v?.headline} hint="Tulis sendiri, singkat. Klaim tidak masuk judul karena tidak muat." />
      <Area label={`Teks utama (paling banyak ${LIMITS.primaryText} karakter)`} name="teks" required maxLength={LIMITS.primaryText} defaultValue={v?.primaryText} />
      <Field label={`Deskripsi (opsional, paling banyak ${LIMITS.description} karakter)`} name="deskripsi" maxLength={LIMITS.description} defaultValue={v?.description} />
      <Pick label="Tombol ajakan" name="ajakan" options={AD_CTA} defaultValue={v?.cta} />
      <Pick label="Tujuan" name="tujuan" options={AD_DESTINATION} defaultValue={v?.destination} />
      <Field label="ID formulir Meta (hanya untuk tujuan formulir Meta)" name="formMeta" maxLength={30} defaultValue={v?.metaFormId} hint="Angka 5 sampai 30 digit, harus terdaftar di META_LEADS_FORM_IDS." />
      <Area label="Brief visual (foto asli dari tim, tanpa orang atau depot buatan AI)" name="brief" maxLength={LIMITS.visualBrief} defaultValue={v?.visualBrief} />
      <Field label="Mulai tayang (rencana)" name="mulai" type="date" required defaultValue={v?.planStart} />
      <Field label="Selesai (rencana)" name="selesai" type="date" required defaultValue={v?.planEnd} />
      <ClaimPicker claims={claims} cited={cited} />
    </>
  );
}

/** The claims an ad may cite: approved and valid, pick 1 to 3. */
export function ClaimPicker({ claims, cited = [] }: { claims: PickableClaim[]; cited?: string[] }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="type-label text-ink">Klaim yang dikutip (1 sampai {LIMITS.claims})</legend>
      <p className="type-caption text-label">Hanya klaim yang disetujui dan berlaku sepanjang rencana tayang. Setiap angka di iklan harus ada di salah satu klaim yang dikutip.</p>
      {claims.length === 0 ? <p>Belum ada klaim yang disetujui.</p> : null}
      {claims.map((c) => (
        <label key={c.id} className="flex min-h-11 items-start gap-2">
          <input type="checkbox" name="klaim" value={c.id} defaultChecked={cited.includes(c.id)} className="mt-1" />
          <span>
            {c.text} <span className="type-caption text-label">(berlaku {c.validFrom}{c.validTo ? ` sampai ${c.validTo}` : ''})</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
