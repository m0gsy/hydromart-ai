-- AI-16: saved runs of the business simulation, one append-only row per run, on the calon mitra.
-- Rollback: DROP TABLE "prospect_simulations"; (the enum value stays: Postgres cannot drop one).
-- Nothing reads the table until the page deploys. The enum value is not used in this migration
-- (Postgres: a new value is not usable in the transaction that adds it).

-- AlterEnum
ALTER TYPE "HistoryKind" ADD VALUE 'SIMULATION';

-- CreateTable
CREATE TABLE "prospect_simulations" (
    "id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "package" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,
    "parameters" JSONB NOT NULL,
    "parameters_version" INTEGER,
    "handover_id" UUID,
    "prospectus_version_label" TEXT,
    "results" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prospect_simulations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prospect_simulations_prospect_id_created_at_idx" ON "prospect_simulations"("prospect_id", "created_at");

-- AddForeignKey
ALTER TABLE "prospect_simulations" ADD CONSTRAINT "prospect_simulations_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "prospect_simulations" ADD CONSTRAINT "prospect_simulations_shape" CHECK (
  "package" IN ('OWNER', 'GROUP') AND jsonb_typeof("inputs") = 'object' AND jsonb_typeof("parameters") = 'array' AND jsonb_typeof("results") = 'object'
);

-- Isolation per legal entity, exactly as the other CRM tables (AI-13a).
ALTER TABLE "prospect_simulations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prospect_simulations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "prospect_simulations_by_legal_entity" ON "prospect_simulations"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- A saved run is a record of what was shown: whatever role the owner's default privileges hand
-- rows to may add and read it, never rewrite or delete it. The purge's cascade runs as the owner.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'prospect_simulations'
      AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', 'prospect_simulations', r.grantee);
  END LOOP;
END $$;
