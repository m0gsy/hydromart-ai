import type { Metadata } from 'next';

import { gate, openTeam, TimFrame } from '@/app/tim-ai/ui';
import { mayViewFlags } from '@/lib/agents/finance/view';
import { NOT_A_DECISION } from '@/lib/agents/rules';
import { briefingFor, briefingText } from '@/lib/agents/team';
import { prisma } from '@/lib/db';
import { longDate, wibDate } from '@/lib/read/format';
import { readerFor } from '@/lib/read/load';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Briefing pagi' };

/**
 * AI-29: the briefing of Kepala Tim, made when it is opened, from counted numbers and the omzet read
 * with the viewer's own token. Nothing is stored or scheduled: AI-9's morning summary already tells
 * Direksi at 07.00. A template, so no LLM key is needed.
 */
export default async function BriefingPage() {
  const { session, access } = await openTeam('/briefing');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame>
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const now = new Date();
  const day = wibDate(now);
  const numbers = await briefingFor(prisma, day, readerFor(session).reader, now);
  return (
    <TimFrame>
      <h1 className="type-display mt-4">Briefing pagi</h1>
      <p className="mt-2 text-text-2">Dari Kepala Tim, dihitung saat Anda membukanya, dengan akses Anda sendiri. Isinya {NOT_A_DECISION}.</p>
      <section className="mt-6 border-t border-ink pt-4">
        <h2 className="type-h2">{longDate(day)}</h2>
        <p className="mt-2 max-w-prose">{briefingText(numbers, mayViewFlags(access.role))}</p>
      </section>
    </TimFrame>
  );
}
