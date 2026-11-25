import { describe, expect, it } from 'vitest';

import type { Outcome } from './client';
import { answerView, plainView, STALE_AFTER_MS, type Ctx } from './status';
import { envelope, NOW } from './test-api';
import type { Answer } from './types';

const ctx: Ctx = { now: NOW, role: 'HEAD_OFFICE', asking: 'omzet', here: '/' };
const ok = (a: Answer): Outcome<Answer> => ({ kind: 'ok', data: a });
const yesterday = { period: { unit: 'day', from: '2026-11-17', to: '2026-11-17' } };
const asOf = (ms: number) => new Date(NOW - ms).toISOString();

describe('answerView: the seven states', () => {
  it('ok is normal', () => {
    const v = answerView(ok(envelope({ metricId: 'P-01', value: 5, ...yesterday })), ctx);
    expect(v.status).toEqual({ state: 'normal' });
    expect(v.data?.value).toBe(5);
  });

  it('belum_ada is empty with its reason, and carries no value', () => {
    const v = answerView(ok(envelope({ metricId: 'P-01', status: 'belum_ada', reason: 'sumber tidak terbaca' })), ctx);
    expect(v.status).toEqual({ state: 'empty', reason: 'sumber tidak terbaca' });
    expect(v.data).toBeNull();
  });

  it('ditahan is hidden', () => {
    const v = answerView(ok(envelope({ metricId: 'C-01', status: 'ditahan', reason: 'kurang dari 3' })), ctx);
    expect(v.status).toMatchObject({ state: 'hidden', reason: 'kurang dari 3' });
    expect(v.data).toBeNull();
  });

  it('a period still running is partial', () => {
    const v = answerView(ok(envelope({ metricId: 'P-01', value: 5, period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' } })), ctx);
    expect(v.status.state).toBe('partial');
  });

  it('a remembered answer is stale from 15 minutes on, with its time', () => {
    const young = answerView({ kind: 'cached', at: NOW, why: 'timeout', data: envelope({ metricId: 'P-01', value: 5, asOf: asOf(14 * 60_000), ...yesterday }) }, ctx);
    expect(young.status.state).toBe('normal');
    const old = answerView({ kind: 'cached', at: NOW, why: 'timeout', data: envelope({ metricId: 'P-01', value: 5, asOf: asOf(STALE_AFTER_MS + 20 * 60_000), ...yesterday }) }, ctx);
    expect(old.status).toEqual({ state: 'stale', label: 'Basi: data per 08.55 WIB, 35 menit', href: '/' });
    expect(old.remembered).toBe(true);
    expect(old.data?.value).toBe(5);
  });

  it('403 is denied with the role and a request link to the group the screen read', () => {
    const v = answerView({ kind: 'denied' }, { ...ctx, group: 'money' });
    expect(v.status).toMatchObject({ state: 'denied', role: 'HEAD_OFFICE', requestHref: '/minta-akses?untuk=money' });
    expect(answerView({ kind: 'denied' }, { ...ctx, group: 'gallons' }).status).toMatchObject({ requestHref: '/minta-akses?untuk=gallons' });
  });

  it('a 403 that no AI access grant lifts has its reason and no link to ask', () => {
    for (const v of [answerView({ kind: 'denied' }, ctx), plainView({ kind: 'denied' }, ctx)]) {
      expect(v.status).toMatchObject({ state: 'denied', requestHref: null });
      expect(JSON.stringify(v.status)).not.toContain('Minta akses');
    }
  });

  it('an API in trouble with nothing remembered is empty and says it is not zero', () => {
    const v = answerView({ kind: 'trouble', why: 'timeout' }, ctx);
    expect(v.status).toMatchObject({ state: 'empty', title: 'Gagal dimuat, bukan nol' });
    expect(v.data).toBeNull();
  });
});

describe('plainView', () => {
  it('stales a remembered answer by when it was read', () => {
    expect(plainView({ kind: 'cached', data: 1, at: NOW - 40 * 60_000, why: 'server' }, ctx).status.state).toBe('stale');
    expect(plainView({ kind: 'ok', data: 1 }, ctx).status.state).toBe('normal');
    expect(plainView({ kind: 'denied' }, ctx).status.state).toBe('denied');
  });
});
