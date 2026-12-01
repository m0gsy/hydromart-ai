// AK-4a: the five target cards of Ringkasan and the three of a depot, as the props of KpiCard. Pure,
// so the texts of the PDF (pages 7 to 10) are tested from raw numbers; the kit's samples use the same builders.
import type { ComponentProps } from 'react';

import type { KpiCard } from '@/components/cards';
import type { DataStatus } from '@/components/data-state';
import { change, count, dayMonth, hariSingkat, percent, persenKata, rupiah, rupiahJt } from '@/lib/read/format';
import type { Cash } from '@/lib/ringkasan/model';

export type CardProps = ComponentProps<typeof KpiCard>;
type Comparison = NonNullable<CardProps['comparisons']>[number];

/** "Selasa lalu, 10 Nov": the same weekday a week before `day` (YYYY-MM-DD). */
export const lastWeekLabel = (weekday: string, before: string): string => `${weekday} lalu, ${dayMonth(before)}`;

export type TargetCardInput = {
  question: string;
  label: string;
  status?: DataStatus;
  fmt: (n: number) => string;
  value: number;
  /** The day's target; null/undefined = none, so no bullet and no percent. */
  target?: number | null;
  /** Said under the number when only some depots have a target. */
  partialTarget?: string;
  /** "49% dari target Rp0,90 jt" (a depot) instead of "Target Rp0,90 jt" (the network). */
  showPct?: boolean;
  /** Omitted: no week-before row (a month's figure has none). */
  pastLabel?: string;
  past?: number | null;
  extra?: Comparison[];
  /** The last 7 days; drawn only with two or more known days. */
  trend?: (number | null)[];
  badge?: CardProps['badge'];
  source: string;
};

export function targetCard(i: TargetCardInput): CardProps {
  const hasTarget = typeof i.target === 'number' && i.target > 0;
  const target = hasTarget ? (i.showPct ? `${percent((i.value / (i.target as number)) * 100)} dari target ${i.fmt(i.target as number)}` : `Target ${i.fmt(i.target as number)}`) : i.partialTarget;
  const past = i.past ?? null;
  const shift = past === null || past === 0 ? undefined : i.showPct ? persenKata((i.value - past) / past) : (change(i.value, past) ?? undefined);
  const points = (i.trend ?? []).filter((p): p is number => p !== null);
  return {
    question: i.question,
    label: i.label,
    status: i.status,
    value: i.fmt(i.value),
    target,
    bullet: hasTarget ? { value: i.value, target: i.target as number, max: Math.max(i.value, i.target as number) * 1.1 } : undefined,
    trend: points.length >= 2 ? points : undefined,
    comparisons: [...(i.pastLabel ? [{ label: i.pastLabel, value: past === null ? 'belum terbaca' : i.fmt(past), note: shift }] : []), ...(i.extra ?? [])],
    badge: i.badge,
    source: i.source,
  };
}

export const omzetFmt = rupiahJt;
export const galonFmt = (n: number) => count(n, 'galon');
export const pesananFmt = (n: number) => count(n, 'pesanan');

export type CashCardInput = {
  question: string;
  label: string;
  status?: DataStatus;
  cash: Cash;
  /** Depots that came up short; the network card says how many. */
  shortDepots?: number;
  /** An open Keuangan flag covers the shortfall of that day (shortfallExplained): false when none, or when the flags could not be read. */
  explained?: boolean;
  trend?: (number | null)[];
  source: string;
};

/** Kas tunai: shown = recorded minus what is missing ("disetor/terhitung"), target line = what was recorded. */
export function cashCard(i: CashCardInput): CardProps {
  const { recorded, shortfall } = i.cash;
  const points = (i.trend ?? []).filter((p): p is number => p !== null);
  return {
    question: i.question,
    label: i.label,
    status: i.status,
    value: rupiah(recorded - shortfall),
    target: `Target ${rupiah(recorded)} tercatat`,
    bullet: recorded > 0 ? { value: recorded - shortfall, target: recorded, max: recorded * 1.1 } : undefined,
    trend: points.length >= 2 ? points : undefined,
    comparisons: [{ label: 'Selisih', value: shortfall === 0 ? 'Rp0' : rupiah(shortfall), note: shortfall > 0 && i.shortDepots ? `${i.shortDepots} depot` : undefined }],
    // Complete only when nothing is short; a shortfall is never "Lengkap", explained by an open flag or not.
    badge: shortfall === 0 ? { kind: 'complete', text: 'Lengkap' } : i.explained === true ? { kind: 'failed', text: 'Ada selisih, belum dijelaskan' } : { kind: 'attention', text: 'Ada selisih' },
    source: i.source,
  };
}

/** A WIB day (YYYY-MM-DD) as an instant inside it, for the day formatters. */
export const stamp = (day: string): number => Date.parse(`${day}T12:00:00+07:00`);

export const sourceLine = (what: string, day: string, at: string): string => `Aplikasi Ops HYDROMART (${what}), ${hariSingkat(stamp(day))}. Data per ${at}.`;
