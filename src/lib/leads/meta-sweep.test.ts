import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const { processDue } = vi.hoisted(() => ({ processDue: vi.fn() }));
vi.mock('./meta', () => ({ processDue }));
vi.mock('./meta-config', () => ({ metaLeadsConfig: () => ({ ready: true, legalEntityId: '33333333-4444-4555-8666-777777777778' }) }));
vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn(async () => true) }));

import { sendAlarm } from '@/lib/alarm';
import { metaLeadsSweeper } from './meta-sweep';

const count = vi.fn();
const purge = vi.fn();
const db = { killSwitch: { count }, $queryRaw: purge } as unknown as PrismaClient;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

it('fetches the waiting leads, and leaves them waiting while Penerima Lead is stopped; the purge goes on', async () => {
  count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
  await metaLeadsSweeper(db)();
  expect(processDue).toHaveBeenCalledOnce();
  await metaLeadsSweeper(db)();
  expect(processDue).toHaveBeenCalledOnce();
  expect(count.mock.calls[1]![0]).toEqual({ where: { scope: 'agent:penerima-lead', engaged: true } });
  expect(purge).toHaveBeenCalledTimes(2);
});

it('fetches nothing and alarms when the switch cannot be read', async () => {
  count.mockRejectedValue(new Error('down'));
  await metaLeadsSweeper(db)();
  expect(processDue).not.toHaveBeenCalled();
  expect(sendAlarm).toHaveBeenCalledOnce();
});
