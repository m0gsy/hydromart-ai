import { describe, expect, it } from 'vitest';
import { flagLinks, mayViewFlags } from './view';

describe('who sees the finance flags', () => {
  it('is finance, HQ, Direksi and SUPER_ADMIN, by role, and not every reader of the team', () => {
    for (const role of ['FINANCE', 'HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN']) expect(mayViewFlags(role), role).toBe(true);
    for (const role of ['MARKETING', 'DEPOT_MANAGER', 'finance', '']) expect(mayViewFlags(role), role).toBe(false);
  });
});

describe('where the figures behind a flag are seen', () => {
  const origin = 'https://web.example.test';
  it('links a cash shortfall to the settlements and the till cash screens', () => {
    expect(flagLinks('REPEATED_SHORTFALL', origin).map((l) => l.href)).toEqual(['https://web.example.test/dashboard/settlements', 'https://web.example.test/dashboard/cashbook']);
    expect(flagLinks('LARGE_SHORTFALL', origin)).toHaveLength(2);
  });
  it('links waiting payments to the payments screen, and an agent pace flag to nothing of the depots', () => {
    expect(flagLinks('PAYMENT_AGE_8_PLUS', origin).map((l) => l.href)).toEqual(['https://web.example.test/dashboard/payments']);
    expect(flagLinks('AGENT_SPEND_PACE', origin)).toEqual([]);
  });
});
