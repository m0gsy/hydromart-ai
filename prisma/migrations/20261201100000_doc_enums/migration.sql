-- AI-24a: new enum values, in their own file (ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds it).
-- Rollback: DROP TYPE "DocKind", "QuoteStatus", "TemplateStatus"; (the HistoryKind values stay: Postgres cannot drop one).
ALTER TYPE "HistoryKind" ADD VALUE IF NOT EXISTS 'QUOTE';
ALTER TYPE "HistoryKind" ADD VALUE IF NOT EXISTS 'INVOICE';
ALTER TYPE "HistoryKind" ADD VALUE IF NOT EXISTS 'UPSELL';

CREATE TYPE "DocKind" AS ENUM ('QUOTE', 'PROPOSAL', 'UPSELL');
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'EXPIRED', 'WITHDRAWN');
CREATE TYPE "TemplateStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'RETIRED');
