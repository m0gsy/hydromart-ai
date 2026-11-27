import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { isAssistantId } from '@/lib/assistants/registry';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { isUuid } from '@/lib/read/format';

import { one } from '../../calon-mitra/ui';
import { AssistantBody } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Asisten' };

/**
 * AI-21: one assistant. `?depot=<uuid>` (the Ops app's "Tanya AI" link) is kept through the sign-in;
 * an id the reader may not read is ignored without a word, so the page cannot say a depot exists.
 */
export default async function AssistantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  if (!isAssistantId(id)) notFound();
  const depot = one((await searchParams)?.depot);
  const path = depot && isUuid(depot) ? `/asisten/${id}?depot=${encodeURIComponent(depot)}` : `/asisten/${id}`;
  const session = await requireSession(path);
  return <AssistantBody session={session} id={id} depot={depot} db={prisma} path={path} />;
}
