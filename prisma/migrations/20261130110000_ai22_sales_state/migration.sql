-- SA-2 (WhatsApp number 3, the Sales line): where a calon mitra is in the fixed qualification flow.
-- One row per conversation; it holds the answers until the prospect exists, then only the pointer.
-- Nothing reads or writes it until WA3_ENABLED is set. Adds no sequence or identity column, so no
-- new GRANT is needed (a new table follows the owner's default privileges, as wa_menu_sessions does).
-- Rollback (nothing else refers to it): DROP TABLE "wa_sales_state";

-- CreateTable
CREATE TABLE "wa_sales_state" (
    "conversation_id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "step" TEXT NOT NULL DEFAULT 'NEW',
    "strikes" INTEGER NOT NULL DEFAULT 0,
    "name" VARCHAR(120),
    "city" VARCHAR(80),
    "capital_range" "CapitalRange",
    "location_ownership" "LocationOwnership",
    "start_plan" "StartPlan",
    "consent_data_at" TIMESTAMPTZ(3),
    "consent_marketing_at" TIMESTAMPTZ(3),
    "prospect_id" UUID,
    "automation_paused" BOOLEAN NOT NULL DEFAULT false,
    "last_ref" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_sales_state_pkey" PRIMARY KEY ("conversation_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wa_sales_state_conversation_id_legal_entity_id_key" ON "wa_sales_state"("conversation_id", "legal_entity_id");

-- AddForeignKey
ALTER TABLE "wa_sales_state" ADD CONSTRAINT "wa_sales_state_conversation_id_legal_entity_id_fkey" FOREIGN KEY ("conversation_id", "legal_entity_id") REFERENCES "wa_conversations"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What Prisma cannot say.
-- The sweep reads what has no prospect yet (finishing a crashed hand-over, deleting an abandoned chat).
CREATE INDEX "wa_sales_state_open_idx" ON "wa_sales_state"("updated_at") WHERE "prospect_id" IS NULL;

-- Isolation per legal entity, the policy of every wa_* table (20261129110000_ai10_wa_core), FORCEd so
-- that a query outside withLegalEntities() sees and takes nothing.
ALTER TABLE "wa_sales_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wa_sales_state" FORCE ROW LEVEL SECURITY;
CREATE POLICY "wa_sales_state_by_legal_entity" ON "wa_sales_state"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
