-- AI-20b: a publication is claimed (POSTING, with the time) before Google is called and written after, so a crash
-- between the call and the write is visible and is never sent again on its own.
-- Rollback: UPDATE gbp_publications SET status = 'FAILED' WHERE status = 'POSTING'; ALTER TABLE gbp_publications
-- DROP COLUMN started_at; (an enum value cannot be dropped; POSTING stays unused.)
ALTER TYPE "GbpPublicationStatus" ADD VALUE 'POSTING';
ALTER TABLE "gbp_publications" ADD COLUMN "started_at" TIMESTAMPTZ(3);
