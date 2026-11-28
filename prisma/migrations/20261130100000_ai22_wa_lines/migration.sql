-- SA-1: WhatsApp lines. A line is a number: CS = number 2, SALES = number 3. Caps, counters and
-- templates are the only wa_* tables that are not scoped to a legal entity, so they get the line;
-- every existing row becomes CS (number 2 is unchanged). Adds no sequence or identity column, so no
-- new GRANT is needed (new columns follow the table grants).
-- Rollback: ALTER TABLE wa_messages DROP COLUMN params, DROP COLUMN sequence; drop the line
-- columns again after restoring the old keys (only valid while no SALES row exists); DROP TYPE "WaLine".
CREATE TYPE "WaLine" AS ENUM ('CS', 'SALES');

ALTER TABLE "wa_caps" ADD COLUMN "line" "WaLine" NOT NULL DEFAULT 'CS';
ALTER TABLE "wa_caps" DROP CONSTRAINT "wa_caps_pkey", ADD CONSTRAINT "wa_caps_pkey" PRIMARY KEY ("line", "category");

ALTER TABLE "wa_cost_counters" ADD COLUMN "line" "WaLine" NOT NULL DEFAULT 'CS';
ALTER TABLE "wa_cost_counters" DROP CONSTRAINT "wa_cost_counters_pkey", ADD CONSTRAINT "wa_cost_counters_pkey" PRIMARY KEY ("line", "month_key", "category");

ALTER TABLE "wa_templates" ADD COLUMN "line" "WaLine" NOT NULL DEFAULT 'CS';
DROP INDEX "wa_templates_name_language_key";
CREATE UNIQUE INDEX "wa_templates_line_name_language_key" ON "wa_templates"("line", "name", "language");

-- The sequence that produced a message (SA-5) and the template parameters (a date or time label only).
ALTER TABLE "wa_messages" ADD COLUMN "sequence" TEXT;
ALTER TABLE "wa_messages" ADD COLUMN "params" TEXT[];
CREATE INDEX "wa_messages_month_key_sequence_idx" ON "wa_messages"("month_key", "sequence") WHERE "sequence" IS NOT NULL;
