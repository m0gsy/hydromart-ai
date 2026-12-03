import type { Metadata } from 'next';

import { prisma } from '@/lib/db';
import { LABEL, SOURCE, STAGE } from '@/lib/crm/labels';
import { picCandidates } from '@/lib/crm/pics';
import { summary, type ListFilter } from '@/lib/crm/queries';

import { Wait } from '../ringkasan/views';
import { BoardBlock, CountersBlock, FiltersBlock, HeadBlock, LostBlock, OnTimeBlock, PeluangBlock, peluangAllowed, SourcesBlock } from './blocks';
import { CalonMitraLayout } from './compose';
import { CM } from './questions';
import { SummaryView } from './summary-view';
import { blocked, CrmFrame, one, openCrm, Result, SubNav } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calon mitra' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const has = (table: object, v: string | undefined) => (v !== undefined && Object.hasOwn(table, v) ? v : undefined);

/**
 * AK-4c: the pipeline as a board of stages (Desain Akrab pages 14 and 15), with filters and a search by name, city or
 * phone. A person with aggregate access only sees the summary here (no name, no phone). Every block reads for itself.
 */
export default async function CalonMitraPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra');
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const ids = access.legalEntities.map((e) => e.id);
  if (access.kind === 'aggregate') {
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="ringkasan" />
        <SummaryView s={await summary(prisma, ids, new Date())} me={session.sub} people={await picCandidates(session.token)} />
      </CrmFrame>
    );
  }

  const filter: ListFilter = {
    stage: has(STAGE, one(q.stage)) as ListFilter['stage'],
    source: has(SOURCE, one(q.source)) as ListFilter['source'],
    label: has(LABEL, one(q.label)) as ListFilter['label'],
    pic: UUID.test(one(q.pic) ?? '') ? one(q.pic) : undefined,
    q: one(q.q)?.slice(0, 80),
    antrean: one(q.antrean) === '1' || undefined,
  };
  const now = new Date();
  const people = await picCandidates(session.token);
  const p = { ids, now };
  const showPeluang = await peluangAllowed(session.token);
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="daftar" />
      <Result e={one(q.e)} ok={one(q.ok)} />
      <CalonMitraLayout
        head={
          <Wait title={CM.page} card={false}>
            <HeadBlock {...p} canAdd />
          </Wait>
        }
        counters={
          <Wait title="Penghitung lead" card={false}>
            <CountersBlock {...p} />
          </Wait>
        }
        filters={
          <Wait title="Saringan">
            <FiltersBlock ids={ids} filter={filter} people={people} me={session.sub} />
          </Wait>
        }
        sources={
          <Wait title={CM.sources}>
            <SourcesBlock {...p} />
          </Wait>
        }
        onTime={
          <Wait title={CM.onTime}>
            <OnTimeBlock {...p} />
          </Wait>
        }
        peluang={
          showPeluang ? (
            <Wait title={CM.peluang}>
              <PeluangBlock {...p} session={session} />
            </Wait>
          ) : null
        }
        board={
          <Wait title={CM.board}>
            <BoardBlock {...p} filter={filter} people={people} me={session.sub} />
          </Wait>
        }
        lost={
          <Wait title={CM.lost}>
            <LostBlock {...p} />
          </Wait>
        }
      />
    </CrmFrame>
  );
}
