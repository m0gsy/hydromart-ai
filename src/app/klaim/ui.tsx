// AI-30: the pieces the claim and content screens share. Server components; nothing is read in the browser.
import { Chip, type ChipKind } from '@/components/data-state';
import { CATEGORY_LABEL, LEGAL_LABEL, SOURCE_LABEL } from '@/lib/claims/labels';

import { Area, Field, Pick } from '../calon-mitra/ui';

/** The result of the last action, from the query string: only the fixed codes of the tables are shown. */
export function Notice({ e, ok, errors, done }: { e?: string; ok?: string; errors: Record<string, string>; done: Record<string, string> }) {
  const error = e && Object.hasOwn(errors, e) ? errors[e] : null;
  const message = ok && Object.hasOwn(done, ok) ? done[ok] : null;
  if (error) {
    return (
      <p role="alert" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
        {error}
      </p>
    );
  }
  return message ? (
    <p role="status" className="mt-4 rounded-hm border border-rule p-3">
      {message}
    </p>
  ) : null;
}

const CHIP: Record<string, ChipKind> = { DRAFT: 'empty', PENDING: 'attention', APPROVED: 'complete', REJECTED: 'hold', WITHDRAWN: 'hold', TAYANG: 'complete', REVISI: 'cool' };
export const StatusChip = ({ status, text }: { status: string; text: string }) => <Chip kind={CHIP[status] ?? 'plain'}>{text}</Chip>;


type ClaimValues = {
  text?: string;
  category?: string;
  sourceKind?: string;
  sourceRef?: string;
  sourceSha256?: string | null;
  validFrom?: string;
  validTo?: string | null;
  figureKey?: string | null;
  prospectusVersionId?: string | null;
};

/** The fields of a claim, empty for a new one and filled for a draft being edited. */
export function ClaimFields({ v = {}, versions = {} }: { v?: ClaimValues; /** Registered prospectus versions: id to label. */ versions?: Record<string, string> }) {
  return (
    <>
      <Area label="Teks klaim (4 sampai 280 karakter)" name="teks" required maxLength={280} defaultValue={v.text} />
      <Pick label="Kategori" name="kategori" options={CATEGORY_LABEL} defaultValue={v.category} />
      <Pick label="Jenis sumber" name="jenisSumber" options={SOURCE_LABEL} defaultValue={v.sourceKind} />
      <Field label="Sumber" name="sumber" required maxLength={200} defaultValue={v.sourceRef} hint='Contoh: "Prospektus versi 2026-11, bagian 4". Klaim bersumber asumsi HQ diawali "Asumsi HQ: ".' />
      <Field label="Hash dokumen (opsional)" name="hash" maxLength={64} defaultValue={v.sourceSha256 ?? undefined} hint="SHA-256 berkas sumber, 64 karakter heksadesimal, bila ada berkasnya." />
      <Field label="Berlaku dari" name="berlakuDari" type="date" required defaultValue={v.validFrom} />
      <Field label="Berlaku sampai (opsional)" name="berlakuSampai" type="date" defaultValue={v.validTo ?? undefined} />
      <details open={!!v.figureKey} className="rounded-hm border border-rule p-3">
        <summary className="type-label cursor-pointer text-ink">Angka resmi (opsional)</summary>
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-text-2">Hanya untuk kategori Keuangan, Kemitraan atau Harga (kecuali data perusahaan di bawah). Satu angka resmi hanya punya satu klaim yang berlaku pada satu hari.</p>
          <Field label="Kunci angka" name="kunciAngka" maxLength={61} defaultValue={v.figureKey ?? undefined} hint="Huruf kecil, angka, titik dan garis bawah, contoh: paket.owner.modal. Khusus perusahaan.stpw dan perusahaan.alamat: kategori Lainnya, sumber Dokumen, tanpa versi prospektus." />
          <Pick label="Versi prospektus" name="versiProspektus" options={versions} defaultValue={v.prospectusVersionId ?? undefined} empty="Tidak ada" />
        </div>
      </details>
    </>
  );
}

const LEGAL_CHIP: Record<string, ChipKind> = { NONE: 'empty', CLEARED: 'complete', CHANGES: 'attention', NOT_CLEARED: 'hold', EXPIRED: 'attention' };
export const LegalChip = ({ state }: { state: string }) => <Chip kind={LEGAL_CHIP[state] ?? 'plain'}>{LEGAL_LABEL[state] ?? state}</Chip>;
