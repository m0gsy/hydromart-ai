// AI-AK6a2: the order of the depot page's blocks, once. The live page (depot/[id]/depot-body.tsx) and the kit's sample
// (kit/akrab-screens.tsx) both fill these slots. Header, day status and the sentence share one white card (PDF page 9).
import { CARD } from '../ringkasan/views';

const STACK = '-mx-4 mt-4 flex flex-col gap-2 @min-[64rem]:mx-0 @min-[64rem]:gap-4';

export function DepotLayout(p: {
  crumb: React.ReactNode;
  header: React.ReactNode;
  status: React.ReactNode;
  sentence: React.ReactNode;
  decide: React.ReactNode;
  cards: React.ReactNode;
  trend: React.ReactNode;
  rank: React.ReactNode;
  stock: React.ReactNode;
  stopped: React.ReactNode;
  ask: React.ReactNode;
}) {
  return (
    <>
      <p className="mt-4">{p.crumb}</p>
      <div className={STACK}>
        <div className={CARD}>
          {p.header}
          {p.status}
          {p.sentence}
        </div>
        {p.decide}
        {p.cards}
        {p.trend}
        {p.rank}
        {p.stock}
        {p.stopped}
        {p.ask}
      </div>
    </>
  );
}
