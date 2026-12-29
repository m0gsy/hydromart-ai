import { afterEach, describe, expect, it, vi } from 'vitest';

import { switchCaption, SWITCH_CAPTION } from '@/app/tim-ai/questions';
import { offReason, RULE_AGENTS } from './feature';
import { opsLinks, mayViewOpsFlags, OPS_RULE } from './ops/view';

afterEach(() => vi.unstubAllEnvs());

describe('offReason', () => {
  it('names what is missing for every agent that needs something of the server, and nothing for the others', () => {
    vi.stubEnv('ADS_ENABLED', '');
    for (const id of ['iklan', 'cs-faq', 'sales-asisten', 'reputasi', ...RULE_AGENTS]) expect(offReason(id, {}), id).toMatch(/^[A-Z].*\.$/);
    for (const id of ['kepala-tim', 'keuangan', 'riset-pasar', 'konten']) expect(offReason(id, {}), id).toBeNull();
  });
  it('says that Reputasi waits for Google until its switch is set, then which part is missing', () => {
    expect(offReason('reputasi', {})).toContain('persetujuan Google');
    expect(offReason('reputasi', { GBP_ENABLED: 'true' })).toContain('belum lengkap');
    expect(offReason('reputasi', { GBP_ENABLED: 'true', GBP_CLIENT_ID: 'a', GBP_CLIENT_SECRET: 'b', GBP_REFRESH_TOKEN: 'c', GBP_ACCOUNT_ID: 'd' })).toBeNull();
  });
});

describe('the words around the switch', () => {
  it('says what stops for an agent without model calls, and the model sentence for the rest', () => {
    for (const id of RULE_AGENTS) expect(switchCaption(id), id).not.toBe(SWITCH_CAPTION);
    expect(switchCaption('konten')).toBe(SWITCH_CAPTION);
  });
});

describe('the flags of the depot agents', () => {
  it('are seen by the boss, head office, Direksi and SUPER_ADMIN only', () => {
    for (const role of ['FINANCE', 'HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN']) expect(mayViewOpsFlags(role, 'FINANCE')).toBe(true);
    for (const role of ['FINANCE', 'MARKETING', 'HR']) expect(mayViewOpsFlags(role, 'HEAD_OFFICE')).toBe(false);
  });
  it('each open one hydromart screen', () => {
    const at = (rule: string) => opsLinks(rule, 'https://hydromart-digital.com').map((l) => l.href.replace('https://hydromart-digital.com', ''));
    expect(Object.fromEntries(Object.keys(OPS_RULE).map((r) => [r, at(r)[0]]))).toEqual({
      STOCK_OUT: '/dashboard/inventory',
      STOCK_LOW: '/dashboard/inventory',
      WATER_TEST_FAILED: '/dashboard/quality',
      WATER_TEST_OVERDUE: '/dashboard/quality',
      WATER_NEVER_TESTED: '/dashboard/quality',
      HOLD_LONG: '/dashboard/quality',
      PERMIT_EXPIRED: '/dashboard/quality',
      PERMIT_EXPIRING: '/dashboard/quality',
      PERMITS_MISSING: '/dashboard/quality',
      FOLLOW_UP_OVERDUE: '/dashboard/visits',
      VISIT_OVERDUE: '/dashboard/visits',
      VISITS_NEVER: '/dashboard/visits',
      ATTENDANCE_LOW: '/hr/attendance',
    });
  });
});
