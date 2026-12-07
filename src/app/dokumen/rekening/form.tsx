import { Act, Field } from '../../calon-mitra/ui';
import { Op } from '../../kelola-situs/ui';
import { editAccountAction } from './actions';

type Values = { bankName: string; accountNumber: string; accountHolder: string; evidenceRef: string; evidenceSha256: string | null; effectiveFrom: string };

/** The fields of one version, for a new draft (no id) or the edit of an existing one. Simpan and Ajukan post the same form. */
export function AccountForm({ entity, id, v, holderHint }: { entity: string; id?: string; v?: Values; holderHint: string }) {
  return (
    <Act action={editAccountAction} hidden={{ entity, ...(id ? { accountId: id } : {}) }}>
      <Field label="Nama bank" name="bank" required maxLength={60} defaultValue={v?.bankName} />
      <Field label="Nomor rekening (hanya angka, 5 sampai 30)" name="nomor" required maxLength={40} defaultValue={v?.accountNumber} />
      <Field label="Nama pemilik rekening" name="pemilik" required maxLength={120} defaultValue={v?.accountHolder} hint={`Harus sama dengan nama badan hukum: ${holderHint}`} />
      <Field label="Bukti (nomor atau nama surat bank, atau buku rekening)" name="bukti" required maxLength={200} defaultValue={v?.evidenceRef} />
      <Field label="Sidik jari berkas bukti, sha256 (boleh kosong)" name="sha" maxLength={64} defaultValue={v?.evidenceSha256 ?? ''} />
      <Field label="Berlaku mulai (YYYY-MM-DD)" name="berlaku" required maxLength={10} defaultValue={v?.effectiveFrom} />
      <div className="flex flex-wrap gap-3">
        <Op op="simpan" label="Simpan draf" primary />
        <Op op="ajukan" label="Ajukan" primary />
      </div>
      <p className="type-caption text-text-2">Ajukan menyimpan dulu, lalu menunggu orang lain menyetujui. Setelah diajukan, isinya terkunci.</p>
    </Act>
  );
}
