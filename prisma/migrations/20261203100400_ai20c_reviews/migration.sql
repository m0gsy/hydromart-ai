-- AI-20c: a reply is claimed (POSTING, with the time) before Google is called and written after, as a publication is,
-- so a crash between the call and the write is visible and a reply is never sent twice on its own. first_posted_at
-- is kept when a posted reply is edited back to DRAFT (reply speed and "answered" read it); error_code names why a
-- reply FAILED (a code, never Google's text).
-- Rollback: UPDATE gbp_replies SET status = 'FAILED' WHERE status = 'POSTING'; ALTER TABLE gbp_replies DROP COLUMN
-- started_at, DROP COLUMN first_posted_at, DROP COLUMN error_code; (an enum value cannot be dropped.)
ALTER TYPE "GbpReplyStatus" ADD VALUE 'POSTING';
ALTER TABLE "gbp_replies" ADD COLUMN "started_at" TIMESTAMPTZ(3),
  ADD COLUMN "first_posted_at" TIMESTAMPTZ(3),
  ADD COLUMN "error_code" TEXT,
  ADD CONSTRAINT "gbp_replies_error_code" CHECK ("error_code" IS NULL OR "error_code" ~ '^[A-Z0-9_]{1,40}$');
