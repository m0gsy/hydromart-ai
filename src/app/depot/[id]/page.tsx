import type { Metadata } from 'next';
import { Suspense } from 'react';

import { requireSession } from '@/lib/auth/session';
import { isUuid } from '@/lib/read/format';

import { LoadingFrame } from '../../screens';
import { DepotBody } from './depot-body';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Depot' };

/** AI-7b: one depot from the split answers. A depot outside the caller's scope is a denied state. */
export default async function DepotPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession(isUuid(id) ? `/depot/${id}` : '/liga');
  return (
    <Suspense fallback={<LoadingFrame />}>
      <DepotBody session={session} id={id} />
    </Suspense>
  );
}
