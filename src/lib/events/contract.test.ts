import { describe, expect, it } from 'vitest';
import { ALSO_HANDLED_IN_APP, KNOWN_EVENTS, parseDelivery } from './contract';

const ZWSP = String.fromCodePoint(0x200b);
const RLO = String.fromCodePoint(0x202e);
const ASTRAL = String.fromCodePoint(0x1f600);
const LF = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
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
    expect(KNOWN_EVENTS).toEqual(['franchise.application_submitted', 'ai.access_requested', 'ai.lead_submitted', 'ai.lead_overdue', 'ai.cs_handoff', 'ai.cs_overdue', 'ai.agent_notice', 'depot.quality_hold_changed']); // the three HD-17 events have no workflow
  });

  it('cleans city and province as the notification route does, and cuts them to 100 characters', () => {
    const long = parseDelivery(envelope({}, { city: 'K'.repeat(150) }));
    expect(long.kind === 'known' && long.payload.city).toBe('K'.repeat(100));
    const messy = parseDelivery(
      envelope({}, { city: ` Kota${ZWSP}${LF}  Bekasi${TAB}`, province: `Jawa${RLO}Barat` }),
    );
    expect(messy.kind === 'known' && messy.payload).toMatchObject({ city: 'Kota Bekasi', province: 'JawaBarat' });
    // Counted by character, never splitting one: 99 letters and an astral character make 100.
    const wide = parseDelivery(envelope({}, { city: `${'a'.repeat(99)}${ASTRAL}x` }));
    expect(wide.kind === 'known' && Array.from(wide.payload.city!)).toHaveLength(100);
  });

  it('ignores an event no workflow takes, and says it is unknown', () => {
    const parsed = parseDelivery(envelope({ event: 'delivery.delivered', eventId: 'delivery.delivered:1' }));
    expect(parsed).toMatchObject({ kind: 'ignored', unknownEvent: true, envelope: { eventId: 'delivery.delivered:1' } });
  });

  it('ignores a known event whose data breaks the contract, and says why', () => {
    const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
      [{}, { applicationId: 'nope' }, 'applicationId is not a UUID'],
      [{ eventId: 'franchise.application_submitted:9f1e2d4c-8b7a-4f60-9e21-5c4b3a291807' }, {}, 'eventId does not name the application'],
      [{}, { city: '  ' }, 'city has nothing visible'],
      [{}, { city: `${ZWSP}${ZWSP}` }, 'city has nothing visible'],
      [{}, { province: 7 }, 'province has nothing visible'],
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

  it('reads an access request into ids only, and refuses what the hydromart route would', () => {
    const REQ = '11111111-1111-4111-8111-111111111111';
    const ENT = '22222222-2222-4222-8222-222222222222';
    const ask = (data: Record<string, unknown>, eventId = `ai-access-request:${APP}`) =>
      parseDelivery(envelope({ event: 'ai.access_requested', eventId }, { city: undefined, province: undefined, applicationId: undefined, ...data }), 'internal');
    expect(ask({ requesterAccountId: REQ.toUpperCase(), group: 'money', reason: 'never forwarded' })).toMatchObject({
      kind: 'known',
      payload: { requesterAccountId: REQ, group: 'money' },
    });
    expect(ask({ requesterAccountId: REQ, legalEntityIds: [ENT] })).toMatchObject({ kind: 'known', payload: { requesterAccountId: REQ, legalEntityIds: [ENT] } });
    for (const [data, eventId] of [
      [{ requesterAccountId: 'staff-1', group: 'money' }, undefined],
      [{ requesterAccountId: '11111111-1111-1111-8111-111111111111', group: 'money' }, undefined], // not a v4 uuid
      [{ requesterAccountId: REQ }, undefined],
      [{ requesterAccountId: REQ, group: 'omzet' }, undefined],
      [{ requesterAccountId: REQ, legalEntityIds: [ENT, ENT] }, undefined],
      [{ requesterAccountId: REQ, legalEntityIds: ['x'] }, undefined],
      [{ requesterAccountId: REQ, group: 'money' }, 'ai-access-request:not-a-uuid'],
    ] as const) {
      expect(ask({ ...data }, eventId)).toMatchObject({ kind: 'ignored', unknownEvent: false });
    }
  });

  it('never takes an internal-only event from the signed ingress', () => {
    const body = envelope({ event: 'ai.access_requested', eventId: `ai-access-request:${APP}` }, { requesterAccountId: '11111111-1111-4111-8111-111111111111', group: 'money' });
    expect(parseDelivery(body)).toMatchObject({ kind: 'ignored', unknownEvent: false });
    expect(parseDelivery(body, 'ingress')).toMatchObject({ kind: 'ignored' });
    expect(parseDelivery(body, 'internal')).toMatchObject({ kind: 'known' });
  });
});

// HD-17 part B: three events read exactly per events.openapi.json, recorded and never forwarded.
describe('depot.onboarded (handled in the app)', () => {
  const DEPOT = '5b5b5b5b-5b5b-4b5b-8b5b-5b5b5b5b5b5b';
  const PROSPECT = '6c6c6c6c-6c6c-4c6c-8c6c-6c6c6c6c6c6c';
  const body = (data: Record<string, unknown> = {}, eventId = `depot.onboarded:${DEPOT}`) =>
    envelope({ event: 'depot.onboarded', eventId }, { applicationId: undefined, city: undefined, province: undefined, depotId: DEPOT, depotCode: 'HM-014', prospectId: PROSPECT, legacyApplicationId: null, occurredAt: '2026-11-26T03:00:00.000Z', ...data });
  it('reads the contract example into ids and the code, for the app to handle, with no workflow', () => {
    expect(parseDelivery(body())).toMatchObject({ kind: 'handled', payload: { depotId: DEPOT, depotCode: 'HM-014', prospectId: PROSPECT, occurredAt: '2026-11-26T03:00:00.000Z' } });
    expect(KNOWN_EVENTS).not.toContain('depot.onboarded');
    expect(parseDelivery(body({ legacyApplicationId: PROSPECT }))).toMatchObject({ kind: 'handled' });
  });
  it.each([
    ['a depot id that is not a UUID', { depotId: 'x' }],
    ['a prospect id that is not a UUID', { prospectId: 'x' }],
    ['an uppercase id', { prospectId: PROSPECT.toUpperCase() }],
    ['a legacy id that is not a UUID', { legacyApplicationId: 'x' }],
    ['a code with spaces', { depotCode: 'HM 014' }],
    ['a code that is too long', { depotCode: 'H'.repeat(41) }],
    ['no code', { depotCode: undefined }],
    ['a time that is not a date-time', { occurredAt: 'yesterday' }],
  ])('refuses %s', (_name, data) => {
    expect(parseDelivery(body(data as Record<string, unknown>))).toMatchObject({ kind: 'ignored', unknownEvent: false });
  });
  it.each([
    '2026-02-30T03:00:00.000Z',
    '2026-13-01T03:00:00.000Z',
    '2026-11-31T03:00:00Z',
    '2026-11-26T24:00:00.000Z',
    '2026-11-26T03:60:00.000Z',
    '2026-11-26T03:00:60.000Z',
    '2026-11-26T03:00:00+24:00',
    '2026-11-26T03:00:00+07:60',
  ])('refuses an occurredAt that is not a real instant: %s', (occurredAt) => {
    expect(parseDelivery(body({ occurredAt }))).toMatchObject({ kind: 'ignored', unknownEvent: false });
  });
  it.each(['+15:59', '-15:59', '+00:00', '+07:00'])('takes the offset %s, which Postgres takes', (offset) => {
    expect(parseDelivery(body({ occurredAt: `2026-11-26T03:00:00${offset}` }))).toMatchObject({ kind: 'handled' });
  });
  it.each(['+16:00', '-16:00', '+23:59', '-24:00'])('refuses the offset %s, which Postgres does not take', (offset) => {
    expect(parseDelivery(body({ occurredAt: `2026-11-26T03:00:00${offset}` }))).toMatchObject({ kind: 'ignored', unknownEvent: false });
  });
  it('takes a leap day and an offset', () => {
    expect(parseDelivery(body({ occurredAt: '2028-02-29T03:00:00+07:00' }))).toMatchObject({ kind: 'handled' });
    expect(parseDelivery(body({ occurredAt: '2026-12-31T23:59:59.999Z' }))).toMatchObject({ kind: 'handled' });
  });
  it('calls an envelope with an impossible time unusable', () => {
    expect(parseDelivery(body({}), 'ingress')).toMatchObject({ kind: 'handled' });
    expect(parseDelivery(envelope({ event: 'depot.onboarded', occurredAt: '2026-02-30T03:00:00.000Z' }))).toEqual({ kind: 'unusable', reason: 'occurredAt is not a date-time' });
  });
  it('refuses an event id that does not name the depot', () => {
    expect(parseDelivery(body({}, `depot.onboarded:${PROSPECT}`))).toMatchObject({ kind: 'ignored', unknownEvent: false });
  });
});

describe('order and stock events (record only)', () => {
  const ORDER = '5b2f6c1e-4d3a-4e8b-a7c5-1f0e2d3c4b5a';
  const DEPOT = '9a1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
  const ITEM = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
  const TRANSITION = '2d3e4f50-6b7c-4d8e-9f0a-1b2c3d4e5f60';
  const AT = '2026-11-25T03:00:00.000Z';
  const make = (event: string, eventId: string, data: Record<string, unknown>) =>
    JSON.stringify({ id: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11', event, occurredAt: AT, eventId, data });
  const created = (data: Record<string, unknown> = {}, eventId = `order.created:${ORDER}`) =>
    make('order.created', eventId, { orderId: ORDER, depotId: DEPOT, channel: 'ONLINE', status: 'CREATED', occurredAt: AT, ...data });
  const changed = (data: Record<string, unknown> = {}, eventId = `order.status_changed:${ORDER}:${TRANSITION}`) =>
    make('order.status_changed', eventId, { orderId: ORDER, depotId: null, channel: 'WALK_IN', status: 'COMPLETED', from: 'DELIVERED', to: 'COMPLETED', occurredAt: AT, ...data });
  const stock = (data: Record<string, unknown> = {}, eventId = `stock.low:${DEPOT}:${ITEM}:2026-11-25`) =>
    make('stock.low', eventId, { depotId: DEPOT, itemId: ITEM, itemType: 'GALON', productId: null, onHand: 3, reorderPoint: 10, unit: 'pcs', occurredAt: AT, ...data });

  const recorded = { kind: 'ignored', unknownEvent: true, reason: 'no workflow takes this event yet' };

  it('accepts the contract examples, records them, and has no workflow take them', () => {
    expect(parseDelivery(created())).toMatchObject(recorded);
    expect(parseDelivery(created({ depotId: null, status: 'SOME_FUTURE_STATUS' }))).toMatchObject(recorded);
    expect(parseDelivery(changed())).toMatchObject(recorded);
    // out of order: a "to" that no state machine would reach from "from" is still valid
    expect(parseDelivery(changed({ status: 'CREATED', from: 'COMPLETED', to: 'CREATED' }))).toMatchObject(recorded);
    expect(parseDelivery(stock())).toMatchObject(recorded);
    expect(parseDelivery(stock({ productId: ORDER }))).toMatchObject(recorded);
    expect(KNOWN_EVENTS).not.toContain('order.created');
    expect(KNOWN_EVENTS).not.toContain('stock.low');
  });

  it('refuses data or an eventId that breaks the contract, as an alarm-worthy ignore', () => {
    const cases: [string, string][] = [
      [created({ orderId: 'x' }), 'orderId is not a UUID'],
      [created({ depotId: 'x' }), 'depotId is not a UUID or null'],
      [created({ channel: 'POS' }), 'channel is not ONLINE or WALK_IN'],
      [created({ occurredAt: 'yesterday' }), 'occurredAt is not a date-time'],
      [created({ status: 7 }), 'status is not a status'],
      [created({}, `order.created:${DEPOT}`), 'eventId does not name the order'],
      [changed({}, `order.status_changed:${ORDER}:${TRANSITION.toUpperCase()}`), 'eventId does not name the order and its transition'],
      [changed({}, `order.status_changed:${ORDER}`), 'eventId does not name the order and its transition'],
      [changed({}, `order.status_changed:${DEPOT}:${TRANSITION}`), 'eventId does not name the order and its transition'],
      [changed({ from: '' }), 'from, to or status is not a status'],
      [changed({ status: 'CANCELLED' }), 'status is not the same as to'],
      [stock({ depotId: ORDER }), 'eventId does not name the depot and the item'],
      [stock({}, `stock.low:${DEPOT}:${ITEM}:2026-13-45`), 'eventId date is not a calendar date'],
      [stock({}, `stock.low:${DEPOT}:${ITEM}`), 'eventId does not name the depot and the item'],
      [stock({ productId: 'x' }), 'productId is not a UUID or null'],
      [stock({ onHand: 1.5 }), 'onHand is not an integer'],
      [stock({ reorderPoint: 0 }), 'reorderPoint is not an integer of at least 1'],
      [stock({ unit: 5 }), 'unit is not text'],
      [created({ orderId: ORDER.toUpperCase() }, `order.created:${ORDER.toUpperCase()}`), 'orderId is not a UUID'],
      [created({}, `order.created:${ORDER.toUpperCase()}`), 'eventId does not name the order'],
      [stock({}, `stock.low:${DEPOT.toUpperCase()}:${ITEM}:2026-11-25`), 'eventId does not name the depot and the item'],
    ];
    for (const [body, reason] of cases) {
      expect(parseDelivery(body)).toMatchObject({ kind: 'ignored', unknownEvent: false, reason: `data breaks the contract: ${reason}` });
    }
  });
});

describe('depot.quality_hold_changed (handled in the app and forwarded)', () => {
  const HOLD = '00000000-0000-4000-8000-0000000000a1';
  const DEPOT = '00000000-0000-4000-8000-0000000000d1';
  const body = (data: Record<string, unknown> = {}, eventId = `depot.quality_hold_changed:${HOLD}:ACTIVE`) =>
    envelope({ event: 'depot.quality_hold_changed', eventId }, { applicationId: undefined, city: undefined, province: undefined, depotId: DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T03:10:00.000Z', ...data });
  it('reads the contract example into exactly its three fields, for n8n, and is applied in the app too', () => {
    expect(parseDelivery(body())).toMatchObject({ kind: 'known', payload: { depotId: DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T03:10:00.000Z' } });
    expect(KNOWN_EVENTS).toContain('depot.quality_hold_changed');
    expect(ALSO_HANDLED_IN_APP).toContain('depot.quality_hold_changed');
    expect(parseDelivery(body({ status: 'ENDED' }, `depot.quality_hold_changed:${HOLD}:ENDED`))).toMatchObject({ kind: 'known' });
  });
  it.each([
    ['a depot id that is not a UUID', { depotId: 'x' }],
    ['an uppercase depot id', { depotId: DEPOT.toUpperCase() }],
    ['a null depot id', { depotId: null }],
    ['another status', { status: 'PAUSED' }],
    ['a time that is not a date-time', { changedAt: 'yesterday' }],
    ['a day that does not exist', { changedAt: '2026-02-30T03:10:00.000Z' }],
    ['no time', { changedAt: undefined }],
  ])('refuses %s', (_name, data) => {
    expect(parseDelivery(body(data as Record<string, unknown>))).toMatchObject({ kind: 'ignored', unknownEvent: false });
  });
  it('refuses an eventId that does not name the same status', () => {
    expect(parseDelivery(body({}, `depot.quality_hold_changed:${HOLD}:ENDED`))).toMatchObject({ kind: 'ignored', unknownEvent: false });
    expect(parseDelivery(body({}, `depot.quality_hold_changed:${DEPOT}`))).toMatchObject({ kind: 'ignored', unknownEvent: false });
  });
});
