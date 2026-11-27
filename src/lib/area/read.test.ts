import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

import { DEFAULT_ROW_LIMIT, getMarketRows } from './read';

const fake = () => {
  const findMany = vi.fn(async () => []);
  const db = { marketCurrent: { findUnique: vi.fn(async () => ({ datasetId: 'd' })) }, marketRow: { findMany } } as unknown as PrismaClient;
  return { db, findMany };
};

describe('getMarketRows', () => {
  it('caps a read at 5,000 rows unless the caller names a limit', async () => {
    const { db, findMany } = fake();
    await getMarketRows(db, { level: 'cell1km' });
    expect(DEFAULT_ROW_LIMIT).toBe(5000);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 5000 }));
    await getMarketRows(db, { level: 'cell1km', limit: 300_000 });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 300_000 }));
  });
});
