'use client';

// AK-4a: the question box of "Apa jawaban AI untuk pertanyaan Anda?". It posts to the Asisten's own action
// (app/asisten/actions.ts) as the signed-in person; only the question just asked is shown, never stored.
import { useActionState } from 'react';

import { askAction } from '@/app/asisten/actions';
import { AiAnswer } from '@/components/ai';
import { Chip } from '@/components/data-state';

type Shown = { question: string; reply: Awaited<ReturnType<typeof askAction>> };

const FIELD =
  'min-h-12 w-full rounded-control border border-ink bg-paper px-3 text-ink placeholder:text-label focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const BUTTON =
  'inline-flex min-h-13 cursor-pointer items-center justify-center rounded-control bg-data px-5 font-semibold text-paper hover:bg-data-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';

export function AskBox({ depot = '' }: { depot?: string }) {
  const [shown, action, pending] = useActionState(async (_before: Shown | null, form: FormData): Promise<Shown> => ({ question: String(form.get('text') ?? ''), reply: await askAction(null, form) }), null);
  const reply = shown?.reply;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <form action={action} className="flex max-w-2xl flex-col gap-3">
        <input type="hidden" name="assistant" value="supervisor" />
        <input type="hidden" name="depot" value={depot} />
        <label className="flex flex-col gap-1">
          <span className="type-label text-ink">Tulis pertanyaan Anda</span>
          <input name="text" type="text" maxLength={500} required className={FIELD} />
        </label>
        <div>
          <button type="submit" disabled={pending} className={BUTTON}>
            Tanya AI
          </button>
        </div>
      </form>
      <div aria-live="polite">
        {reply ? (
          <AiAnswer question={shown?.question} sources={reply.kind === 'answer' && reply.sources ? [reply.sources.replace(/^Sumber:\s*/, '')] : []} footer={reply.kind === 'answer' && !reply.byAi ? 'Dijawab tanpa AI' : undefined}>
            {reply.kind === 'nodata' || reply.kind === 'unknown' ? <Chip kind="partial">Data belum cukup</Chip> : null}
            <p className="max-w-prose">{reply.text}</p>
            {reply.notice ? <p className="type-caption mt-1 text-text-2">{reply.notice}</p> : null}
          </AiAnswer>
        ) : null}
      </div>
    </div>
  );
}
