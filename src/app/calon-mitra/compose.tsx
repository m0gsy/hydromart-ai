// AK-4c: the composition of the Calon mitra screen, once: the order of the blocks and the grid they sit in. The live page
// (page.tsx) and the kit's sample (kit/akrab-screens.tsx) both fill these slots.

/**
 * Cards stand on the grey page with 16 px between them, or 8 px and edge to edge on a phone. On a phone the board comes
 * before the analysis cards; from 1024 px the analysis cards sit above it.
 */
const STACK = '-mx-4 mt-4 flex flex-col gap-2 @min-[64rem]:mx-0 @min-[64rem]:gap-4';

export function CalonMitraLayout(p: {
  head: React.ReactNode;
  counters: React.ReactNode;
  filters: React.ReactNode;
  sources: React.ReactNode;
  onTime: React.ReactNode;
  peluang?: React.ReactNode;
  board: React.ReactNode;
  lost: React.ReactNode;
}) {
  return (
    <>
      {p.head}
      {p.counters}
      <div className={STACK}>
        <div className={`order-2 grid items-start gap-2 @min-[64rem]:order-1 @min-[64rem]:grid-cols-2 @min-[64rem]:gap-4 ${p.peluang ? '@min-[88rem]:grid-cols-3' : ''}`}>
          {p.sources}
          {p.onTime}
          {p.peluang ? <div className="@min-[64rem]:col-span-2 @min-[88rem]:col-span-1">{p.peluang}</div> : null}
        </div>
        <div className="order-1 flex flex-col gap-2 @min-[64rem]:order-2 @min-[64rem]:gap-4">
          {p.filters}
          {p.board}
        </div>
        <div className="order-3">{p.lost}</div>
      </div>
    </>
  );
}
