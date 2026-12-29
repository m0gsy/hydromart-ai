import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const { processDue } = vi.hoisted(() => ({ processDue: vi.fn() }));
vi.mock('./meta', () => ({ processDue }));
vi.mock('./meta-config', () => ({ metaLeadsConfig: () => ({ ready: true, legalEntityId: '33333333-4444-4555-8666-777777777778' }) }));
vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn(async () => true) }));

import { sendAlarm } from '@/lib/alarm';
import { metaLeadsSweeper } from './meta-sweep';

const purge = vi.fn();
const db = { $queryRaw: purge } as unknown as PrismaClient;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

it('works the waiting leads every tick and purges the old ids every 6 hours', async () => {
  let now = 0;
  const tick = metaLeadsSweeper(db, () => now);
  await tick();
  now = 30_000;
  await tick();
  expect(processDue).toHaveBeenCalledTimes(2);
  expect(purge).toHaveBeenCalledOnce();
  now = 6 * 3_600_000;
  await tick();
  expect(purge).toHaveBeenCalledTimes(2);
});

it('alarms when the leads cannot be worked (the switch of Penerima Lead cannot be read), and still purges', async () => {
  processDue.mockRejectedValueOnce(new Error('down'));
  await metaLeadsSweeper(db)();
  expect(sendAlarm).toHaveBeenCalledOnce();
  expect(purge).toHaveBeenCalledOnce();
});
