import type { Metadata } from 'next';

import { Wait } from '@/app/ringkasan/views';
import { BriefingAttention, BriefingBar, BriefingCounters, BriefingDecide, BriefingHeadline, BriefingOther, BriefingResults, type Brief, Safe } from '@/app/tim-ai/blocks';
import { BriefingLayout } from '@/app/tim-ai/compose';
import { TQ } from '@/app/tim-ai/questions';
import { gate, openTeam, Result, TimFrame } from '@/app/tim-ai/ui';
import { readBriefing } from '@/lib/agents/briefing';
import { decidable } from '@/lib/approvals/inbox';
import { prisma } from '@/lib/db';
import { readerFor, Run } from '@/lib/read/load';
import { readCrm } from '@/lib/ringkasan/inbox';

import { one } from '../calon-mitra/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Briefing pagi' };

/**
 * AK-9b: the briefing of Kepala Tim in sections (Desain Akrab pages 20 and 21), read from the one stored at 06.30 WIB (n8n) and
 * narrowed to the reader: the decisions they may take and their own legal entities. Nothing is counted when it is opened, so every
 * figure says when it was counted. A stale or missing one says so, and whoever manages the team may compose it now.
 */
export default async function BriefingPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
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
  const [stored, crm, kinds] = await Promise.all([readBriefing(prisma, new Date(run.now)).catch(() => null), readCrm(run, session).catch(() => null), decidable(prisma, access).catch(() => [])]);
  const brief: Brief = {
    body: stored && stored.state !== 'none' ? stored.body : null,
    composedAt: stored && stored.state !== 'none' ? stored.composedAt : null,
    stale: stored?.state !== 'fresh',
    kinds,
    entities: crm && (crm.kind === 'full' || crm.kind === 'aggregate') ? crm.legalEntities : null,
    manage: access.manage,
  };
  const b = { run, session, brief };
  if (!brief.body) {
    return (
      <TimFrame now={run.now}>
        <Result e={one(q.e)} ok={one(q.ok)} />
        <h1 className="type-display mt-4">Briefing pagi</h1>
        <BriefingBar now={run.now} brief={brief} />
        {stored === null ? <p className="mt-4">Briefing belum bisa dibaca sekarang. Ini bukan nol. Muat ulang sebentar lagi.</p> : null}
      </TimFrame>
    );
  }
  return (
    <TimFrame now={run.now}>
      <Result e={one(q.e)} ok={one(q.ok)} />
      <BriefingLayout
        headline={
          <Wait title="Briefing" card={false}>
            <Safe title="Briefing" card={false} make={() => BriefingHeadline(b)} />
          </Wait>
        }
        bar={<BriefingBar now={run.now} brief={brief} />}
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
            <Safe title={TQ.other} make={() => BriefingOther(b, one(q.tanya))} />
          </Wait>
        }
      />
    </TimFrame>
  );
}
