'use client';

// AK-4d: the agent's switch (the AK-3 Switch). Toggling does not change anything by itself: it opens a small dialog that
// asks the reason (required) and posts the existing start or stop action. The server decides again (rules.ts, control.ts).
// A reader who may not switch the agent on sees it disabled; "Dikunci <peran>" is written only when a lock row says so.
import { useRef } from 'react';
import { useFormStatus } from 'react-dom';

import { Switch } from '@/components/ui';

const FIELD = 'min-h-12 w-full rounded-hm border border-ink bg-surface px-3 py-3 text-ink';

/** Disabled while the post is on its way, so a double click cannot post twice. */
function Submit({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-disabled={pending} className="inline-flex min-h-12 items-center rounded-control bg-data px-5 font-semibold text-paper disabled:cursor-default disabled:bg-range disabled:text-text-2">
      {pending ? 'Menyimpan...' : children}
    </button>
  );
}

export function AgentSwitch({
  id,
  name,
  on,
  word,
  canChange,
  locked,
  startAction,
  stopAction,
}: {
  id: string;
  name: string;
  /** The agent is switched on (it is not stopped by a person). */
  on: boolean;
  /** What the switch says: it never contradicts the status chip ("Aktif", "Menyala", "Dijeda", "Mati"). Default: Aktif or Dijeda. */
  word?: string;
  canChange: boolean;
  /** The role that locked it, only when a lock exists: written as "Dikunci <peran>". Never an invented name. */
  locked?: string;
  startAction: (form: FormData) => Promise<void>;
  stopAction: (form: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="flex flex-col gap-1">
      <Switch isSelected={on} isDisabled={!canChange && !locked} locked={canChange ? undefined : locked} onChange={() => dialog.current?.showModal()}>
        <span className="sr-only">Agen {name}: </span>
        {word ?? (on ? 'Aktif' : 'Dijeda')}
      </Switch>
      <dialog ref={dialog} aria-label={`${on ? 'Hentikan' : 'Nyalakan'} agen ${name}`} className="m-auto w-[min(28rem,90vw)] rounded-hm border border-ink bg-paper p-5 text-ink">
        <form action={on ? stopAction : startAction} className="flex flex-col gap-3">
          <input type="hidden" name="agent" value={id} />
          <h3 className="type-h3">
            {on ? 'Hentikan' : 'Nyalakan'} agen {name}?
          </h3>
          <label className="flex flex-col gap-1">
            <span className="type-label">{on ? 'Alasan menghentikan (wajib)' : 'Alasan menyalakan (wajib)'}</span>
            <textarea name="alasan" required rows={3} maxLength={500} className={FIELD} />
          </label>
          <div className="flex gap-3">
            <Submit>{on ? 'Hentikan agen' : 'Nyalakan agen'}</Submit>
            <button type="button" onClick={() => dialog.current?.close()} className="inline-flex min-h-12 items-center rounded-control border border-ink bg-paper px-5 font-semibold text-ink">
              Batal
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
