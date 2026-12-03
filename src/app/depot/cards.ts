// AI-AK6a2: the depot's kas card with the PDF's two history rows, and the online and profit cards as KpiCard props.
import type { DataStatus } from '@/components/data-state';
import { count, rupiah } from '@/lib/read/format';
import type { CashMonth, Online } from '@/lib/ringkasan/depot-model';
import type { Cash } from '@/lib/ringkasan/model';

import { cashCard, type CardProps, type CashCardInput } from '../ringkasan/cards';

/** The day-card chips of the PDF, from the depot's D-01 of yesterday. */
export const DAY_BADGE = { closed: { kind: 'complete', text: 'Lengkap' }, open: { kind: 'partial', text: 'Belum lengkap' } } as const;
/** closed: true/false from D-01, null when it is not known (then no chip is claimed). */
export const dayBadge = (closed: boolean | null | undefined) => (closed === true ? DAY_BADGE.closed : closed === false ? DAY_BADGE.open : undefined);

type Row = NonNullable<CardProps['comparisons']>[number];

export type DepotCashInput = Omit<CashCardInput, 'shortDepots'> & {
  /** Yesterday's D-01 closed flag: false = the cash can still change, so the card is never "Lengkap"; null = not known. */
  closed?: boolean | null;
  /** The same weekday a week before; cash null = that day could not be read. */
  lastWeek: { label: string; cash: Cash | null };
  /** The 30 days; null = the answer could not be read. */
  month: CashMonth | null;
};

/** "Selasa lalu, 10 Nov: Rp0 tanpa selisih" and "Selisih 30 hari: Rp0 0 kejadian"; the day's own shortfall keeps a row when there is one. */
export function depotCashCard({ lastWeek, month, closed, ...i }: DepotCashInput): CardProps {
  const card = cashCard(i);
  const week = lastWeek.cash;
  const rows: Row[] = [
    { label: lastWeek.label, value: week === null ? 'belum terbaca' : rupiah(week.shortfall), note: week === null ? undefined : week.shortfall === 0 ? 'tanpa selisih' : 'selisih' },
    {
      label: 'Selisih 30 hari',
      value: month === null ? 'belum terbaca' : rupiah(month.shortfall),
      note: month === null ? undefined : `${month.events} kejadian${month.gaps > 0 ? `, ${month.gaps} hari tanpa data` : ''}`,
    },
    ...(i.cash.shortfall > 0 ? [{ label: 'Selisih', value: rupiah(i.cash.shortfall) }] : []),
  ];
  // An open day is not complete, whatever the cash says; a shortfall keeps its own (more telling) badge.
  const badge = closed === false && i.cash.shortfall === 0 ? DAY_BADGE.open : card.badge;
  return { ...card, comparisons: rows, badge };
}

/** Pesanan online = the app's (delivery) orders; the counter's are the row under it. */
export function onlineCard(i: { question: string; label: string; status?: DataStatus; online: Online; source: string }): CardProps {
  return {
    question: i.question,
    label: i.label,
    status: i.status,
    value: count(i.online.app.orders, 'pesanan'),
    comparisons: [
      { label: 'Omzet online', value: rupiah(i.online.app.revenue) },
      { label: 'Lewat kasir', value: count(i.online.counter.orders, 'pesanan'), note: rupiah(i.online.counter.revenue) },
    ],
    source: i.source,
  };
}
