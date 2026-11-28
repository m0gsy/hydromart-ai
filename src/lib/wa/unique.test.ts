import { describe, expect, it } from 'vitest';
import { isUnique } from './cs';

describe('isUnique', () => {
  it('matches only a unique violation on the named constraint', () => {
    expect(isUnique({ code: 'P2010', message: 'duplicate key value violates unique constraint "wa_messages_request_id_key" 23505' }, 'request_id')).toBe(true);
    expect(isUnique({ code: 'P2002', meta: { target: ['conversation_id', 'request_id'] } }, 'request_id')).toBe(true);
    expect(isUnique({ code: 'P2002', meta: { target: ['phone'] } }, 'request_id')).toBe(false);
    expect(isUnique(new Error('a unique thing went wrong'), 'request_id')).toBe(false);
    expect(isUnique({ code: '23505', message: 'unique request_id' }, 'wa_conversations_one_open')).toBe(false);
    expect(isUnique(null, 'request_id')).toBe(false);
  });
});
