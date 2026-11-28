-- AI-10 (WhatsApp number 2), part 2: the STOP ledger and its sync state, the monthly caps and
-- counters, the template approvals. Rollback: DROP TABLE "wa_templates", "wa_cost_counters", "wa_caps",
-- "wa_sync_state", "wa_optouts"; then DROP TYPE "WaOptPurpose", "WaOptSource", "WaTemplateCategory",
-- "WaTemplateStatus".

-- CreateEnum
CREATE TYPE "WaTemplateCategory" AS ENUM ('UTILITY', 'MARKETING');


-- CreateEnum
CREATE TYPE "WaTemplateStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAUSED');


-- CreateEnum
CREATE TYPE "WaOptPurpose" AS ENUM ('UTILITY', 'MARKETING');


-- CreateEnum
CREATE TYPE "WaOptSource" AS ENUM ('KEYWORD', 'STAFF', 'HD_SYNC');


-- CreateTable
CREATE TABLE "wa_optouts" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "phone" TEXT NOT NULL,
    "purpose" "WaOptPurpose" NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "source" "WaOptSource" NOT NULL,
    "source_ref" TEXT,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pushed_at" TIMESTAMPTZ(3),

    CONSTRAINT "wa_optouts_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "wa_sync_state" (
    "peer" TEXT NOT NULL,
    "after_seq" BIGINT NOT NULL DEFAULT 0,
    "last_ok_at" TIMESTAMPTZ(3),
    "last_error_at" TIMESTAMPTZ(3),
    "last_error" TEXT,

    CONSTRAINT "wa_sync_state_pkey" PRIMARY KEY ("peer")
);


-- CreateTable
CREATE TABLE "wa_caps" (
    "category" "WaCategory" NOT NULL,
    "monthly_messages" INTEGER NOT NULL,
    "rate_idr" DECIMAL(12,2),
    "monthly_cost_idr" DECIMAL(14,2),
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_caps_pkey" PRIMARY KEY ("category")
);


-- CreateTable
CREATE TABLE "wa_cost_counters" (
    "month_key" CHAR(7) NOT NULL,
    "category" "WaCategory" NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "cost_idr" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "warned_at" TIMESTAMPTZ(3),
    "stopped_at" TIMESTAMPTZ(3),

    CONSTRAINT "wa_cost_counters_pkey" PRIMARY KEY ("month_key","category")
);


-- CreateTable
CREATE TABLE "wa_templates" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "category" "WaTemplateCategory" NOT NULL,
    "body_params" INTEGER NOT NULL,
    "status" "WaTemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "status_reason" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_templates_pkey" PRIMARY KEY ("id")
);


-- CreateIndex
CREATE UNIQUE INDEX "wa_optouts_seq_key" ON "wa_optouts"("seq");


-- CreateIndex
CREATE INDEX "wa_optouts_phone_purpose_seq_idx" ON "wa_optouts"("phone", "purpose", "seq" DESC);


-- CreateIndex
CREATE UNIQUE INDEX "wa_templates_name_language_key" ON "wa_templates"("name", "language");


-- What Prisma cannot say.
-- A replayed item (a wamid, or HD's item id) is a no-op.
CREATE UNIQUE INDEX "wa_optouts_source_ref_key" ON "wa_optouts"("source", "source_ref") WHERE "source_ref" IS NOT NULL;
-- Rows HD has not confirmed yet, oldest first (the push sweep).
CREATE INDEX "wa_optouts_unpushed" ON "wa_optouts"("seq") WHERE "pushed_at" IS NULL AND "source" <> 'HD_SYNC';
ALTER TABLE "wa_caps" ADD CONSTRAINT "wa_caps_monthly_messages_check" CHECK ("monthly_messages" >= 0);
ALTER TABLE "wa_cost_counters" ADD CONSTRAINT "wa_cost_counters_shape" CHECK ("messages" >= 0 AND "month_key" ~ '^[0-9]{4}-[0-9]{2}$');

-- Isolation per legal entity, as in 20261129110000_ai10_wa_core. Caps, counters, templates and the
-- sync state hold no personal data and are not scoped.
ALTER TABLE "wa_optouts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wa_optouts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "wa_optouts_by_legal_entity" ON "wa_optouts"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- The ledger is append-only for the app's role, with one exception: `pushed_at` is set when HD
-- confirms a row. Role-agnostic, as in AI-4 (acts on the roles that hold grants when this runs).
DO $wa$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'wa_optouts' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', 'wa_optouts', r.grantee);
    EXECUTE format('GRANT UPDATE ("pushed_at") ON public.%I TO %I', 'wa_optouts', r.grantee);
    -- `seq` is the first sequence in this schema: the default privileges cover tables only, so
    -- the roles that may insert ledger rows also need the sequence (nextval) or every insert fails.
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO %I', 'wa_optouts_seq_seq', r.grantee);
  END LOOP;
END $wa$;
