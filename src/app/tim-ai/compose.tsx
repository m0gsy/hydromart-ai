// AK-4d: the composition of the three Tim AI screens, once: the order of the blocks and the grid they sit in. The live pages
// (briefing, tim-ai, tim-ai/[id]) and the kit's samples (kit/tim-ai-screens.tsx) both fill these slots.

/** The cards stand on the grey page with 16 px between them, or 8 px and edge to edge on a phone. */
const STACK = '-mx-4 mt-4 flex flex-col gap-2 @min-[64rem]:mx-0 @min-[64rem]:gap-4';

export function BriefingLayout(p: {
  headline: React.ReactNode;
  bar: React.ReactNode;
  counters: React.ReactNode;
  decide: React.ReactNode;
  attention: React.ReactNode;
  results: React.ReactNode;
  other: React.ReactNode;
}) {
  return (
    <>
      <h1 className="type-display mt-4">Briefing pagi</h1>
      {p.headline}
      {p.bar}
      {p.counters}
      <div className={`${STACK} @min-[64rem]:grid @min-[64rem]:grid-cols-2 @min-[64rem]:items-start`}>
        <div className="flex flex-col gap-2 @min-[64rem]:gap-4">
          {p.decide}
          {p.attention}
        </div>
        <div className="flex flex-col gap-2 @min-[64rem]:gap-4">
          {p.results}
          {p.other}
        </div>
      </div>
    </>
  );
}

export function TimListLayout(p: { headline: React.ReactNode; kpis: React.ReactNode; confirm?: React.ReactNode; list: React.ReactNode; assistants: React.ReactNode; more?: React.ReactNode }) {
  return (
    <>
      <h1 className="type-display mt-4">Tim agen AI</h1>
      {p.headline}
      {p.kpis}
      <div className={STACK}>
        {p.confirm}
        {p.list}
        {p.assistants}
        {p.more}
      </div>
    </>
  );
}

export function AgentLayout(p: { head: React.ReactNode; /** AK-9b: the agent's own suggestion, between the head and the tabs (PDF page 24). */ suggestion?: React.ReactNode; tabs: React.ReactNode; cost: React.ReactNode; approval?: React.ReactNode; trend?: React.ReactNode; log: React.ReactNode; playbook: React.ReactNode; examples?: React.ReactNode; more?: React.ReactNode }) {
  // One instance of each block, placed by CSS: the suggestion sits beside the head on a desktop and under the tabs on a phone (PDF pages 24 and 25).
  // Desktop: mt-14 = the head's breadcrumb (mt-4 + h-6, see AgentHead) + the gap above the card (mt-4), so the card tops line up.
  const top = p.suggestion ? (
    <div className="flex flex-col @min-[64rem]:grid @min-[64rem]:grid-cols-2 @min-[64rem]:items-start @min-[64rem]:gap-4">
      <div className="order-1">{p.head}</div>
      <div className="order-3 -mx-4 mt-4 @min-[64rem]:order-2 @min-[64rem]:mx-0 @min-[64rem]:mt-14">{p.suggestion}</div>
      <div className="order-2 @min-[64rem]:order-3 @min-[64rem]:col-span-2">{p.tabs}</div>
    </div>
  ) : (
    <>
      {p.head}
      {p.tabs}
    </>
  );
  return (
    <>
      {top}
      <div className={STACK}>
        <section className="overflow-hidden bg-paper @min-[64rem]:rounded-hm">
          <h2 className="type-h2 px-4 pt-4 @min-[64rem]:sr-only">Biaya dan persetujuan</h2>
          <div className="grid divide-y divide-rule @min-[64rem]:grid-cols-3 @min-[64rem]:divide-x @min-[64rem]:divide-y-0">
            {p.cost}
            {p.approval}
            {p.trend}
          </div>
        </section>
        {p.log}
        <div className="grid gap-2 @min-[64rem]:grid-cols-2 @min-[64rem]:items-start @min-[64rem]:gap-4">
          {p.playbook}
          {p.examples}
        </div>
        {p.more}
      </div>
    </>
  );
}
