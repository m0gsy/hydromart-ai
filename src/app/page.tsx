import type { Metadata } from 'next';
import { Suspense } from 'react';

import { requireSession } from '@/lib/auth/session';

import { RingkasanBody } from './ringkasan-body';
import { LoadingFrame } from './screens';

// Per request, always: built without the sign-in's addresses, this page would otherwise be
// prerendered as the redirect to "not set up" and stay that way whatever the server is given.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Ringkasan' };

/**
 * AI-7b: yesterday against each depot's own usual, the league, and what waits for a decision.
 * The session is checked before anything streams, so a signed-out request is a plain 307; the
 * data then loads inside a Suspense boundary that shows the Memuat frame meanwhile.
 */
export default async function Home() {
  const session = await requireSession('/');
  return (
    <Suspense fallback={<LoadingFrame />}>
      <RingkasanBody session={session} />
    </Suspense>
  );
}
