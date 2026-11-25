'use client';

import { useActionState } from 'react';
import { Button, FieldError, Form, Label, Text, TextArea, TextField } from 'react-aria-components';

import { FOCUS } from '@/components/ui';

import type { RequestState } from './actions';

const FIELD =
  'rounded-hm border border-ink bg-surface px-3 text-ink outline-none placeholder:text-label data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:outline-data data-invalid:border-attention-fill';

/** The optional reason, and the button. The answer is announced in a status region, not only shown. */
export function RequestForm({
  action,
  untuk,
  maxReason,
}: {
  action: (state: RequestState, form: FormData) => Promise<RequestState>;
  untuk: string;
  maxReason: number;
}) {
  const [state, submit, pending] = useActionState(action, { kind: 'idle', message: null });
  const done = state.kind === 'sent' || state.kind === 'again';
  return (
    <Form
      action={submit}
      validationErrors={state.kind === 'error' && state.message ? { alasan: state.message } : undefined}
      className="mt-6 flex max-w-xl flex-col gap-4"
    >
      <input type="hidden" name="untuk" value={untuk} />
      <TextField name="alasan" className="flex flex-col gap-2">
        <Label className="type-label text-ink">Alasan (boleh dikosongkan)</Label>
        <TextArea rows={4} maxLength={maxReason} className={`min-h-24 py-3 ${FIELD}`} />
        <Text slot="description" className="type-caption text-label">
          Paling banyak {maxReason} karakter. Alasan ini tersimpan di web AI saja dan tidak ikut dikirim ke pemberi akses.
        </Text>
        <FieldError className="type-caption text-attention-text" />
      </TextField>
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
      <p role="status" className={done || state.kind === 'limit' ? 'type-body text-ink' : 'sr-only'}>
        {state.kind === 'error' ? '' : state.message}
      </p>
    </Form>
  );
}
