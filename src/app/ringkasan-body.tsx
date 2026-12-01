import { Suspense } from 'react';

import { Loading } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { dayLabel } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';
import { readCrm } from '@/lib/ringkasan/inbox';

import { AskBlock, BarBlock, CountersBlock, DecideBlock, FollowUpBlock, GalonCard, KasCard, OmzetCard, PelangganCard, PesananCard, RankBlock, SentenceBlock, TodayBlock } from './ringkasan/blocks';
import { SECTION, Wait } from './ringkasan/views';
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
  const day = yesterdayOf(run.now);
  return (
    <Frame title="Ringkasan" run={run} showRole crm={crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none'}>
      <h1 className="type-display mt-4">Ringkasan jaringan depot</h1>
      <Wait title="Omzet kemarin">
        <SentenceBlock run={run} />
      </Wait>
      <Wait title="Data per">
        <BarBlock run={run} />
      </Wait>
      <Wait title="Perlu keputusan dan peringatan">
        <CountersBlock run={run} session={session} />
      </Wait>

      <div className="mt-6 grid gap-8 @min-[64rem]:grid-cols-2">
        <Wait title="Apa yang perlu Anda putuskan?">
          <DecideBlock run={run} session={session} webOrigin={webOrigin} />
        </Wait>
        <Wait title="Apa yang perlu ditindaklanjuti?">
          <FollowUpBlock run={run} session={session} />
        </Wait>
      </div>

      <div className="mt-8">
        <Wait title="Bagaimana penjualan hari ini?">
          <TodayBlock run={run} />
        </Wait>
      </div>

      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Apakah depot mencapai target kemarin?</h2>
        <p className="type-caption mt-1 text-text-2">{dayLabel(day)}. Target harian = target bulanan dibagi jumlah hari bulan itu.</p>
        <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-5">
          <Card title="Apakah omzet kemarin mencapai target?">
            <OmzetCard run={run} />
          </Card>
          <Card title="Berapa pesanan kemarin?">
            <PesananCard run={run} />
          </Card>
          <Card title="Berapa galon terisi kemarin?">
            <GalonCard run={run} />
          </Card>
          <Card title="Berapa pelanggan baru bulan lalu?">
            <PelangganCard run={run} />
          </Card>
          <Card title="Apakah kas tunai kemarin sudah disetor penuh?">
            <KasCard run={run} session={session} />
          </Card>
        </div>
      </section>

      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Depot mana yang di atas dan di bawah target?</h2>
        <div className="mt-4">
          <Wait title="Depot mana yang di atas dan di bawah target?">
            <RankBlock run={run} />
          </Wait>
        </div>
      </section>

      <div className="mt-8">
        <Wait title="Apa jawaban AI untuk pertanyaan Anda?">
          <AskBlock session={session} title="Apa jawaban AI untuk pertanyaan Anda?" />
        </Wait>
      </div>
    </Frame>
  );
}
