// AI-AK6a2: the depot page's own pieces (Desain Akrab pages 9 and 10), drawn from ready view models by the live blocks
// (blocks.tsx) and the kit's sample alike: header with type and head, the day status, the 14-day chart, the card grid.
import { TrendChart } from '@/components/charts';
import { Chip } from '@/components/data-state';
import { StorefrontIcon } from '@/components/icons';
import { Link } from '@/components/ui';

import { Q } from '../ringkasan/questions';
import { Card } from '../ringkasan/views';
import { DQ } from './questions';

/** The depot's name block: icon, name, "D09. Waralaba. Kepala depot: ..." and, while held, the hold chip. */
export function DepotHeader({ name, line, holdSince, hdHref }: { name: string; line: string; holdSince: string | null; hdHref: string | null }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
      {/* basis-64, not flex-1: with a zero basis the HD button took the line and squeezed the name to one letter per row on a phone. */}
      <div className="flex min-w-0 grow basis-64 items-center gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-control bg-info-bg text-accent">
          <StorefrontIcon className="size-7" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="type-display">{name}</h1>
          {line ? <p className="type-caption text-text-2">{line}</p> : null}
          {holdSince ? <Chip kind="attention">Quality hold sejak {holdSince}</Chip> : null}
        </div>
      </div>
      {hdHref ? (
        <Link variant="secondary" href={hdHref}>
          Lihat depot di HYDROMART
        </Link>
      ) : null}
    </div>
  );
}

export type DayStatusModel = {
  /** One muted sentence from D-01: "Pesanan terakhir masuk 09.12 WIB. Biasanya transaksi pertama sekitar 07.10." */
  sentence: string | null;
  /** The "0 transaksi" warning (day-status.ts: zeroTransactions). */
  zero: boolean;
  /** Said when the status could not be read (or the API's reason when it held the answer back): never a guess. */
  note?: React.ReactNode;
};

export function DayStatusView({ model }: { model: DayStatusModel }) {
  if (!model.sentence && !model.zero && !model.note) return null;
  return (
    <div className="mt-3 flex flex-col items-start gap-2">
      {model.zero ? <Chip kind="attention">0 transaksi hari ini</Chip> : null}
      {model.sentence ? <p className="type-caption text-text-2">{model.sentence}</p> : null}
      {model.note ? <p className="type-caption text-text-2">{model.note}</p> : null}
    </div>
  );
}

/** "Bagaimana omzet 14 hari terakhir?": percent of the daily target over the 90 to 110% band; a gap breaks the line. */
export function TrendView({
  points,
  ticks,
  marker,
  last,
  summary,
  caption,
}: {
  points: (number | null)[];
  ticks: { at: number; label: string }[];
  marker?: { at: number; label: string };
  last: string;
  /** What a screen reader gets in place of the drawing. */
  summary: string;
  caption: string;
}) {
  return (
    <Card title={DQ.trend}>
      <p className="sr-only">{summary}</p>
      <TrendChart points={points} ticks={ticks} marker={marker} last={last} />
      <p className="type-caption text-label">{caption}</p>
    </Card>
  );
}

/** "Apakah depot ini mencapai target kemarin?": the cards in four columns from a wide screen, as the PDF draws them. */
export function DepotCards({ day, children }: { day: string; children: React.ReactNode }) {
  return (
    <Card title={Q.targetsDepot} caption={Q.targetsCaption(day)}>
      <div className="grid gap-4 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-4">{children}</div>
    </Card>
  );
}
