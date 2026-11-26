import type { Metadata } from 'next';

import { EmptyNote } from '@/components/data-state';
import { gate, openTeam, TimFrame } from '@/app/tim-ai/ui';
import { NOT_A_DECISION } from '@/lib/agents/rules';
import { prisma } from '@/lib/db';
import { longDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Briefing pagi' };

/** AI-29: the morning briefing of Kepala Tim, a template from counted numbers (no LLM key needed). */
export default async function BriefingPage() {
  const { access } = await openTeam('/briefing');
  const stop = gate(access);
  if (stop) {
    return (
      <TimFrame>
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const briefings = await prisma.briefing.findMany({ orderBy: { day: 'desc' }, take: 14 });
  return (
    <TimFrame>
      <h1 className="type-display mt-4">Briefing pagi</h1>
      <p className="mt-2 text-text-2">Dari Kepala Tim, tiap pagi pukul 07.00 WIB. Isinya {NOT_A_DECISION}.</p>
      {briefings.length === 0 ? (
        <div className="mt-4">
          <EmptyNote title="Belum ada briefing" />
        </div>
      ) : (
        briefings.map((b) => (
          <section key={b.day} className="mt-6 border-t border-ink pt-4">
            <h2 className="type-h2">{longDate(b.day)}</h2>
            <p className="mt-2 max-w-prose">{b.body}</p>
          </section>
        ))
      )}
    </TimFrame>
  );
}
