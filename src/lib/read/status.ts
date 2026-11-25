// Outcome of a read -> the kit's DataStatus (the seven states), and what to say beside it.
import type { DataStatus } from '@/components/data-state';

import type { Outcome, Trouble } from './client';
import { span, wibClock, wibDate } from './format';
import type { Answer } from './types';

/** An answer older than this is shown as basi, with its time. */
export const STALE_AFTER_MS = 15 * 60_000;

export type Ctx = {
  now: number;
  /** The person's role, named in a denied state. */
  role: string;
  /** What "Minta akses" asks for, for the placeholder route. */
  asking: string;
  /** This page, for "Muat ulang". */
  here: string;
};

export type View<T = Answer> = {
  status: DataStatus;
  /** What there is to show: null in every state that has no number to show. */
  data: T | null;
  /** UTC ms of the answer shown (its asOf), for the "data per" line. */
  asOf: number | null;
  /** True when the answer is a remembered one, because the API could not be reached. */
  remembered: boolean;
};

export const TROUBLE_TEXT: Record<Trouble, string> = {
  timeout: 'tidak menjawab dalam 8 detik',
  dibatasi: 'terlalu banyak permintaan, coba lagi sebentar',
  server: 'sedang bermasalah',
  jaringan: 'tidak bisa dihubungi',
  jawaban: 'menjawab dengan bentuk yang tidak terbaca',
};

/**
 * The data group "Minta akses" asks for, from what the screen was reading (AI-7d: the form takes
 * one of hydromart-digital's nine group names, not a sentence). Money and orders are money;
 * anything this does not recognise is the depot scope, which every read needs.
 */
export function groupFor(asking: string): string {
  if (/omzet|pesanan|laba|biaya/i.test(asking)) return 'money';
  if (/galon/i.test(asking)) return 'gallons';
  if (/pelanggan/i.test(asking)) return 'customers';
  return 'scope';
}

export const requestHref = (asking: string) => `/minta-akses?${new URLSearchParams({ untuk: groupFor(asking) })}`;

export const staleLabel = (readAt: number, now: number) => `Basi: data per ${wibClock(readAt)}, ${span(now - readAt)}`;

/** The states that have no data: denied, and nothing to show while the API is down. */
function without<T>(o: Outcome<T>, ctx: Ctx): View<T> {
  if (o.kind === 'denied') {
    return {
      status: {
        state: 'denied',
        role: ctx.role,
        reason: `Peran ${ctx.role} tidak boleh membaca ${ctx.asking}. Minta akses ke pemilik datanya.`,
        requestHref: requestHref(ctx.asking),
      },
      data: null,
      asOf: null,
      remembered: false,
    };
  }
  const why = o.kind === 'trouble' ? TROUBLE_TEXT[o.why] : 'tidak bisa dihubungi';
  return {
    status: { state: 'empty', title: 'Gagal dimuat, bukan nol', reason: `Aplikasi Ops HYDROMART: ${why}. ${ctx.asking} belum bisa ditampilkan.` },
    data: null,
    asOf: null,
    remembered: false,
  };
}

/** A metric answer in its state. A 401 never gets here: the page has already left. */
export function answerView(o: Outcome<Answer>, ctx: Ctx): View<Answer> {
  if (o.kind !== 'ok' && o.kind !== 'cached') return without(o, ctx);
  const a = o.data;
  const asOf = Date.parse(a.asOf);
  const remembered = o.kind === 'cached';
  const none = { data: null, asOf, remembered } as const;
  if (a.status === 'belum_ada') {
    return { ...none, status: { state: 'empty', reason: a.reason ?? 'Belum ada data untuk periode ini. Ini bukan nol.' } };
  }
  if (a.status === 'ditahan') {
    return { ...none, status: { state: 'hidden', reason: a.reason ?? 'Angka ini ditahan demi privasi.' } };
  }
  const shown = { data: a, asOf, remembered };
  if (remembered && ctx.now - asOf >= STALE_AFTER_MS) {
    return { ...shown, status: { state: 'stale', label: staleLabel(asOf, ctx.now), href: ctx.here } };
  }
  // A period that has not ended is a partial number, whatever the source says.
  if (a.period.to >= wibDate(ctx.now)) {
    return { ...shown, status: { state: 'partial', label: `Belum lengkap: periode berjalan, data per ${wibClock(asOf)}` } };
  }
  return { ...shown, status: { state: 'normal' } };
}

/** The pending-approvals answer: it has no envelope, so only its outcome speaks. */
export function plainView<T>(o: Outcome<T>, ctx: Ctx): View<T> {
  if (o.kind === 'ok') return { status: { state: 'normal' }, data: o.data, asOf: ctx.now, remembered: false };
  if (o.kind === 'cached') {
    const stale = ctx.now - o.at >= STALE_AFTER_MS;
    return {
      status: stale ? { state: 'stale', label: staleLabel(o.at, ctx.now), href: ctx.here } : { state: 'normal' },
      data: o.data,
      asOf: o.at,
      remembered: true,
    };
  }
  return without(o, ctx);
}
