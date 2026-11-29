-- AI-27 (PR-C): a PROPOSAL summary belongs to the SENT quote it summarises and is deleted with it (the cascade), and the channel check admits the
-- two DM channels for the day an ingress exists (none today: only WA2 and WA3 are written). No new table, no data change.
-- The FK is (quote_id, legal_entity_id): a draft cannot point at another entity's quote (FK checks bypass RLS).
-- Rollback: ALTER TABLE "assist_drafts" DROP COLUMN "quote_id"; DROP INDEX "quotes_id_legal_entity_id_key"; and restore the check to ('WA2', 'WA3').
CREATE UNIQUE INDEX "quotes_id_legal_entity_id_key" ON "quotes"("id", "legal_entity_id");
ALTER TABLE "assist_drafts" ADD COLUMN "quote_id" UUID;
CREATE INDEX "assist_drafts_quote_id_idx" ON "assist_drafts"("quote_id");
ALTER TABLE "assist_drafts" ADD CONSTRAINT "assist_drafts_quote_id_fkey" FOREIGN KEY ("quote_id", "legal_entity_id") REFERENCES "quotes"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "assist_drafts" DROP CONSTRAINT "assist_drafts_channel_check";
ALTER TABLE "assist_drafts" ADD CONSTRAINT "assist_drafts_channel_check" CHECK ("channel" IN ('WA2', 'WA3', 'IG', 'FB'));
