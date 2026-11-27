-- AI-14: which public-form leads waited past a first-contact limit, once per level (REMIND after 2
-- working hours, ESCALATE after 4). The sweep (src/lib/leads/sla.ts) reads the entities from
-- crm_report_entities() and then works inside each one, so no new function is needed.
-- Rollback (nothing else refers to it): DROP TABLE "lead_sla_marks"; DROP TYPE "LeadSlaLevel";

-- CreateEnum
CREATE TYPE "LeadSlaLevel" AS ENUM ('REMIND', 'ESCALATE');

-- CreateTable
CREATE TABLE "lead_sla_marks" (
    "prospect_id" UUID NOT NULL,
    "level" "LeadSlaLevel" NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "marked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_sla_marks_pkey" PRIMARY KEY ("prospect_id","level")
);

-- AddForeignKey
ALTER TABLE "lead_sla_marks" ADD CONSTRAINT "lead_sla_marks_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Isolation per legal entity, the policy of every CRM table (20261126100000_ai13a_crm).
ALTER TABLE "lead_sla_marks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lead_sla_marks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "lead_sla_marks_by_legal_entity" ON "lead_sla_marks"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
