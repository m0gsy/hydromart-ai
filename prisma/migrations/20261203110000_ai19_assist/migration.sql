-- AI-19/27 (PR-A): the stores the assist drafts will use, and the two agent rows, NOT_BUILT.
-- Nothing reads or writes either table until PR-B/PR-C and the switches ASSIST_ENABLED + ASSIST_NOTICE_OK.
-- A new table follows the owner's default privileges, so no GRANT is needed (no sequence, no identity column).
-- No agent_spend_caps rows on purpose: no cap row = no spend; the owner sets both caps at the gate.
-- Rollback (nothing else refers to them): DELETE FROM "agents" WHERE "id" IN ('cs-faq', 'sales-asisten');
-- DROP TABLE "assist_suggestions"; DROP TABLE "assist_drafts"; DROP TYPE "AssistDraftKind".

-- CreateEnum
CREATE TYPE "AssistDraftKind" AS ENUM ('FAQ', 'REPLY', 'SUMMARY', 'QUALIFY', 'PROPOSAL');

-- CreateTable
CREATE TABLE "assist_drafts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "conversation_id" UUID,
    "kind" "AssistDraftKind" NOT NULL,
    "channel" VARCHAR(8) NOT NULL,
    "body" TEXT NOT NULL,
    "cited_claim_ids" JSONB NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "requested_by" UUID NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "discarded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assist_drafts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "assist_suggestions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "draft_id" UUID NOT NULL,
    "field" VARCHAR(40) NOT NULL,
    "value" VARCHAR(40) NOT NULL,
    "evidence_message_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assist_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assist_drafts_id_legal_entity_id_key" ON "assist_drafts"("id", "legal_entity_id");
CREATE INDEX "assist_drafts_legal_entity_id_created_at_idx" ON "assist_drafts"("legal_entity_id", "created_at");
CREATE INDEX "assist_drafts_conversation_id_idx" ON "assist_drafts"("conversation_id");
CREATE INDEX "assist_suggestions_draft_id_idx" ON "assist_suggestions"("draft_id");

-- A summary goes with its conversation, a suggestion with its draft; the (id, entity) pair means neither can cross entities.
ALTER TABLE "assist_drafts" ADD CONSTRAINT "assist_drafts_conversation_id_legal_entity_id_fkey" FOREIGN KEY ("conversation_id", "legal_entity_id") REFERENCES "wa_conversations"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assist_suggestions" ADD CONSTRAINT "assist_suggestions_draft_id_legal_entity_id_fkey" FOREIGN KEY ("draft_id", "legal_entity_id") REFERENCES "assist_drafts"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What Prisma cannot say: the channel is one of the closed set.
ALTER TABLE "assist_drafts" ADD CONSTRAINT "assist_drafts_channel_check" CHECK ("channel" IN ('WA2', 'WA3'));

-- Isolation per legal entity, the policy of every wa_* table, FORCEd so that a query outside withLegalEntities() sees and takes nothing.
ALTER TABLE "assist_drafts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assist_drafts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "assist_drafts_by_legal_entity" ON "assist_drafts"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
ALTER TABLE "assist_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assist_suggestions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "assist_suggestions_by_legal_entity" ON "assist_suggestions"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- The two agents, not built until PR-B / PR-C. Boss roles hold aiTeamRead at hydromart-digital (test/db/agents.db.test.ts).
INSERT INTO "agents" ("id", "name", "boss_role", "build", "sort_order", "description") VALUES
  ('cs-faq', 'Asisten CS', 'HEAD_OFFICE', 'NOT_BUILT', 13, 'Draf saran balasan untuk Customer Service, dari klaim yang disetujui. Manusia yang mengirim.'),
  ('sales-asisten', 'Asisten Sales', 'MARKETING', 'NOT_BUILT', 14, 'Draf balasan, ringkasan dan saran isian untuk Sales. Manusia yang mengirim.');
