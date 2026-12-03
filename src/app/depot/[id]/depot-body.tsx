import { Suspense } from 'react';

import { DataPanel } from '@/components/cards';
import { Loading } from '@/components/data-state';
import { Link } from '@/components/ui';
import type { Session } from '@/lib/auth/session';
import { dayLabel, isUuid } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';
import { requestHref } from '@/lib/read/status';
import { readCrm } from '@/lib/ringkasan/inbox';
import { readScope } from '@/lib/ringkasan/reads';

import { AskBlock } from '../../ringkasan/blocks';
import { DecideBlock, RankBlock, StockLabBlock, StoppedBlock } from '../../ringkasan/depot-blocks';
import { Q } from '../../ringkasan/questions';
import { DQ } from '../questions';
import { Wait } from '../../ringkasan/views';
import { Frame } from '../../screens';
import { DayStatusBlock, GalonCard, HeaderBlock, KasCard, OmzetCard, OnlineCard, ProfitCard, SentenceBlock, TrendBlock } from '../blocks';
import { DepotLayout } from '../compose';
import { DepotCards } from '../views';

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Suspense fallback={<Loading label={title} sources="Aplikasi Ops HYDROMART" />}>{children}</Suspense>
);

/**
 * AK-4a: one depot in the Akrab layout (PDF pages 9 and 10). A depot outside the caller's scope is a denied state,
 * as before; for one inside it, every block reads and fails for itself.
 */
export async function DepotBody({ session, id }: { session: Session; id: string }) {
  const { reader, webOrigin } = readerFor(session);
  const here = isUuid(id) ? `/depot/${id}` : '/liga';
  const run = new Run(reader, Date.now(), session.role, here);
  const crm = await readCrm(run, session);
  const uid = id.toLowerCase();
  const scope = isUuid(id) ? await readScope(run, yesterdayOf(run.now)) : null;
  const depot = scope?.depots.find((d) => d.depotId === uid) ?? null;
  const crumb = (
    <>
      <Link href="/">Ringkasan</Link> / {depot ? depot.name : 'Depot'}
    </>
  );
  return (
    <Frame title="Depot" run={run} crm={crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none'} back={{ href: '/', label: 'Ringkasan' }}>
      {!depot ? (
        <>
          <p className="mt-4">{crumb}</p>
          <section className="mt-4">
            {scope && scope.view.data === null ? (
              // The scope answer itself is missing: say why instead of guessing who may read what.
              <DataPanel title="Depot ini" status={scope.view.status} />
            ) : (
              <DataPanel
                title="Depot ini"
                status={{
                  state: 'denied',
                  role: session.role,
                  title: 'Depot ini di luar cakupan Anda',
                  reason: 'Anda tidak punya akses ke depot ini, atau depotnya tidak ada.',
                  requestHref: requestHref('scope'),
                }}
              />
            )}
          </section>
        </>
      ) : (
        <DepotLayout
          crumb={crumb}
          header={
            <Wait title="Depot ini" card={false}>
              <HeaderBlock run={run} id={uid} webOrigin={webOrigin} />
            </Wait>
          }
          status={
            <Wait title="Status hari depot" card={false}>
              <DayStatusBlock run={run} id={uid} />
            </Wait>
          }
          sentence={
            <Wait title="Omzet kemarin" card={false}>
              <SentenceBlock run={run} id={uid} />
            </Wait>
          }
          decide={
            <Wait title={Q.decideDepot} card={false}>
              <DecideBlock run={run} session={session} id={uid} webOrigin={webOrigin} />
            </Wait>
          }
          cards={
            <DepotCards day={dayLabel(yesterdayOf(run.now))}>
              <Card title={Q.omzet}>
                <OmzetCard run={run} id={uid} />
              </Card>
              <Card title={Q.galon}>
                <GalonCard run={run} id={uid} />
              </Card>
              <Card title={Q.kasDepot}>
                <KasCard run={run} session={session} id={uid} />
              </Card>
              <Card title={DQ.online}>
                <OnlineCard run={run} id={uid} />
              </Card>
              <Card title={DQ.profit}>
                <ProfitCard run={run} id={uid} />
              </Card>
            </DepotCards>
          }
          trend={
            <Wait title={DQ.trend}>
              <TrendBlock run={run} id={uid} />
            </Wait>
          }
          rank={
            <Wait title={Q.rankDepot}>
              <RankBlock run={run} id={uid} />
            </Wait>
          }
          stock={
            <Wait title={Q.stock}>
              <StockLabBlock run={run} id={uid} />
            </Wait>
          }
          stopped={
            <Wait title={Q.stopped}>
              <StoppedBlock run={run} id={uid} />
            </Wait>
          }
          ask={
            <Wait title={Q.askDepot}>
              <AskBlock session={session} depot={uid} />
            </Wait>
          }
        />
      )}
    </Frame>
  );
}
