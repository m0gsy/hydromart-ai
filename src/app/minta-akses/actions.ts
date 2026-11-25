'use server';

import { after } from 'next/server';

import { cleanReason, MAX_REASON, recordAccessRequest } from '@/lib/access-request/request';
import { parseTarget } from '@/lib/access-request/target';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { n8nConfig } from '@/lib/events/config';
import { forwardDue } from '@/lib/events/forward';

export type RequestState = { kind: 'idle' | 'sent' | 'again' | 'limit' | 'error'; message: string | null };

const MESSAGES = {
  sent: 'Permintaan terkirim. Pemberi akses akan menerima notifikasi.',
  again: 'Sudah diminta hari ini. Pemberi akses sudah menerima permintaan Anda; coba lagi besok bila belum ada kabar.',
  limit: 'Sudah 3 permintaan dalam 1 jam terakhir. Coba lagi nanti.',
  unknown: 'Permintaan tidak dikenali. Buka lagi dari tombol Minta akses.',
  long: `Alasan paling banyak ${MAX_REASON} karakter.`,
  failed: 'Permintaan belum tercatat. Coba lagi sebentar.',
} as const;

/**
 * AI-7d: the "Minta akses" form. The target is read again from the form on the server, and the
 * person is the session's, never a field of the form. Recorded with its event in one transaction
 * (src/lib/access-request/request.ts); handing the event to n8n starts right after the answer, and
 * the sweep does it again whenever that did not work.
 */
export async function submitRequest(_previous: RequestState, form: FormData): Promise<RequestState> {
  const session = await requireSession('/minta-akses');
  const untuk = form.get('untuk');
  const target = parseTarget(typeof untuk === 'string' ? untuk : undefined);
  if (!target) return { kind: 'error', message: MESSAGES.unknown };
  const raw = form.get('alasan');
  if (typeof raw === 'string' && Array.from(raw).length > MAX_REASON) return { kind: 'error', message: MESSAGES.long };

  let outcome;
  try {
    outcome = await recordAccessRequest(prisma, session, target, cleanReason(raw));
  } catch (error) {
    console.error('minta akses: could not record a request', error);
    return { kind: 'error', message: MESSAGES.failed };
  }
  if (outcome.status === 'refused') return { kind: 'error', message: MESSAGES.unknown };
  if (outcome.status !== 'sent') return { kind: outcome.status, message: MESSAGES[outcome.status] };

  const { eventId } = outcome;
  after(async () => {
    const n8n = n8nConfig();
    if (!n8n) return;
    await forwardDue({ db: prisma, n8n }, { eventId }).catch((error: unknown) =>
      console.error('minta akses: hand-over after the answer failed', error),
    );
  });
  return { kind: 'sent', message: MESSAGES.sent };
}
