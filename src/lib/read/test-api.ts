// Tests only: the read API as a fetch, answering per metric, date and split from a table.
import type { Answer, PendingApprovals } from './types';

export const D1 = '11111111-1111-4111-8111-111111111111';
export const D2 = '22222222-2222-4222-8222-222222222222';
export const D3 = '33333333-3333-4333-8333-333333333333';
export const D4 = '44444444-4444-4444-8444-444444444444';

export const NOW = Date.parse('2026-11-18T02:30:00.000Z'); // Wednesday 18 Nov, 09.30 WIB

export const DEPOTS = [
  { depotId: D1, code: 'D01', label: 'Depot Galaxy' },
  { depotId: D2, code: 'D02', label: 'Depot Bintara' },
  { depotId: D3, code: 'D03', label: 'Depot Kemang' },
  { depotId: D4, code: 'D04', label: 'Depot Jatiasih' },
];

export function envelope(over: Partial<Answer> & { metricId: string }): Answer {
  return {
    period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' },
    scope: { depotIds: DEPOTS.map((d) => d.depotId), legalEntityIds: [] },
    value: null,
    status: 'ok',
    unit: 'rupiah',
    asOf: new Date(NOW).toISOString(),
    ...over,
  };
}

export type Route = (query: URLSearchParams) => { status?: number; body?: unknown } | 'hang' | 'network';

/** A fetch over `routes` (by path); every call is recorded. A path with no route is a 404. */
export function fakeApi(routes: Record<string, Route>) {
  const calls: { path: string; query: URLSearchParams; auth: string | null }[] = [];
  const impl = ((input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    calls.push({ path: url.pathname, query: url.searchParams, auth: new Headers(init?.headers).get('authorization') });
    const route = routes[url.pathname];
    const answer = route ? route(url.searchParams) : { status: 404, body: {} };
    if (answer === 'network') return Promise.reject(new TypeError('fetch failed'));
    if (answer === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('aborted', 'AbortError')));
      });
    }
    return Promise.resolve(
      new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } }),
    );
  }) as typeof fetch;
  return { impl, calls };
}

export const P = '/dashboard/api/v1/ai/read/money';
export const G = '/dashboard/api/v1/ai/read/gallons';
export const C = '/dashboard/api/v1/ai/read/customers';
export const T = '/dashboard/api/v1/ai/read/targets';
export const SCOPE = '/dashboard/api/v1/ai/read/scope';
export const APPROVALS = '/dashboard/api/v1/dashboard/pending-approvals';

/** An ok split answer for a day. */
export function split(metric: string, date: string, byDepot: Record<string, number>, over: Partial<Answer> = {}): Answer {
  return envelope({
    metricId: metric,
    period: { unit: 'day', from: date, to: date },
    value: { total: Object.values(byDepot).reduce((a, b) => a + b, 0), byDepot: Object.entries(byDepot).map(([depotId, value]) => ({ depotId, value })) },
    ...over,
  });
}

export const PENDING: PendingApprovals = {
  queues: [
    { key: 'priceOverrides', count: 3, oldestAt: '2026-11-16T03:00:00.000Z', href: '/hq/pricing' },
    { key: 'leave', count: 0, oldestAt: null, href: '/hr/leave' },
    { key: 'franchiseApplications', count: null, oldestAt: null, href: '/hq/applications', error: 'unavailable' },
  ],
};

/**
 * A healthy API: each depot sells `base` every day (Mon-Sun alike), yesterday (17 Nov) the
 * depots sell `yesterday[depot]`. Extra overrides replace a route.
 */
export function healthyRoutes(yesterday: Record<string, number>, base: Record<string, number>, extra: Record<string, Route> = {}) {
  const day = (q: URLSearchParams) => q.get('date') ?? '';
  const rows = (date: string) => (date === '2026-11-17' ? yesterday : base);
  const money: Route = (q) => ({ body: split(q.get('metric') as string, day(q), rows(day(q))) });
  return {
    [P]: (q) => (q.get('split') ? money(q) : { body: envelope({ metricId: 'P-01', period: { unit: 'day', from: day(q), to: day(q) }, value: 1_660_000 }) }),
    [G]: money,
    [C]: () => ({ body: envelope({ metricId: 'C-01', period: { unit: 'month', from: '2026-10-01', to: '2026-10-31' }, value: 21, unit: 'orang' }) }),
    [T]: () => ({ body: envelope({ metricId: 'T-01', period: { unit: 'month', from: '2026-11-01', to: '2026-11-30' }, value: { target: null, actual: 0, pct: null, byDepot: DEPOTS.map((d) => ({ depotId: d.depotId, target: null, actual: 0, pct: null })) } }) }),
    [SCOPE]: (q) => ({ body: envelope({ metricId: 'meta.scope', period: { unit: 'day', from: day(q), to: day(q) }, unit: 'depot', value: DEPOTS.length, depots: DEPOTS }) }),
    [APPROVALS]: () => ({ body: PENDING }),
    ...extra,
  } satisfies Record<string, Route>;
}
