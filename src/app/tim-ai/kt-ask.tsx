'use client';

// AK-9b: the four questions for the Kepala Tim as buttons of one form: each posts its key to the server action.
import { useActionState } from 'react';

import { Chip } from '@/components/data-state';

import { askKepalaTimAction, type KtAnswer } from './kepala-tim-action';

export function KtAsk({ chips }: { chips: { key: string; text: string }[] }) {
  const [answer, action, pending] = useActionState<KtAnswer, FormData>(askKepalaTimAction, null);
  return (
    <form action={action} className="flex w-full flex-col gap-3">
      <ul className="flex flex-wrap gap-2" aria-label="Pertanyaan yang bisa diajukan">
        {chips.map((c) => (
          <li key={c.key}>
            <button type="submit" name="tanya" value={c.key} disabled={pending} className="inline-flex min-h-11 items-center rounded-control border border-ink bg-surface px-4 text-ink hover:bg-paper disabled:text-text-2">
              {c.text}
            </button>
          </li>
        ))}
      </ul>
      <div role="status" aria-live="polite">
        {answer ? (
          <div className="flex flex-col items-start gap-2">
            <h4 className="type-label text-ink">{answer.question}</h4>
            <Chip kind="empty">{answer.chip}</Chip>
            <p>{answer.text}</p>
            {answer.source ? <p className="type-caption text-label">{answer.source}</p> : null}
          </div>
        ) : null}
      </div>
    </form>
  );
}
