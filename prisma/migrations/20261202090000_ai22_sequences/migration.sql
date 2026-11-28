-- SA-5 (AI-22): the automatic WhatsApp sequences on number 3 (the Sales line). A run is one calon mitra's walk through
-- one sequence; the caps table is the per-sequence monthly cap and kill switch. Nothing reads or writes either until
-- WA3_ENABLED and SALES_SEQUENCES_ENABLED are both set, and no wa_sequence_caps row means nothing is sent (fail closed).
-- Adds no sequence or identity column, so no new GRANT is needed (a new table follows the owner's default privileges).
-- Rollback (nothing else refers to them): DROP TABLE "wa_sequence_runs"; DROP TABLE "wa_sequence_caps"; DROP TYPE "WaSequenceState"; DROP TYPE "WaSequence";

-- CreateEnum
CREATE TYPE "WaSequence" AS ENUM ('NUDGE', 'FOLLOWUP', 'PROPOSAL', 'REENGAGE');
CREATE TYPE "WaSequenceState" AS ENUM ('ACTIVE', 'DONE', 'STOPPED');

-- CreateTable
CREATE TABLE "wa_sequence_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "prospect_id" UUID,
    "sequence" "WaSequence" NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "state" "WaSequenceState" NOT NULL DEFAULT 'ACTIVE',
    "anchor_at" TIMESTAMPTZ(3) NOT NULL,
    "next_due_at" TIMESTAMPTZ(3) NOT NULL,
    "paused_until" TIMESTAMPTZ(3),
    "leased_until" TIMESTAMPTZ(3),
    "stop_reason" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "wa_sequence_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wa_sequence_caps" (
    "line" "WaLine" NOT NULL,
    "sequence" "WaSequence" NOT NULL,
    "monthly_messages" INTEGER NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_sequence_caps_pkey" PRIMARY KEY ("line", "sequence")
);

-- AddForeignKey: a run goes with its chat.
ALTER TABLE "wa_sequence_runs" ADD CONSTRAINT "wa_sequence_runs_conversation_id_legal_entity_id_fkey" FOREIGN KEY ("conversation_id", "legal_entity_id") REFERENCES "wa_conversations"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What Prisma cannot say.
-- One live run per chat and sequence (a second start of the same one is refused by the database, not by a read).
CREATE UNIQUE INDEX "wa_sequence_runs_one_active" ON "wa_sequence_runs"("conversation_id", "sequence") WHERE "state" = 'ACTIVE';
-- The tick reads what is due.
CREATE INDEX "wa_sequence_runs_due_idx" ON "wa_sequence_runs"("next_due_at") WHERE "state" = 'ACTIVE';
CREATE INDEX "wa_sequence_runs_conversation_idx" ON "wa_sequence_runs"("conversation_id");
ALTER TABLE "wa_sequence_runs" ADD CONSTRAINT "wa_sequence_runs_step_check" CHECK ("step" >= 0);
ALTER TABLE "wa_sequence_caps" ADD CONSTRAINT "wa_sequence_caps_messages_check" CHECK ("monthly_messages" >= 0);

-- Isolation per legal entity, the policy of every wa_* table (20261129110000_ai10_wa_core), FORCEd so that a query
-- outside withLegalEntities() sees and takes nothing. wa_sequence_caps is not entity scoped (like wa_caps: one row per line).
ALTER TABLE "wa_sequence_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wa_sequence_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "wa_sequence_runs_by_legal_entity" ON "wa_sequence_runs"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
