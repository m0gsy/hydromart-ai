-- AK-7a: the new status value, in its own file (ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds it).
ALTER TYPE "ContentStatus" ADD VALUE IF NOT EXISTS 'REVISI';
ALTER TYPE "AdStatus" ADD VALUE IF NOT EXISTS 'REVISI';
