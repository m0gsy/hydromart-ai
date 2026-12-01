// AI-15 (PR-S2): the block editor as a server-rendered form. Every row posts with the whole form (see form.ts);
// the buttons carry `op`. No client code: the order of the rows is the order of the fields.
import { Chip } from '@/components/data-state';
import type { LiveClaim } from '@/lib/claims/read';
import { BLOCK_TEXT, CTA_TEXT, SITE_STATUS } from '@/lib/site/labels';
import { blockRefs, type Block } from '@/site/blocks';

import { Area, Field, Pick } from '../calon-mitra/ui';
import { LegalChip } from '../klaim/ui';
import { cardsText, faqText, stepsText, tableRowsText } from './form';

const BTN = 'inline-flex min-h-12 cursor-pointer items-center justify-center rounded-hm border border-ink bg-surface px-4 font-semibold text-ink hover:bg-paper focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const PRIMARY = 'inline-flex min-h-12 cursor-pointer items-center justify-center rounded-hm bg-data px-5 font-semibold text-surface hover:bg-data-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';

export const VersionChip = ({ status }: { status: string }) => (
  <Chip kind={status === 'LIVE' || status === 'APPROVED' ? 'complete' : status === 'PENDING' ? 'attention' : status === 'REJECTED' ? 'hold' : 'empty'}>{SITE_STATUS[status] ?? status}</Chip>
);

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}...` : s);

/** A button of the editor form: it posts the whole form with this op. */
export const Op = ({ op, label, aria, primary = false }: { op: string; label: string; aria?: string; primary?: boolean }) => (
  <button type="submit" name="op" value={op} formNoValidate={!primary} aria-label={aria} className={primary ? PRIMARY : BTN}>
    {label}
  </button>
);

/** The figure keys a FIGURE block that is not resolved to a claim today: the blocker shown on the editor and before approval. */
export const unresolvedFigures = (blocks: readonly Block[], claims: readonly LiveClaim[]): string[] =>
  [...new Set(blocks.flatMap((b) => blockRefs([b]).figureKeys.filter((k) => !claims.some((c) => c.figureKey === k)).map((k) => k || '(kosong)')))];

/** `types` limits the block types of "Tambah blok" (the quote templates have no FAQ and no button). */
export function Editor({ blocks, claims, types }: { blocks: readonly Block[]; claims: readonly LiveClaim[]; types?: Record<string, string> }) {
  const claimOptions = (current: string): Record<string, string> => ({
    ...(current && !claims.some((c) => c.id === current) ? { [current]: 'Klaim ini tidak lagi disetujui atau berlaku' } : {}),
    ...Object.fromEntries(claims.map((c) => [c.id, clip(c.text)])),
  });
  const figures = claims.filter((c) => c.figureKey);
  const figureOptions = (current: string): Record<string, string> => ({
    ...(current && !figures.some((c) => c.figureKey === current) ? { [current]: `${current} (belum ada klaim)` } : {}),
    ...Object.fromEntries(figures.map((c) => [c.figureKey!, `${c.figureKey}: ${clip(c.text, 60)}`])),
  });
  return (
    <>
      <input type="hidden" name="n" value={blocks.length} />
      {blocks.length === 0 ? <p>Halaman ini belum punya blok. Tambahkan di bawah.</p> : null}
      {blocks.map((b, i) => {
        const k = (s: string) => `b${i}_${s}`;
        const claim = b.type === 'CLAIM' ? claims.find((c) => c.id === b.claimId) : undefined;
        const figure = b.type === 'FIGURE' ? figures.find((c) => c.figureKey === b.figureKey) : undefined;
        const shown = claim ?? figure;
        return (
          <fieldset key={`${i}:${b.type}`} className="flex flex-col gap-3 rounded-hm border border-rule p-3">
            <legend className="type-label px-1 text-ink">{`Blok ${i + 1}: ${BLOCK_TEXT[b.type]}`}</legend>
            <input type="hidden" name={k('type')} value={b.type} />
            {b.type === 'HEADING' ? (
              <>
                <Pick label="Tingkat" name={k('level')} options={{ '2': 'Judul bagian', '3': 'Anak judul' }} defaultValue={String(b.level)} />
                <Field label="Teks judul" name={k('text')} maxLength={1000} defaultValue={b.text} />
                <Field label="Kode jangkar (huruf kecil dan tanda hubung, boleh kosong; untuk tautan menu)" name={k('anchor')} maxLength={31} defaultValue={b.id ?? ''} />
              </>
            ) : null}
            {b.type === 'HERO' ? (
              <>
                <Field label="Judul besar halaman" name={k('title')} maxLength={1000} defaultValue={b.title} />
                <Area label="Kalimat pembuka (teks polos)" name={k('text')} maxLength={1000} defaultValue={b.text} />
                <Pick label="Klaim di bawah tombol (boleh kosong)" name={k('claim')} options={claimOptions(b.claimId ?? '')} defaultValue={b.claimId ?? ''} empty="Tanpa klaim" />
              </>
            ) : null}
            {b.type === 'CARDS' ? <Area label="Satu kartu per baris: Judul | teks | id klaim (id boleh kosong; kalimat berisi angka hanya dari klaim)" name={k('cards')} maxLength={4000} defaultValue={cardsText(b.items)} /> : null}
            {b.type === 'TABLE' ? (
              <>
                <Field label="Keterangan tabel (boleh kosong)" name={k('caption')} maxLength={1000} defaultValue={b.caption ?? ''} />
                <Field label="Kolom, dipisah | (kolom pertama = nama baris)" name={k('columns')} maxLength={1000} defaultValue={b.columns.join(' | ')} />
                <Area label="Satu baris per baris tabel: Nama | kunci angka | kunci angka ... (jumlah kunci = jumlah kolom dikurangi satu)" name={k('rows')} maxLength={4000} defaultValue={tableRowsText(b.rows)} />
              </>
            ) : null}
            {b.type === 'PARAGRAPH' ? <Area label="Teks paragraf (teks polos, tanpa tautan)" name={k('text')} maxLength={1000} defaultValue={b.text} /> : null}
            {b.type === 'LIST' ? <Area label="Satu butir per baris (paling banyak 20)" name={k('items')} maxLength={4000} defaultValue={b.items.join('\n')} /> : null}
            {b.type === 'STEPS' ? <Area label="Satu langkah per baris (paling banyak 20); tulis Judul | teks untuk kartu bernomor" name={k('items')} maxLength={4000} defaultValue={stepsText(b.items)} /> : null}
            {b.type === 'FAQ' ? <Area label="Pertanyaan di baris pertama, jawaban di baris berikutnya; pisahkan tiap butir dengan satu baris kosong" name={k('faq')} maxLength={8000} defaultValue={faqText(b.items)} /> : null}
            {b.type === 'CLAIM' ? <Pick label="Klaim yang disetujui" name={k('claim')} options={claimOptions(b.claimId)} defaultValue={b.claimId} empty="Pilih klaim" /> : null}
            {b.type === 'FIGURE' ? <Pick label="Angka resmi (kunci angka)" name={k('figure')} options={figureOptions(b.figureKey)} defaultValue={b.figureKey} empty="Pilih angka" /> : null}
            {b.type === 'CTA' ? <Pick label="Tombol" name={k('cta')} options={CTA_TEXT} defaultValue={b.kind} /> : null}
            {shown ? (
              <p className="flex flex-wrap items-center gap-2 type-caption text-text-2">
                <LegalChip state={shown.legal} />
                <span>{`Berlaku ${shown.validFrom}${shown.validTo ? ` sampai ${shown.validTo}` : ''}. Belum ditinjau hukum menghalangi Tayangkan, bukan draf.`}</span>
              </p>
            ) : null}
            {b.type === 'FIGURE' && !shown ? <p role="alert" className="text-attention-text">Kunci ini belum punya klaim yang disetujui dan berlaku hari ini. Versi tidak bisa diajukan sebelum klaimnya ada.</p> : null}
            {b.type === 'CLAIM' && !shown ? <p role="alert" className="text-attention-text">Pilih klaim yang disetujui dan berlaku hari ini.</p> : null}
            <div className="flex flex-wrap gap-2">
              <Op op={`up:${i}`} label="Naik" aria={`Naikkan blok ${i + 1}`} />
              <Op op={`down:${i}`} label="Turun" aria={`Turunkan blok ${i + 1}`} />
              <Op op={`del:${i}`} label="Hapus" aria={`Hapus blok ${i + 1}`} />
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-end gap-3">
        <Pick label="Tambah blok" name="tambah" options={types ?? BLOCK_TEXT} defaultValue="PARAGRAPH" />
        <Op op="add" label="Tambah" />
      </div>
    </>
  );
}
