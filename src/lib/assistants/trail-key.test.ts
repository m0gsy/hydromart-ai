import { describe, expect, it } from 'vitest';

import { checkAnswerTrailEntry } from '@/lib/answer-trail';

import { trailKey } from './trail-key';

describe('trailKey', () => {
  it('writes a metric id in the shape the answer trail takes', () => {
    expect(trailKey('U-04')).toBe('u04');
    expect(trailKey('L-07.prev')).toBe('l07.prev');
    const entry = { legalEntityIds: ['00000000-0000-4000-8000-0000000000e1'], actorId: '00000000-0000-4000-8000-0000000000a1', actorRole: 'FINANCE', outcome: 'ANSWERED' as const };
    expect(() => checkAnswerTrailEntry({ ...entry, metricKeys: ['u04', 'h02.prev', 'v01'], assistant: 'keuangan', intent: 'cash-cod' })).not.toThrow();
  });

  it('refuses anything that is not a metric id', () => {
    for (const bad of ['u04', 'U-4', 'berapa omzet Budi', 'U-04 081234567890']) expect(() => trailKey(bad)).toThrow();
  });
});
