import type { Metadata } from 'next';
import { Suspense } from 'react';

import { requireSession } from '@/lib/auth/session';

import { LoadingFrame } from '../screens';
import { LigaBody } from './liga-body';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Liga depot' };

/** AI-7b: every readable depot, ranked by omzet against its own usual. */
export default async function LigaPage() {
  const session = await requireSession('/liga');
  return (
    <Suspense fallback={<LoadingFrame />}>
      <LigaBody session={session} />
    </Suspense>
  );
}
