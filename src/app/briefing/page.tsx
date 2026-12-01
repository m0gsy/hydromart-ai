import type { Metadata } from 'next';

import { Wait } from '@/app/ringkasan/views';
import { BriefingAttention, BriefingBar, BriefingCounters, BriefingDecide, BriefingHeadline, BriefingOther, BriefingResults, Safe } from '@/app/tim-ai/blocks';
import { BriefingLayout } from '@/app/tim-ai/compose';
import { TQ } from '@/app/tim-ai/questions';
import { gate, openTeam, TimFrame } from '@/app/tim-ai/ui';
import { readerFor, Run } from '@/lib/read/load';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Briefing pagi' };

/**
 * AK-4d: the briefing of Kepala Tim in sections (Desain Akrab pages 20 and 21), made when it is opened, from counted
 * numbers and the person's own access. Nothing is stored or scheduled: the stored 06.30 briefing, the agent's own
 * suggestions and the approval rates come with AI-AK9. Every block reads for itself in its own Suspense.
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
  const run = new Run(readerFor(session).reader, Date.now(), session.role, '/briefing');
  const b = { run, session };
  return (
    <TimFrame now={run.now}>
      <BriefingLayout
        headline={
          <Wait title="Briefing" card={false}>
            <Safe title="Briefing" card={false} make={() => BriefingHeadline(b)} />
          </Wait>
        }
        bar={<BriefingBar now={run.now} />}
        counters={
          <Wait title="Penghitung" card={false}>
            <Safe title="Penghitung" card={false} make={() => BriefingCounters(b)} />
          </Wait>
        }
        decide={
          <Wait title={TQ.decide}>
            <Safe title={TQ.decide} make={() => BriefingDecide(b)} />
          </Wait>
        }
        attention={
          <Wait title={TQ.attention}>
            <Safe title={TQ.attention} make={() => BriefingAttention(b)} />
          </Wait>
        }
        results={
          <Wait title={TQ.results}>
            <Safe title={TQ.results} make={() => BriefingResults(b)} />
          </Wait>
        }
        other={
          <Wait title={TQ.other}>
            <Safe title={TQ.other} make={() => BriefingOther()} />
          </Wait>
        }
      />
    </TimFrame>
  );
}
