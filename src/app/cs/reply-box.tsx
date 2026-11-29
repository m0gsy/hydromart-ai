'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';

const FIELD =
  'min-h-11 w-full rounded-hm border border-ink bg-surface px-3 py-3 text-ink placeholder:text-label focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const BUTTON =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-hm px-5 font-semibold focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';

function Send() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={`${BUTTON} bg-data text-surface hover:bg-data-strong disabled:opacity-60`}>
      Kirim
    </button>
  );
}

/**
 * The reply box: canned replies fill the text (never send), Kirim is disabled while the form posts, and the
 * `requestId` is made by the page, so a double click that still got through is sent once by the server.
 */
export function ReplyBox({ action, id, requestId, canned, max, initial = '' }: { action: (form: FormData) => Promise<void>; id: string; requestId: string; canned: readonly string[]; max: number; initial?: string }) {
  const [value, setValue] = useState(initial.slice(0, max));
  return (
    <form action={action} className="mt-3 flex max-w-2xl flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="requestId" value={requestId} />
      <ul className="flex flex-wrap gap-2" aria-label="Balasan siap pakai">
        {canned.map((c) => (
          <li key={c}>
            <button type="button" onClick={() => setValue(c)} className={`${BUTTON} border border-ink bg-surface text-left font-normal text-ink hover:bg-paper`}>
              {c.length > 40 ? `${c.slice(0, 39)}…` : c}
            </button>
          </li>
        ))}
      </ul>
      <label className="flex flex-col gap-1">
        <span className="type-label text-ink">Balasan</span>
        <textarea name="teks" required maxLength={max} rows={4} value={value} onChange={(e) => setValue(e.target.value)} className={FIELD} />
        <span className="type-caption text-label">
          {value.length}/{max}
        </span>
      </label>
      <div>
        <Send />
      </div>
    </form>
  );
}
