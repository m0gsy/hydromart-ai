// AK-4a: the composition of the two screens, once: the order of the blocks and the grid they sit in. The live pages
// (ringkasan-body.tsx, depot/[id]/depot-body.tsx) and the kit's samples (kit/akrab-screens.tsx) both fill these slots;
// the questions and captions are in the views (questions.ts), so nothing here repeats them.
import { Q } from './questions';
import { TargetsView } from './views';

/** The cards stand on the grey page with 16 px between them, or 8 px and edge to edge on a phone (PDF page 8). */
const STACK = '-mx-4 mt-4 flex flex-col gap-2 @min-[64rem]:mx-0 @min-[64rem]:gap-4';

export function RingkasanLayout(p: {
  sentence: React.ReactNode;
  bar: React.ReactNode;
  counters: React.ReactNode;
  decide: React.ReactNode;
  followUp: React.ReactNode;
  today: React.ReactNode;
  /** The day the target cards are about, "Selasa 17 Nov". */
  day: string;
  cards: React.ReactNode;
  chart: React.ReactNode;
  rank: React.ReactNode;
  trend: React.ReactNode;
  ask: React.ReactNode;
}) {
  return (
    <>
      <h1 className="type-display mt-4">{Q.page}</h1>
      {p.sentence}
      {p.bar}
      {p.counters}
      <div className={STACK}>
        <div className="grid items-start gap-2 @min-[64rem]:grid-cols-2 @min-[64rem]:gap-4">
          {p.decide}
          {p.followUp}
        </div>
        {p.today}
        <TargetsView day={p.day}>{p.cards}</TargetsView>
        {p.chart}
        {p.rank}
        {p.trend}
        {p.ask}
      </div>
    </>
  );
}

export function DepotLayout(p: {
  crumb: React.ReactNode;
  header: React.ReactNode;
  sentence: React.ReactNode;
  decide: React.ReactNode;
  day: string;
  cards: React.ReactNode;
  rank: React.ReactNode;
  ask: React.ReactNode;
}) {
  return (
    <>
      <p className="mt-4">{p.crumb}</p>
      <div className={STACK}>
        {p.header}
        {p.sentence ? <div className="px-4 @min-[64rem]:px-0">{p.sentence}</div> : null}
        {p.decide}
        <TargetsView day={p.day} depot>
          {p.cards}
        </TargetsView>
        {p.rank}
        {p.ask}
      </div>
    </>
  );
}
