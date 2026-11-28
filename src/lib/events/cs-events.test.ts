import { describe, expect, it } from 'vitest';
import { KNOWN_EVENTS, parseDelivery } from './contract';

const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const wrap = (event: string, eventId: string, data: unknown) =>
  JSON.stringify({ id: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11', event, occurredAt: '2026-11-30T03:00:00Z', eventId, data });

describe('the CS events (AI-11)', () => {
  it('are known to the gate, one workflow each, and only this app raises them', () => {
    expect(KNOWN_EVENTS).toEqual(expect.arrayContaining(['ai.cs_handoff', 'ai.cs_overdue']));
    // A signed delivery from hydromart-digital must not be able to plant one.
    expect(parseDelivery(wrap('ai.cs_handoff', `ai-cs:${CHAT}`, { conversationId: CHAT, legalEntityId: ENTITY }), 'ingress').kind).not.toBe('known');
  });
  it('read a handoff: ids only, eventId = ai-cs:<id> with an optional :<n> for a reopened chat', () => {
    const ok = parseDelivery(wrap('ai.cs_handoff', `ai-cs:${CHAT}`, { conversationId: CHAT, legalEntityId: ENTITY, phone: '6281234567890', text: 'halo' }), 'internal');
    expect(ok.kind === 'known' && ok.payload).toEqual({ conversationId: CHAT, legalEntityId: ENTITY });
    expect(parseDelivery(wrap('ai.cs_handoff', `ai-cs:${CHAT}:2`, { conversationId: CHAT, legalEntityId: ENTITY }), 'internal').kind).toBe('known');
    for (const eventId of [`ai-cs:${CHAT}:x`, `ai-cs:${CHAT}:1234567`, 'ai-cs:other', `ai-cs-handoff:${CHAT}`]) {
      expect(parseDelivery(wrap('ai.cs_handoff', eventId, { conversationId: CHAT, legalEntityId: ENTITY }), 'internal').kind, eventId).not.toBe('known');
    }
    expect(parseDelivery(wrap('ai.cs_handoff', `ai-cs:${CHAT}`, { conversationId: 'nope', legalEntityId: ENTITY }), 'internal').kind).not.toBe('known');
  });
  it('read an overdue mark: the level is in the eventId and in the data, and they agree', () => {
    const ok = parseDelivery(wrap('ai.cs_overdue', `ai-cs-overdue:${CHAT}:REMIND`, { conversationId: CHAT, legalEntityId: ENTITY, level: 'REMIND' }), 'internal');
    expect(ok.kind === 'known' && ok.payload).toEqual({ conversationId: CHAT, legalEntityId: ENTITY, level: 'REMIND' });
    expect(parseDelivery(wrap('ai.cs_overdue', `ai-cs-overdue:${CHAT}:ESCALATE:3`, { conversationId: CHAT, legalEntityId: ENTITY, level: 'ESCALATE' }), 'internal').kind).toBe('known');
    expect(parseDelivery(wrap('ai.cs_overdue', `ai-cs-overdue:${CHAT}:REMIND`, { conversationId: CHAT, legalEntityId: ENTITY, level: 'ESCALATE' }), 'internal').kind).not.toBe('known');
    expect(parseDelivery(wrap('ai.cs_overdue', `ai-cs-overdue:${CHAT}:NEW`, { conversationId: CHAT, legalEntityId: ENTITY, level: 'NEW' }), 'internal').kind).not.toBe('known');
  });
});
