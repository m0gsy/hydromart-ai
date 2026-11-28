-- AI-11 (CS inbox): the client-made request id of a CS reply, so a double click on "Kirim" sends once.
-- Rollback: DROP INDEX "wa_messages_request_id_key"; ALTER TABLE "wa_messages" DROP COLUMN "request_id";
ALTER TABLE "wa_messages" ADD COLUMN "request_id" VARCHAR(64);

CREATE UNIQUE INDEX "wa_messages_request_id_key" ON "wa_messages"("conversation_id", "request_id") WHERE "request_id" IS NOT NULL;
