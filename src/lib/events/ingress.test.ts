import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnboardResult } from '@/lib/crm/onboarded';
import type { IngressDeps } from './ingress';
import { dueRetryAlarm, forgetRetryAlarms, isDataException, receiveDelivery, retryAlarmCount } from './ingress';

const SECRET = 's'.repeat(40);
const NOW = 1_795_400_100;
const APP = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

function delivery(body: object | string, secret = SECRET, at = NOW) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const timestamp = String(at);
  const signature = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return {
    raw: Buffer.from(raw),
    headers: new Headers({ 'x-hydromart-timestamp': timestamp, 'x-hydromart-signature': signature }),
  };
}

const event = (over: Record<string, unknown> = {}) => ({
  id: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11',
  event: 'franchise.application_submitted',
  occurredAt: '2026-11-23T02:15:00.000Z',
  eventId: `franchise.application_submitted:${APP}`,
  data: { applicationId: APP, city: 'Bekasi', province: 'Jawa Barat' },
  ...over,
});

function deps(createMany: () => Promise<{ count: number }> = async () => ({ count: 1 })) {
  const calls = { createMany: vi.fn(createMany), forwardLater: vi.fn(), alarmLater: vi.fn(), onboard: vi.fn<IngressDeps['onboard']>(async (): Promise<OnboardResult> => 'marked'), applyHold: vi.fn<IngressDeps['applyHold']>(async () => true) };
  const d: IngressDeps = {
    db: { hdEvent: { createMany: calls.createMany } } as unknown as IngressDeps['db'],
    config: { secrets: [SECRET] },
    nowSeconds: NOW,
    forwardLater: calls.forwardLater,
    alarmLater: calls.alarmLater,
    onboard: calls.onboard,
    applyHold: calls.applyHold,
  };
  return { d, calls };
}

beforeEach(() => {
  forgetRetryAlarms();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const DEPOT = '5b5b5b5b-5b5b-4b5b-8b5b-5b5b5b5b5b5b';
const PROSPECT = '6c6c6c6c-6c6c-4c6c-8c6c-6c6c6c6c6c6c';
const onboarded = (over: Record<string, unknown> = {}) =>
  event({
    event: 'depot.onboarded',
    eventId: `depot.onboarded:${DEPOT}`,
    data: { depotId: DEPOT, depotCode: 'HM-014', prospectId: PROSPECT, legacyApplicationId: null, occurredAt: '2026-11-26T03:00:00.000Z' },
    ...over,
  });

describe('the retry alarm map', () => {
  it('never holds more than 5000 event ids, dropping the oldest, and still limits each id to once an hour', () => {
    forgetRetryAlarms();
    for (let i = 0; i < 6000; i += 1) expect(dueRetryAlarm(`e${i}`, 1000 + i)).toBe(true);
    expect(retryAlarmCount()).toBeLessThanOrEqual(5000);
    expect(retryAlarmCount()).toBeGreaterThan(4000);
    // The newest is still remembered, the oldest was dropped (so it may alarm again: at worst one repeat).
    expect(dueRetryAlarm('e5999', 7001)).toBe(false);
    expect(dueRetryAlarm('e0', 7002)).toBe(true);
    forgetRetryAlarms();
  });
});

describe('isDataException', () => {
  it('knows SQLSTATE class 22 wherever the code sits, and nothing else', () => {
    expect(isDataException({ code: '22P02' })).toBe(true);
    expect(isDataException({ meta: { code: '22023' } })).toBe(true);
    expect(isDataException({ cause: { cause: { originalCode: '22001' } } })).toBe(true);
    expect(isDataException(new Error('Raw query failed. Code: `22007`. Message: `bad`'))).toBe(true);
    for (const e of [{ code: '23505' }, { code: '40001' }, { code: 'P1001' }, new Error('connection refused'), new Error('timeout 22 ms'), null, 'text', undefined]) expect(isDataException(e)).toBe(false);
  });
});

const HOLD_DEPOT = '00000000-0000-4000-8000-0000000000d1';
const holdChanged = () =>
  event({
    event: 'depot.quality_hold_changed',
    eventId: 'depot.quality_hold_changed:00000000-0000-4000-8000-0000000000a1:ACTIVE',
    data: { depotId: HOLD_DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T03:10:00.000Z' },
  });

describe('depot.quality_hold_changed', () => {
  it('is applied before it is recorded and then handed to n8n', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery(holdChanged());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.applyHold).toHaveBeenCalledWith({ depotId: HOLD_DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T03:10:00.000Z' });
    expect(calls.applyHold.mock.invocationCallOrder[0]).toBeLessThan(calls.createMany.mock.invocationCallOrder[0]!);
    expect((calls.createMany.mock.calls[0] as unknown as [object])[0]).toMatchObject({ data: [{ state: 'PENDING', data: { depotId: HOLD_DEPOT, status: 'ACTIVE' } }] });
    expect(calls.forwardLater).toHaveBeenCalledTimes(1);
  });

  it('answers 503 and records nothing when the state cannot be kept', async () => {
    const { d, calls } = deps();
    calls.applyHold.mockRejectedValueOnce(new Error('db down'));
    const { raw, headers } = delivery(holdChanged());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(503);
    expect(calls.createMany).not.toHaveBeenCalled();
    expect(calls.forwardLater).not.toHaveBeenCalled();
  });

  it('on poison records it IGNORED, alarms once and does not hand it to n8n', async () => {
    const { d, calls } = deps();
    calls.applyHold.mockRejectedValueOnce(Object.assign(new Error('x'), { code: '22007' }));
    const { raw, headers } = delivery(holdChanged());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect((calls.createMany.mock.calls[0] as unknown as [object])[0]).toMatchObject({ data: [{ state: 'IGNORED', data: {} }] });
    expect(calls.alarmLater).toHaveBeenCalledTimes(1);
    expect(calls.forwardLater).not.toHaveBeenCalled();
  });

  it('records and forwards an older or equal event too (applyHold false): hydromart answers it stale', async () => {
    const { d, calls } = deps();
    calls.applyHold.mockResolvedValueOnce(false);
    const { raw, headers } = delivery(holdChanged());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect((calls.createMany.mock.calls[0] as unknown as [object])[0]).toMatchObject({ data: [{ state: 'PENDING' }] });
    expect(calls.forwardLater).toHaveBeenCalledTimes(1);
  });

  it('a repeat is applied again (idempotent) but not handed to n8n twice', async () => {
    const { d, calls } = deps(async () => ({ count: 0 }));
    const { raw, headers } = delivery(holdChanged());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.forwardLater).not.toHaveBeenCalled();
  });
});

describe('depot.onboarded', () => {
  it('is applied before it is recorded, as ids only, and handed to no workflow', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery(onboarded());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.onboard).toHaveBeenCalledWith({ prospectId: PROSPECT, depotId: DEPOT, depotCode: 'HM-014', occurredAt: '2026-11-26T03:00:00.000Z' });
    expect(calls.onboard.mock.invocationCallOrder[0]).toBeLessThan(calls.createMany.mock.invocationCallOrder[0]!);
    expect((calls.createMany.mock.calls[0] as unknown as [object])[0]).toMatchObject({ data: [{ event: 'depot.onboarded', data: {}, state: 'IGNORED', lastError: null }] });
    expect(calls.forwardLater).not.toHaveBeenCalled();
    expect(calls.alarmLater).not.toHaveBeenCalled();
  });

  it('answers 503 when it cannot be applied, and records nothing, so the producer retries', async () => {
    const { d, calls } = deps();
    calls.onboard.mockRejectedValueOnce(new Error('db down'));
    const { raw, headers } = delivery(onboarded());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(503);
    expect(calls.createMany).not.toHaveBeenCalled();
  });

  it('raises an alarm, with no name, for a calon mitra that is unknown or not WON or a depot already taken, and still answers 2xx', async () => {
    for (const result of ['unknown', 'not_won', 'depot_taken'] as const) {
      const { d, calls } = deps();
      calls.onboard.mockResolvedValueOnce(result);
      const { raw, headers } = delivery(onboarded());
      await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
      expect(calls.alarmLater).toHaveBeenCalledTimes(1);
    }
  });

  it('answers 503 for a failure that may pass, and alarms on-call about that event once an hour', async () => {
    const { d, calls } = deps();
    calls.onboard.mockRejectedValue(new Error('connection refused'));
    const first = delivery(onboarded());
    await expect(receiveDelivery(first.raw, first.headers, d)).resolves.toBe(503);
    expect(calls.alarmLater).toHaveBeenCalledTimes(1);
    expect(String(calls.alarmLater.mock.calls[0]?.[0])).toContain(`depot.onboarded:${DEPOT}`);
    expect(String(calls.alarmLater.mock.calls[0]?.[0])).not.toContain('connection refused');
    // The producer retries: the same event does not alarm again within the hour.
    const again = delivery(onboarded(), SECRET, NOW + 600);
    await expect(receiveDelivery(again.raw, again.headers, { ...d, nowSeconds: NOW + 600 })).resolves.toBe(503);
    expect(calls.alarmLater).toHaveBeenCalledTimes(1);
    // An hour on, it does; and another event has its own alarm.
    const later = delivery(onboarded(), SECRET, NOW + 3601);
    await expect(receiveDelivery(later.raw, later.headers, { ...d, nowSeconds: NOW + 3601 })).resolves.toBe(503);
    expect(calls.alarmLater).toHaveBeenCalledTimes(2);
    const other = '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f';
    const second = delivery(onboarded({ eventId: `depot.onboarded:${other}`, data: { depotId: other, depotCode: 'HM-015', prospectId: PROSPECT, legacyApplicationId: null, occurredAt: '2026-11-26T03:00:00.000Z' } }), SECRET, NOW + 3602);
    await receiveDelivery(second.raw, second.headers, { ...d, nowSeconds: NOW + 3602 });
    expect(calls.alarmLater).toHaveBeenCalledTimes(3);
    expect(calls.createMany).not.toHaveBeenCalled();
  });

  it('records poison, alarms once with the event id only, and answers 204, for a Postgres data exception', async () => {
    const poison = [
      Object.assign(new Error('Raw query failed. Code: `22023`. Message: `a depot code is 1 to 40 characters`'), { code: 'P2010', meta: { code: '22023' } }),
      Object.assign(new Error('invalid input syntax for type uuid'), { code: '22P02' }),
      Object.assign(new Error('driver'), { cause: { originalCode: '22007' } }),
      Object.assign(new Error('x'), { meta: { driverAdapterError: { cause: { originalCode: '22008' } } } }),
    ];
    for (const error of poison) {
      forgetRetryAlarms();
      const { d, calls } = deps();
      calls.onboard.mockRejectedValueOnce(error);
      const { raw, headers } = delivery(onboarded());
      await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
      expect(calls.createMany).toHaveBeenCalledTimes(1);
      expect(calls.alarmLater).toHaveBeenCalledTimes(1);
      expect(String(calls.alarmLater.mock.calls[0]?.[0])).toContain(`depot.onboarded:${DEPOT}`);
      expect(String(calls.alarmLater.mock.calls[0]?.[0])).not.toContain('22');
    }
  });

  it('does not alarm again for a poison event the producer sends twice', async () => {
    const { d, calls } = deps(async () => ({ count: 0 }));
    calls.onboard.mockRejectedValue(Object.assign(new Error('x'), { code: '22P02' }));
    const { raw, headers } = delivery(onboarded());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.alarmLater).not.toHaveBeenCalled();
  });

  it('does not apply an event that breaks the contract', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery(onboarded({ eventId: `depot.onboarded:${PROSPECT}` }));
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.onboard).not.toHaveBeenCalled();
    expect(calls.alarmLater).toHaveBeenCalledTimes(1);
  });

  it('applies a repeat again (the function is idempotent) and records nothing new', async () => {
    const { d, calls } = deps(async () => ({ count: 0 }));
    const { raw, headers } = delivery(onboarded());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.onboard).toHaveBeenCalledTimes(1);
  });
});

describe('receiveDelivery', () => {
  it('records a new known event as PENDING with only its payload, then hands it on after the answer', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery(event({ data: { applicationId: APP, city: 'Bekasi', province: 'Jawa Barat', name: 'Budi' } }));
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.createMany).toHaveBeenCalledWith({
      data: [
        {
          eventId: `franchise.application_submitted:${APP}`,
          event: 'franchise.application_submitted',
          deliveryId: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11',
          occurredAt: new Date('2026-11-23T02:15:00.000Z'),
          data: { applicationId: APP, city: 'Bekasi', province: 'Jawa Barat' },
          state: 'PENDING',
          lastError: null,
        },
      ],
      skipDuplicates: true,
    });
    expect(calls.forwardLater).toHaveBeenCalledWith(`franchise.application_submitted:${APP}`);
    expect(calls.alarmLater).not.toHaveBeenCalled();
  });

  it('answers a repeat 2xx and does nothing again', async () => {
    const { d, calls } = deps(async () => ({ count: 0 }));
    const { raw, headers } = delivery(event());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.forwardLater).not.toHaveBeenCalled();
  });

  it('keeps an unknown event for dedupe, with no data and no alarm', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery(event({ event: 'delivery.delivered', eventId: 'delivery.delivered:9', data: { recipient: 'Budi' } }));
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ state: 'IGNORED', data: {}, lastError: 'no workflow takes this event' })],
      skipDuplicates: true,
    });
    expect(calls.forwardLater).not.toHaveBeenCalled();
    expect(calls.alarmLater).not.toHaveBeenCalled();
  });

  it('records a valid order or stock event as received, hands nothing to n8n and raises no alarm (HD-17 part B)', async () => {
    const { d, calls } = deps();
    const itemId = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    const stock = event({
      event: 'stock.low',
      eventId: `stock.low:${APP}:${itemId}:2026-11-25`,
      data: { depotId: APP, itemId, itemType: 'GALON', productId: null, onHand: 2, reorderPoint: 10, unit: 'pcs', occurredAt: '2026-11-25T03:00:00.000Z' },
    });
    const { raw, headers } = delivery(stock);
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ event: 'stock.low', state: 'IGNORED', data: {} })],
      skipDuplicates: true,
    });
    expect(calls.forwardLater).not.toHaveBeenCalled();
    expect(calls.alarmLater).not.toHaveBeenCalled();
  });

  it('keeps a known event whose data breaks the contract as IGNORED, and tells on-call once', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery(event({ data: { applicationId: 'x', city: 'B', province: 'J' } }));
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ state: 'IGNORED', data: {} })],
      skipDuplicates: true,
    });
    expect(calls.alarmLater).toHaveBeenCalledWith(expect.stringContaining('was ignored: data breaks the contract'));

    const repeat = deps(async () => ({ count: 0 }));
    await receiveDelivery(raw, headers, repeat.d);
    expect(repeat.calls.alarmLater).not.toHaveBeenCalled();
  });

  it('answers 2xx for a signed body that is not an event, records nothing and tells on-call', async () => {
    const { d, calls } = deps();
    const { raw, headers } = delivery('not json');
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.createMany).not.toHaveBeenCalled();
    expect(calls.alarmLater).toHaveBeenCalledWith(expect.stringContaining('body is not JSON'));
  });

  it('refuses a wrong secret, a stale timestamp and missing headers with 401, touching nothing', async () => {
    for (const { raw, headers } of [
      delivery(event(), 'w'.repeat(40)),
      delivery(event(), SECRET, NOW - 301),
      { raw: Buffer.from(JSON.stringify(event())), headers: new Headers() },
    ]) {
      const { d, calls } = deps();
      await expect(receiveDelivery(raw, headers, d)).resolves.toBe(401);
      expect(calls.createMany).not.toHaveBeenCalled();
    }
  });

  it('answers 503 with no secret configured, so the producer keeps the event and retries', async () => {
    const { d } = deps();
    const { raw, headers } = delivery(event());
    await expect(receiveDelivery(raw, headers, { ...d, config: null })).resolves.toBe(503);
  });

  it('answers 503 when the database did not take it, and hands nothing on', async () => {
    const { d, calls } = deps(async () => {
      throw new Error('db down');
    });
    const { raw, headers } = delivery(event());
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(503);
    expect(calls.forwardLater).not.toHaveBeenCalled();
  });

  it('records an event the AI web raises itself as ignored, with no data, and alarms: hydromart-digital cannot send it', async () => {
    const { d, calls } = deps();
    const id = '11111111-1111-4111-8111-111111111111';
    const { raw, headers } = delivery(event({ event: 'ai.access_requested', eventId: `ai-access-request:${APP}`, data: { requesterAccountId: id, group: 'money' } }));
    await expect(receiveDelivery(raw, headers, d)).resolves.toBe(204);
    expect(calls.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ event: 'ai.access_requested', state: 'IGNORED', data: {} })],
      skipDuplicates: true,
    });
    expect(calls.forwardLater).not.toHaveBeenCalled();
    expect(calls.alarmLater).toHaveBeenCalledTimes(1);
  });
});
