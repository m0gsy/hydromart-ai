'use client';

import { useActionState } from 'react';
import { Button, FieldError, Form, Input, Label, TextField } from 'react-aria-components';

import type { CodeState } from './actions';

/** The field for the authenticator code; a refusal from the server shows under it. */
export function CodeForm({ action }: { action: (state: CodeState, form: FormData) => Promise<CodeState> }) {
  const [state, submit, pending] = useActionState(action, { error: null });
  return (
    <Form
      action={submit}
      validationErrors={state.error ? { kode: state.error } : undefined}
      className="mt-6 flex max-w-sm flex-col gap-4"
    >
      <TextField name="kode" isRequired autoFocus autoComplete="one-time-code" maxLength={11} className="flex flex-col gap-2">
        <Label className="type-label text-label">Kode autentikator atau kode pemulihan</Label>
        <Input className="type-body min-h-11 rounded-hm border border-ink bg-paper px-3 text-ink outline-none data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:outline-data data-invalid:border-attention-fill" />
        <FieldError className="type-caption text-attention-text" />
      </TextField>
      <div>
        <Button
          type="submit"
          isPending={pending}
          className="inline-flex min-h-11 items-center rounded-hm bg-ink px-5 text-paper outline-none data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-data data-pending:opacity-70"
        >
          {pending ? 'Memeriksa kode' : 'Masuk'}
        </Button>
      </div>
    </Form>
  );
}
