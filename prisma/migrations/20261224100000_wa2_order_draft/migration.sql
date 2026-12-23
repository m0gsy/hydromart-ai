-- AI-1 (WA ordering, plan v3): number 2's order draft lives on the conversation's menu session, one draft per chat.
-- Expand only (a pin rollback does not undo a migration): five nullable columns, nothing read by older code.
--   order_draft             the draft's steps (location, product, quantity, address, the last quote) and the ids of the
--                           messages that carry its personal data; after PLACED only {quoteId, orderNumber, method} stays.
--   order_draft_state       OPEN, PLACING (a pay tap claimed it), PLACED, CANCELLED, UNKNOWN (the place call failed: tap again).
--   order_quote_id          the summary's id: HD's idempotency key (wa:<quoteId>) and the claim's match.
--   order_draft_expires_at  15 minutes after the last step; the 6-hourly sweep empties an expired draft and its messages.
--   order_draft_claimed_at  the last pay-tap claim; a PLACING claim 180 s old may be taken again (HD writes nothing after
--                           claim + 120 s, placeBy).
-- The table's row-level policy (by legal entity) already covers new columns.
-- Rollback: ALTER TABLE "wa_menu_sessions" DROP COLUMN "order_draft", DROP COLUMN "order_draft_state", DROP COLUMN "order_quote_id",
-- DROP COLUMN "order_draft_expires_at", DROP COLUMN "order_draft_claimed_at";
ALTER TABLE "wa_menu_sessions"
  ADD COLUMN IF NOT EXISTS "order_draft" JSONB,
  ADD COLUMN IF NOT EXISTS "order_draft_state" TEXT,
  ADD COLUMN IF NOT EXISTS "order_quote_id" UUID,
  ADD COLUMN IF NOT EXISTS "order_draft_expires_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "order_draft_claimed_at" TIMESTAMPTZ(3);

ALTER TABLE "wa_menu_sessions" DROP CONSTRAINT IF EXISTS "wa_menu_sessions_order_draft_state_check";
ALTER TABLE "wa_menu_sessions" ADD CONSTRAINT "wa_menu_sessions_order_draft_state_check"
  CHECK ("order_draft_state" IN ('OPEN', 'PLACING', 'PLACED', 'CANCELLED', 'UNKNOWN'));
