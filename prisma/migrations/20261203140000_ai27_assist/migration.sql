-- AI-27 (PR-C): a PROPOSAL summary belongs to the SENT quote it summarises and is deleted with it (the cascade), and the channel check admits the
-- two DM channels for the day an ingress exists (none today: only WA2 and WA3 are written). No new table, no data change.
-- Rollback: ALTER TABLE "assist_drafts" DROP COLUMN "quote_id"; and restore the check to ('WA2', 'WA3').
ALTER TABLE "assist_drafts" ADD COLUMN "quote_id" UUID;
CREATE INDEX "assist_drafts_quote_id_idx" ON "assist_drafts"("quote_id");
ALTER TABLE "assist_drafts" ADD CONSTRAINT "assist_drafts_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "assist_drafts" DROP CONSTRAINT "assist_drafts_channel_check";
ALTER TABLE "assist_drafts" ADD CONSTRAINT "assist_drafts_channel_check" CHECK ("channel" IN ('WA2', 'WA3', 'IG', 'FB'));
