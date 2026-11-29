-- AI-20c: the sha256 of the reply text we last sent to Google, so the next send of an edited reply can tell whether the
-- reply on Google is still ours and unchanged (an owner edit made on Google is never overwritten).
-- Rollback: ALTER TABLE gbp_replies DROP CONSTRAINT gbp_replies_last_posted_sha256, DROP COLUMN last_posted_sha256;
ALTER TABLE "gbp_replies" ADD COLUMN "last_posted_sha256" CHAR(64),
  ADD CONSTRAINT "gbp_replies_last_posted_sha256" CHECK ("last_posted_sha256" IS NULL OR "last_posted_sha256" ~ '^[0-9a-f]{64}$');
