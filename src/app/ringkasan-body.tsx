import { Suspense } from 'react';

import { Loading } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { dayLabel, monthLabel, wibDate } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';
import { readCrm } from '@/lib/ringkasan/inbox';

import { AskBlock, BarBlock, ChartBlock, CountersBlock, DecideBlock, FollowUpBlock, GalonCard, HeatBlock, KasCard, OmzetCard, PelangganCard, PesananCard, RankBlock, SentenceBlock, StockLabBlock, TodayBlock, TrendBlock } from './ringkasan/blocks';
import { RingkasanLayout } from './ringkasan/compose';
import { Q } from './ringkasan/questions';
import { Wait } from './ringkasan/views';
import { Frame } from './screens';

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Suspense fallback={<Loading label={title} sources="Aplikasi Ops HYDROMART" />}>{children}</Suspense>
);

/**
 * AK-4a: Ringkasan in the Akrab layout (PDF pages 7 and 8). The frame and the title show at once; every block under
 * them reads for itself inside its own Suspense and is its own state when its read fails.
 */
export async function RingkasanBody({ session }: { session: Session }) {
  const { reader, webOrigin } = readerFor(session);
  const run = new Run(reader, Date.now(), session.role, '/');
  const crm = await readCrm(run, session);
  return (
    <Frame title="Ringkasan" run={run} showRole crm={crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none'}>
      <RingkasanLayout
        sentence={
          <Wait title="Omzet kemarin" card={false}>
            <SentenceBlock run={run} />
          </Wait>
        }
        bar={
          <Wait title="Data per" card={false}>
            <BarBlock run={run} />
          </Wait>
        }
        counters={
          <Wait title="Perlu keputusan dan peringatan" card={false}>
            <CountersBlock run={run} session={session} />
          </Wait>
        }
        decide={
          <Wait title={Q.decide}>
            <DecideBlock run={run} session={session} webOrigin={webOrigin} />
          </Wait>
        }
        followUp={
          <Wait title={Q.followUp}>
            <FollowUpBlock run={run} session={session} webOrigin={webOrigin} />
          </Wait>
        }
        today={
          <Wait title="Penjualan hari ini">
            <TodayBlock run={run} />
          </Wait>
        }
        day={dayLabel(yesterdayOf(run.now))}
        cards={
          <>
            <Card title={Q.omzet}>
              <OmzetCard run={run} />
            </Card>
            <Card title={Q.pesanan}>
              <PesananCard run={run} />
            </Card>
            <Card title={Q.galon}>
              <GalonCard run={run} />
            </Card>
            <Card title={Q.pelanggan}>
              <PelangganCard run={run} />
            </Card>
            <Card title={Q.kas}>
              <KasCard run={run} session={session} />
            </Card>
          </>
        }
        chart={
          <Wait title={Q.chart(monthLabel(wibDate(run.now)))}>
            <ChartBlock run={run} session={session} />
          </Wait>
        }
        rank={
          <Wait title={Q.rank}>
            <RankBlock run={run} />
          </Wait>
        }
        trend={
          <Wait title={Q.trend}>
            <TrendBlock run={run} />
          </Wait>
        }
        heat={
          <Wait title={Q.heat}>
            <HeatBlock run={run} />
          </Wait>
        }
        stock={
          <Wait title={Q.stock}>
            <StockLabBlock run={run} session={session} />
          </Wait>
        }
        ask={
          <Wait title={Q.ask}>
            <AskBlock session={session} />
          </Wait>
        }
      />
    </Frame>
  );
}
