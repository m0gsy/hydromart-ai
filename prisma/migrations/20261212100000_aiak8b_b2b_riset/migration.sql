-- AI-AK8b: a new lead source, B2B_RISET (a business found in public business data).
-- Rollback: the value stays (Postgres cannot drop one); no row uses it until a person picks it.
ALTER TYPE "ProspectSource" ADD VALUE IF NOT EXISTS 'B2B_RISET';
