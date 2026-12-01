'use client';

// AK-4c: "Pindah ke...". A choice of the stages checkStageMove allows; when the move needs a note, a lost reason or the
// agreement date, a dialog asks for it before the form posts to the changeStage action. Locked stages are disabled and
// their reason is written under the control. The server decides again (the action runs checkStageMove itself).
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import type { ProspectStage } from '@/generated/prisma/client';
import type { MoveOption, Need } from '@/lib/crm/board';

const FIELD = 'min-h-12 w-full rounded-hm border border-ink bg-surface px-3 text-ink';
const ASK: Record<Need, string> = { note: 'Catatan (wajib untuk mundur ke tahap sebelumnya)', lostReason: 'Alasan kalah (wajib)', agreementSignedOn: 'Tanggal perjanjian ditandatangani (wajib)' };

export function MoveStage({ id, name, options, labels, action, next }: { id: string; next?: string; name: string; options: MoveOption[]; labels: Record<ProspectStage, string>; action: ((form: FormData) => Promise<void>) | string }) {
  const form = useRef<HTMLFormElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const [needs, setNeeds] = useState<Need[]>([]);
  if (options.length === 0) return null;
  const locked = options.filter((o) => o.locked);
  const choose = (to: string) => {
    const option = options.find((o) => o.to === to);
    if (!option || option.locked) return;
    if (option.needs.length === 0) {
      // A field a cancelled dialog asked for must be gone before the form is submitted.
      flushSync(() => setNeeds([]));
      form.current?.requestSubmit();
    } else {
      setNeeds(option.needs);
      dialog.current?.showModal();
    }
  };
  const cancel = () => {
    setNeeds([]);
    dialog.current?.close();
    if (select.current) select.current.value = '';
  };
  return (
    <form ref={form} action={action} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <label className="flex flex-col gap-1">
        <span className="type-label text-ink">Pindah ke...</span>
        <select ref={select} name="to" defaultValue="" onChange={(e) => choose(e.target.value)} aria-label={`Pindah ${name} ke tahap lain`} className={FIELD}>
          <option value="">Pilih tahap</option>
          {options.map((o) => (
            <option key={o.to} value={o.to} disabled={o.locked !== null}>
              {labels[o.to]}
              {o.locked ? ' (terkunci)' : ''}
            </option>
          ))}
        </select>
      </label>
      {locked.map((o) => (
        <p key={o.to} className="type-caption text-attention-text">
          {labels[o.to]}: {o.locked}
        </p>
      ))}
      <dialog ref={dialog} onClose={cancel} aria-label={`Pindahkan ${name}`} className="m-auto w-[min(28rem,90vw)] rounded-hm border border-ink bg-paper p-5 text-ink">
        <div className="flex flex-col gap-3">
          <h3 className="type-h3">Pindahkan {name}</h3>
          {needs.map((n) => (
            <label key={n} className="flex flex-col gap-1">
              <span className="type-label">{ASK[n]}</span>
              {n === 'agreementSignedOn' ? <input type="date" name={n} required className={FIELD} /> : <textarea name={n} required rows={3} maxLength={2000} className={`${FIELD} py-3`} />}
            </label>
          ))}
          <div className="flex gap-3">
            <button type="submit" className="inline-flex min-h-12 items-center rounded-control bg-data px-5 font-semibold text-paper">
              Pindahkan
            </button>
            <button type="button" onClick={cancel} className="inline-flex min-h-12 items-center rounded-control border border-ink bg-paper px-5 font-semibold text-ink">
              Batal
            </button>
          </div>
        </div>
      </dialog>
    </form>
  );
}
