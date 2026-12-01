import { Suspense } from 'react';

import { DataPanel } from '@/components/cards';
import { Loading } from '@/components/data-state';
import { Link } from '@/components/ui';
import type { Session } from '@/lib/auth/session';
import { isUuid } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';
import { requestHref } from '@/lib/read/status';
import { readCrm } from '@/lib/ringkasan/inbox';
import { readScope } from '@/lib/ringkasan/reads';

import { AskBlock } from '../../ringkasan/blocks';
import { DecideBlock, GalonCard, HeaderBlock, KasCard, OmzetCard, RankBlock, SentenceBlock } from '../../ringkasan/depot-blocks';
import { SECTION, Wait } from '../../ringkasan/views';
import { Frame } from '../../screens';

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Suspense fallback={<Loading label={title} sources="Aplikasi Ops HYDROMART" />}>{children}</Suspense>
);

/**
 * AK-4a: one depot in the Akrab layout (PDF pages 9 and 10). A depot outside the caller's scope is a denied state,
 * as before; for one inside it, every block reads and fails for itself.
 */
export async function DepotBody({ session, id }: { session: Session; id: string }) {
  const { reader } = readerFor(session);
  const here = isUuid(id) ? `/depot/${id}` : '/liga';
  const run = new Run(reader, Date.now(), session.role, here);
  const crm = await readCrm(run, session);
  const uid = id.toLowerCase();
  const scope = isUuid(id) ? await readScope(run, yesterdayOf(run.now)) : null;
  const depot = scope?.depots.find((d) => d.depotId === uid) ?? null;
  return (
    <Frame title="Depot" run={run} crm={crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none'} back={{ href: '/', label: 'Ringkasan' }}>
      <p className="mt-4">
        <Link href="/">Ringkasan</Link> / {depot ? depot.name : 'Depot'}
      </p>
      {!depot ? (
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
      ) : (
        <>
          <Wait title="Depot ini">
            <HeaderBlock run={run} id={uid} />
          </Wait>
          <Wait title="Omzet kemarin">
            <SentenceBlock run={run} id={uid} />
          </Wait>
          <div className="mt-6">
            <Wait title="Apa yang perlu Anda putuskan untuk depot ini?">
              <DecideBlock run={run} session={session} id={uid} />
            </Wait>
          </div>
          <section className={`mt-8 ${SECTION}`}>
            <h2 className="type-h2">Apakah depot ini mencapai target kemarin?</h2>
            <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-3">
              <Card title="Apakah omzet kemarin mencapai target?">
                <OmzetCard run={run} id={uid} />
              </Card>
              <Card title="Berapa galon terisi kemarin?">
                <GalonCard run={run} id={uid} />
              </Card>
              <Card title="Apakah kas kemarin disetor penuh?">
                <KasCard run={run} session={session} id={uid} />
              </Card>
            </div>
          </section>
          <section className={`mt-8 ${SECTION}`}>
            <h2 className="type-h2">Di mana posisi depot ini di jaringan?</h2>
            <div className="mt-4">
              <Wait title="Di mana posisi depot ini di jaringan?">
                <RankBlock run={run} id={uid} />
              </Wait>
            </div>
          </section>
          <div className="mt-8">
            <Wait title="Apa jawaban AI tentang depot ini?">
              <AskBlock session={session} depot={uid} title="Apa jawaban AI tentang depot ini?" />
            </Wait>
          </div>
        </>
      )}
    </Frame>
  );
}
