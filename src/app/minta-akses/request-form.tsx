'use client';

import { useActionState } from 'react';
import { Button, Form } from 'react-aria-components';

import { FOCUS } from '@/components/ui';

import type { RequestState } from './actions';

/** One button: what is asked for travels in the hidden field, and no free text is taken. The answer is announced. */
export function RequestForm({
  action,
  untuk,
}: {
  action: (state: RequestState, form: FormData) => Promise<RequestState>;
  untuk: string;
}) {
  const [state, submit, pending] = useActionState(action, { kind: 'idle', message: null });
  const done = state.kind === 'sent' || state.kind === 'again';
  return (
    <Form action={submit} className="mt-6 flex max-w-xl flex-col gap-4">
      <input type="hidden" name="untuk" value={untuk} />
      <div>
        <Button
          type="submit"
          isPending={pending}
          isDisabled={done}
          className={`inline-flex min-h-11 cursor-pointer items-center rounded-hm bg-data px-5 font-semibold text-surface data-hovered:bg-data-strong data-disabled:cursor-default data-disabled:bg-range data-disabled:text-text-2 data-pending:opacity-70 ${FOCUS}`}
        >
          {pending ? 'Mengirim' : 'Kirim permintaan'}
        </Button>
      </div>
      <p role="status" className={state.kind === 'idle' ? 'sr-only' : 'type-body text-ink'}>
        {state.kind === 'error' ? '' : state.message}
      </p>
      <p role="alert" className={state.kind === 'error' ? 'type-body text-attention-text' : 'sr-only'}>
        {state.kind === 'error' ? state.message : ''}
      </p>
    </Form>
  );
}
