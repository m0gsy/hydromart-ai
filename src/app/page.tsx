import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ArahScope } from '@/components/arah';
import { arahOf } from '@/lib/arah';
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
 * data then loads inside a Suspense boundary that shows the Memuat frame meanwhile. ?arah=b previews direction B (AI-15 S4).
 */
export default async function Home({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession('/');
  const arah = arahOf(((await searchParams) ?? {}).arah);
  return (
    <ArahScope arah={arah}>
      <Suspense fallback={<LoadingFrame />}>
        <RingkasanBody session={session} />
      </Suspense>
    </ArahScope>
  );
}
