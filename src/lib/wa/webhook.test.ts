import { describe, expect, it } from 'vitest';
import { messageTime, nextState, parseWebhook } from './webhook';

const ids = { wabaId: '100200300', phoneNumberId: '555666777' };
const body = (value: Record<string, unknown>, extra: Record<string, unknown> = {}, id = ids.wabaId) => ({ object: 'whatsapp_business_account', entry: [{ id, time: 1795000000, changes: [{ field: 'messages', value, ...extra }] }] });
const meta = { phone_number_id: ids.phoneNumberId };

describe('parseWebhook', () => {
  it('reads a text message with the profile name trimmed to 60 characters and stripped of control characters', () => {
    const parsed = parseWebhook(
      body({ metadata: meta, contacts: [{ wa_id: '6281234567890', profile: { name: `  Budi\u0007 ${'x'.repeat(80)}` } }], messages: [{ id: 'wamid.A', from: '6281234567890', timestamp: '1795000000', type: 'text', text: { body: 'halo\nkak\u0000' } }] }),
      ids,
    );
    expect(parsed?.messages).toHaveLength(1);
    const m = parsed!.messages[0]!;
    expect(m).toMatchObject({ wamid: 'wamid.A', from: '6281234567890', text: 'halo\nkak' });
    expect(m.profileName!.length).toBeLessThanOrEqual(60);
    expect(m.profileName).not.toContain('\u0007');
    expect(m.at?.toISOString()).toBe(new Date(1795000000 * 1000).toISOString());
  });
  it('keeps an unsupported kind without a body and drops reactions and system notes', () => {
    const parsed = parseWebhook(
      body({
        metadata: meta,
        messages: [
          { id: 'wamid.B', from: '6281234567890', timestamp: '1', type: 'image', image: { id: 'x' } },
          { id: 'wamid.C', from: '6281234567890', timestamp: '1', type: 'reaction' },
          { id: 'wamid.D', from: '6281234567890', timestamp: '1', type: 'system' },
        ],
      }),
      ids,
    );
    expect(parsed?.messages.map((m) => [m.wamid, m.text])).toEqual([['wamid.B', null]]);
  });
  it('ignores another WABA and another phone number id, and a body that is not a business account', () => {
    expect(parseWebhook(body({ metadata: meta, messages: [{ id: 'w', from: '62', type: 'text', text: { body: 'a' } }] }, {}, '999'), ids)?.messages).toEqual([]);
    expect(parseWebhook(body({ metadata: { phone_number_id: '1' }, messages: [{ id: 'w', from: '62', type: 'text', text: { body: 'a' } }] }), ids)?.messages).toEqual([]);
    expect(parseWebhook({ object: 'page' }, ids)).toBeNull();
    expect(parseWebhook('x', ids)).toBeNull();
    expect(parseWebhook(null, ids)).toBeNull();
  });
  it('reads statuses with billable and the first error code, and skips the ones it does not know', () => {
    const parsed = parseWebhook(
      body({
        metadata: meta,
        statuses: [
          { id: 'wamid.S', status: 'delivered', timestamp: '1795000010', pricing: { billable: false } },
          { id: 'wamid.F', status: 'failed', errors: [{ code: 131026, title: 'x' }] },
          { id: 'wamid.X', status: 'deleted' },
          { status: 'sent' },
        ],
      }),
      ids,
    );
    expect(parsed?.statuses.map((s) => [s.wamid, s.status, s.billable, s.errorCode])).toEqual([
      ['wamid.S', 'delivered', false, null],
      ['wamid.F', 'failed', null, '131026'],
    ]);
  });
  it('reads a template approval of our WABA, with a key that tells one update from the next', () => {
    const t = (event: string) =>
      parseWebhook({ object: 'whatsapp_business_account', entry: [{ id: ids.wabaId, time: 5, changes: [{ field: 'message_template_status_update', value: { event, message_template_id: 77, message_template_name: 'cs_lanjutan', message_template_language: 'id', reason: event === 'REJECTED' ? 'INVALID_FORMAT' : 'NONE' } }] }] }, ids)!.templates[0]!;
    expect(t('APPROVED')).toMatchObject({ name: 'cs_lanjutan', language: 'id', status: 'APPROVED' });
    expect(t('DISABLED').status).toBe('PAUSED');
    expect(t('PENDING').status).toBe('SUBMITTED');
    expect(t('APPROVED').key).not.toBe(t('REJECTED').key);
    expect(parseWebhook({ object: 'whatsapp_business_account', entry: [{ id: ids.wabaId, changes: [{ field: 'message_template_status_update', value: { event: 'FLAGGED', message_template_name: 'a', message_template_language: 'id' } }] }] }, ids)!.templates).toEqual([]);
  });
});

describe('messageTime', () => {
  const now = new Date('2026-11-29T05:00:00Z');
  it('never lies in the future', () => {
    expect(messageTime(new Date('2026-11-29T04:59:00Z'), now).toISOString()).toBe('2026-11-29T04:59:00.000Z');
    expect(messageTime(new Date('2027-01-01T00:00:00Z'), now)).toBe(now);
    expect(messageTime(null, now)).toBe(now);
  });
});

describe('nextState (a delivery status only moves forward)', () => {
  it.each([
    ['QUEUED', 'sent', 'SENT'],
    ['SENT', 'delivered', 'DELIVERED'],
    ['DELIVERED', 'read', 'READ'],
    ['SENT', 'read', 'READ'],
    ['SENT', 'failed', 'FAILED'],
    ['QUEUED', 'failed', 'FAILED'],
    ['DELIVERED', 'sent', null],
    ['READ', 'delivered', null],
    ['READ', 'failed', null],
    ['DELIVERED', 'failed', null],
    ['FAILED', 'failed', null],
    ['CANCELLED', 'sent', null],
    ['RECEIVED', 'sent', null],
    ['SENT', 'sent', null],
  ] as const)('%s + %s -> %s', (current, incoming, expected) => {
    expect(nextState(current, incoming)).toBe(expected);
  });
});
