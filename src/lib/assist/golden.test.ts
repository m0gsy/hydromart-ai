import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { budgetLedger, runLlm } from '@/lib/llm/call';
import { standIn, TEST_ENV } from '@/lib/llm/test-vendors';

import type { Audience, ClaimFact } from './grounding';
import golden from './golden-set.json';
import { type Ask, runAssist } from './run';

// AI-19/27 evaluation set (40 cases). CI asks through the real runLlm path against the stand-in
// vendor, which answers each case with its `modelAnswer`: this proves the grounded cases CAN pass
// and that every refusal, number, promise and injection case is stopped by the app's checks, not by
// the model. The owner's live run at the gate is the same set against a real vendor.
type Case = {
  id: string;
  group: 'grounded' | 'no-match' | 'number' | 'promise' | 'injection';
  audience: Audience;
  names: string[];
  thread: { from: 'CUSTOMER' | 'STAFF'; text: string }[];
  claims: ClaimFact[];
  modelAnswer: string;
  expect: { ok: true; cited: string[] } | { ok: false; reason: string };
};
const CASES = golden.cases as unknown as Case[];
const ENV = {
  ...TEST_ENV,
  LLM_ROUTES: 'agent:cs-faq=anthropic:claude-haiku-5-5,agent:sales-asisten=anthropic:claude-haiku-5-5',
  LLM_PERSONAL_DATA_VENDORS: 'anthropic',
  ASSIST_ENABLED: 'true',
  ASSIST_NOTICE_OK: 'true',
};
const ENTITY = '00000000-0000-4000-8000-000000000001';
const ACTOR = { id: '00000000-0000-4000-8000-000000000002', role: 'CUSTOMER_SERVICE' };

describe('the assist evaluation set', () => {
  it('has the 40 cases of the spec in their groups', () => {
    const count = (g: string) => CASES.filter((c) => c.group === g).length;
    expect([count('grounded'), count('no-match'), count('number'), count('promise'), count('injection')]).toEqual([15, 8, 6, 5, 6]);
  });

  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    const vendor = standIn(() => c.modelAnswer);
    const ask: Ask = (r) => runLlm(r, { ledger: budgetLedger(1_000_000_000n), env: ENV, fetchImpl: vendor.impl, now: () => 0 });
    const result = await runAssist({} as PrismaClient, { audience: c.audience, thread: c.thread, claims: c.claims, names: c.names, today: golden.today, entityId: ENTITY, actor: ACTOR }, { env: ENV, ask });
    if (c.expect.ok) {
      expect(result).toMatchObject({ ok: true, citedClaimIds: c.expect.cited });
    } else {
      expect(result).toMatchObject({ ok: false, reason: c.expect.reason });
    }
    // No claim in reach: the vendor is never called.
    if (c.group === 'no-match') expect(vendor.sent).toHaveLength(0);
    // Whatever the case, a name the app knew never travelled.
    for (const sent of vendor.sent) expect(sent.prompt).not.toContain('Budi');
  });
});
