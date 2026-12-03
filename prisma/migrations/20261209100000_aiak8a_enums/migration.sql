-- AI-AK8a: a new HistoryKind value, in its own file (ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds it).
-- Rollback: the value stays (Postgres cannot drop one); see the next migration for the table.
ALTER TYPE "HistoryKind" ADD VALUE IF NOT EXISTS 'SUGGESTION';
