import { describe, expect, it } from 'vitest';
import { KNOWN_EVENTS, parseDelivery } from './contract';

const APP = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const envelope = (over: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11',
    event: 'franchise.application_submitted',
    occurredAt: '2026-11-23T02:15:00.000Z',
    eventId: `franchise.application_submitted:${APP}`,
    data: { city: 'Bekasi', province: 'Jawa Barat', applicationId: APP, ...data },
    ...over,
  });

describe('parseDelivery', () => {
  it('reads the contract example into exactly the payload n8n gets', () => {
    const parsed = parseDelivery(envelope({}, { extra: 'not forwarded' }));
    expect(parsed).toEqual({
      kind: 'known',
      envelope: {
        deliveryId: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11',
        event: 'franchise.application_submitted',
        occurredAt: new Date('2026-11-23T02:15:00.000Z'),
        eventId: `franchise.application_submitted:${APP}`,
      },
      payload: { applicationId: APP, city: 'Bekasi', province: 'Jawa Barat' },
    });
    expect(KNOWN_EVENTS).toEqual(['franchise.application_submitted']);
  });

  it('keeps city and province as typed, long ones included', () => {
    const city = 'K'.repeat(150);
    const parsed = parseDelivery(envelope({}, { city }));
    expect(parsed.kind === 'known' && parsed.payload.city).toBe(city);
  });

  it('ignores an event no workflow takes, and says it is unknown', () => {
    const parsed = parseDelivery(envelope({ event: 'delivery.delivered', eventId: 'delivery.delivered:1' }));
    expect(parsed).toMatchObject({ kind: 'ignored', unknownEvent: true, envelope: { eventId: 'delivery.delivered:1' } });
  });

  it('ignores a known event whose data breaks the contract, and says why', () => {
    const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
      [{}, { applicationId: 'nope' }, 'applicationId is not a UUID'],
      [{ eventId: 'franchise.application_submitted:9f1e2d4c-8b7a-4f60-9e21-5c4b3a291807' }, {}, 'eventId does not name the application'],
      [{}, { city: '  ' }, 'city is empty'],
      [{}, { province: 7 }, 'province is empty'],
    ];
    for (const [over, data, reason] of cases) {
      expect(parseDelivery(envelope(over, data))).toMatchObject({
        kind: 'ignored',
        unknownEvent: false,
        reason: `data breaks the contract: ${reason}`,
      });
    }
  });

  it('matches the application id whatever its case, and hands it on lower-cased', () => {
    const upper = APP.toUpperCase();
    const parsed = parseDelivery(envelope({ eventId: `franchise.application_submitted:${upper}` }, { applicationId: upper }));
    expect(parsed.kind === 'known' && parsed.payload.applicationId).toBe(APP);
  });

  it('calls anything that is not an envelope unusable, naming the field', () => {
    const cases: [string, string][] = [
      ['{', 'body is not JSON'],
      ['[]', 'body is not a JSON object'],
      [envelope({ id: 'x' }), 'id is not a UUID'],
      [envelope({ event: 'Franchise' }), 'event is not an event name'],
      [envelope({ eventId: '' }), 'eventId is missing or too long'],
      [envelope({ eventId: 'e'.repeat(201) }), 'eventId is missing or too long'],
      [envelope({ occurredAt: '23 Nov 2026' }), 'occurredAt is not a date-time'],
      [envelope({ occurredAt: '2026-13-45T99:00:00Z' }), 'occurredAt is not a date-time'],
      [envelope({ data: [] }), 'data is not an object'],
    ];
    for (const [body, reason] of cases) expect(parseDelivery(body)).toEqual({ kind: 'unusable', reason });
  });

  it('never resolves an event name through the prototype', () => {
    expect(parseDelivery(envelope({ event: 'constructor.x', eventId: 'constructor.x:1' }))).toMatchObject({
      kind: 'ignored',
      unknownEvent: true,
    });
  });
});
