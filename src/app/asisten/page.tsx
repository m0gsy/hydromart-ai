import type { Metadata } from 'next';

import { requireSession } from '@/lib/auth/session';

import { IndexBody } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Asisten' };

/** AI-21: the role assistants a person may open. */
export default async function AsistenPage() {
  return <IndexBody session={await requireSession('/asisten')} />;
}
