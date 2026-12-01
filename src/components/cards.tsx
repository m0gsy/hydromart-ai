// The Desain Akrab kit's cards and table. A widget's title is a business question; every number carries
// its unit, period, comparison, source and "data per" time.
import { Bullet, Sparkline } from './charts';
import { Chip, DataState, NORMAL, type ChipKind, type DataStatus } from './data-state';
import { ClockIcon, WarningIcon } from './icons';
import { Link } from './ui';

/** A titled data component: the question, its body in the current state, its source line. */
export function DataPanel({
  title,
  status = NORMAL,
  source,
  children,
}: {
  title?: string;
  status?: DataStatus;
  source?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-hm border border-rule bg-paper p-4">
      {title ? <h3 className="type-h3">{title}</h3> : null}
      <DataState status={status}>
        {children}
        {source ? <p className="type-caption text-label">{source}</p> : null}
      </DataState>
    </div>
  );
}

export type Comparison = { label: string; value: string; note?: string };

/** Kartu angka utama: question, number, % of target, bullet, two comparisons, source. */
export function KpiCard({
  question,
  status = NORMAL,
  label,
  value,
  target,
  bullet,
  trend,
  comparisons = [],
  badge,
  source,
}: {
  question: string;
  status?: DataStatus;
  label: string;
  value?: string;
  target?: string;
  bullet?: { value: number; target: number; max: number };
  trend?: number[];
  comparisons?: Comparison[];
  badge?: { kind: ChipKind; text: string };
  source?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-hm border border-rule bg-paper p-4">
      <h3 className="type-h3">{question}</h3>
      <DataState status={status}>
        <div>
          <p className="type-kicker text-text-2">{label}</p>
          <p className="type-kpi mt-1">{value}</p>
          {target ? (
            <p className="mt-1 flex items-center gap-2">
              <span aria-hidden="true" className="size-3 shrink-0 rounded-sm bg-band" />
              {target}
            </p>
          ) : null}
        </div>
        {bullet ? <Bullet {...bullet} /> : null}
        {trend ? (
          <div className="flex items-center gap-3">
            <Sparkline points={trend} />
            <p className="type-caption text-label">7 hari terakhir, garis tipis = tren</p>
          </div>
        ) : null}
        {comparisons.length > 0 ? (
          <dl className="type-table divide-y divide-rule border-t border-rule">
            {comparisons.map((c) => (
              <div key={c.label} className="flex justify-between gap-3 py-1.5">
                <dt className="text-text-2">{c.label}</dt>
                <dd className="text-right">
                  <strong>{c.value}</strong> {c.note}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {badge ? <Chip kind={badge.kind}>{badge.text}</Chip> : null}
        {source ? <p className="type-label text-label">{source}</p> : null}
      </DataState>
    </div>
  );
}

/** Kartu peringatan: light orange when someone has to act, paper when it is information. */
export function AlertCard({
  tone,
  title,
  children,
  source,
  action,
}: {
  tone: 'action' | 'info';
  title: string;
  children: React.ReactNode;
  source: string;
  action?: { label: string; href: string };
}) {
  return (
    <div className={`flex min-w-0 gap-3 rounded-hm p-4 ${tone === 'action' ? 'bg-attention-bg' : 'bg-paper'}`}>
      {tone === 'action' ? <WarningIcon className="mt-0.5 size-6 text-attention-text" /> : <ClockIcon className="mt-0.5 size-6 text-ink" />}
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="type-h3">{title}</h3>
        <div>{children}</div>
        <p className="type-label text-label">{source}</p>
        {action ? (
          <div>
            <Link variant="action" arrow href={action.href} className="no-underline">
              {action.label}
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** One numbered decision waiting for this person, with its actions. Goes in an `<ol>`. */
export function Decision({
  n,
  label,
  title,
  children,
  meta,
  actions,
}: {
  n: number;
  label: string;
  title: string;
  children: React.ReactNode;
  meta: string;
  actions: React.ReactNode;
}) {
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3">
      <span aria-hidden="true" className="type-kpi text-data">
        {n}
      </span>
      <div className="flex flex-col gap-2">
        <p className="type-label text-data">{label}</p>
        <h3 className="type-h3">{title}</h3>
        <div>{children}</div>
        <p className="type-caption text-label">{meta}</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">{actions}</div>
      </div>
    </li>
  );
}

export type Column = { key: string; label: string; numeric?: boolean };
export type Row = { id: string; cells: Record<string, React.ReactNode> };

/**
 * Tabel padat: tabular figures aligned right. Below 640 px of its container (`@container`, the
 * page or screen) each row becomes a card; without a container it stays cards.
 */
export function DenseTable({ columns, rows }: { columns: [Column, ...Column[]]; rows: Row[] }) {
  const [head, ...rest] = columns;
  const align = (c: Column) => (c.numeric ? 'text-right whitespace-nowrap' : 'text-left');
  return (
    <>
      <table className="type-table hidden w-full @min-[40rem]:table">
        <thead>
          <tr className="border-b border-rule bg-surface">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`type-caption px-2 py-2 text-label ${align(c)}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-rule">
              <th scope="row" className="px-2 py-2 text-left font-normal">
                {row.cells[head.key]}
              </th>
              {rest.map((c) => (
                <td key={c.key} className={`px-2 py-2 ${align(c)}`}>
                  {row.cells[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="type-table @min-[40rem]:hidden">
        {rows.map((row) => (
          <li key={row.id} className="border-b border-rule py-3">
            <p className="font-semibold">{row.cells[head.key]}</p>
            <dl className="mt-1 flex flex-col gap-1">
              {rest.map((c) => (
                <div key={c.key} className="flex justify-between gap-4">
                  <dt className="text-label">{c.label}</dt>
                  <dd className="text-right">{row.cells[c.key]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
