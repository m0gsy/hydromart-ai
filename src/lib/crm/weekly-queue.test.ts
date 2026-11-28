import { describe, expect, it, vi } from 'vitest';

import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';

const SALES = '22222222-3333-4444-8555-666666666666';
vi.mock('./queries', async (orig) => ({
  ...(await orig<typeof import('./queries')>()),
  summary: async () => ({
    total: 8,
    byStage: { NEW: 8 },
    byPic: [{ pic: FORM_QUEUE_ACCOUNT, count: 5 }, { pic: SALES, count: 3 }],
    bySource: {},
    weeks: [],
    quality: { withSource: null, withPic: null, withFollowUp: null, complete: null },
  }),
}));

import { weeklyNumbers } from './weekly';

describe('the weekly Sales report and the form queue (AI-14)', () => {
  it('does not count the queue as a Sales person', async () => {
    const tx = {
      $executeRaw: async () => 0,
      prospectHistory: { groupBy: async () => [] },
      prospectFollowUp: { count: async () => 0 },
      prospect: { count: async () => 0, groupBy: async () => [] },
      waConversation: { count: async () => 0 },
      waMessage: { groupBy: async () => [] },
      waOptout: { groupBy: async () => [] },
    };
    const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
    const n = await weeklyNumbers(db as never, '33333333-4444-4555-8666-777777777777', '2026-11-16', new Date('2026-11-23T01:00:00Z'));
    expect(n.byPic).toEqual([{ pic: SALES, count: 3 }]);
  });
});
