-- AI-AK8b: new enum values: the lead source B2B_RISET (a business found in public business data).
-- Rollback: the values stay; no row uses either until a person or the board does.
ALTER TYPE "ProspectSource" ADD VALUE IF NOT EXISTS 'B2B_RISET';

-- The same migration adds a suggestion kind (rule 3: invite the lead in the rank-1 kecamatan to a face-to-face consultation).
-- Neither value is used in this transaction. Rollback: the values stay (Postgres cannot drop one).
ALTER TYPE "SuggestionKind" ADD VALUE IF NOT EXISTS 'INVITE_MEETING';
