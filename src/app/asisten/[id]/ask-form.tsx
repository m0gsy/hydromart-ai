'use client';

import { useActionState } from 'react';

import { askAction } from '../actions';

const FIELD =
  'min-h-11 w-full rounded-hm border border-ink bg-surface px-3 text-ink placeholder:text-label focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const BUTTON =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-hm px-5 font-semibold focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';

/** The question box: suggested questions as buttons, a free question of at most 500 characters, the answer below. */
export function AskForm({ assistantId, depot, chips }: { assistantId: string; depot: string; chips: { key: string; question: string }[] }) {
  const [reply, action, pending] = useActionState(askAction, null);
  return (
    <form action={action} className="mt-3 flex max-w-2xl flex-col gap-3">
      <input type="hidden" name="assistant" value={assistantId} />
      <input type="hidden" name="depot" value={depot} />
      <ul className="flex flex-col gap-2">
        {chips.map((c) => (
          <li key={c.key}>
            <button type="submit" name="chip" value={c.key} disabled={pending} className={`${BUTTON} border border-ink bg-surface text-left text-ink hover:bg-paper`}>
              {c.question}
            </button>
          </li>
        ))}
      </ul>
      <label className="flex flex-col gap-1">
        <span className="type-label text-ink">Atau tulis pertanyaan Anda</span>
        <input name="text" type="text" maxLength={500} className={FIELD} />
      </label>
      <div>
        <button type="submit" disabled={pending} className={`${BUTTON} bg-data text-surface hover:bg-data-strong`}>
          Tanya
        </button>
      </div>
      <div aria-live="polite">
        {reply ? (
          <div className="mt-2 rounded-hm border border-rule p-3">
            <p className="max-w-prose">{reply.text}</p>
            {reply.sources ? <p className="type-caption mt-2 text-label">{reply.sources}</p> : null}
            {reply.kind === 'answer' && !reply.byAi ? <p className="type-caption text-label">Dijawab tanpa AI</p> : null}
            {reply.notice ? <p className="type-caption mt-1 text-text-2">{reply.notice}</p> : null}
          </div>
        ) : null}
      </div>
    </form>
  );
}
