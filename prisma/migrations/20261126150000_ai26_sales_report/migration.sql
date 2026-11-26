-- CreateEnum
CREATE TYPE "NarrativeSource" AS ENUM ('TEMPLATE', 'LLM');

-- CreateTable
CREATE TABLE "sales_report_runs" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "week_start" CHAR(10) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "numbers" JSONB NOT NULL,
    "narrative" TEXT NOT NULL,
    "narrative_source" "NarrativeSource" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_report_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_report_runs_legal_entity_id_week_start_key" ON "sales_report_runs"("legal_entity_id", "week_start");

ALTER TABLE "sales_report_runs" ADD CONSTRAINT "sales_report_runs_shape" CHECK (
  "status" = 'READY'
  AND "week_start" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
  -- A Monday (isodow 1).
  AND extract(isodow FROM "week_start"::date) = 1
);

-- Isolation per legal entity, the policy of every CRM table (20261126100000_ai13a_crm), with FORCE.
ALTER TABLE "sales_report_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_report_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "sales_report_runs_by_legal_entity" ON "sales_report_runs"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- The scheduled report has no user, and the app's role may not read the registry of legal entities
-- that have calon mitra (crm_legal_entities). This one function lists the ids, as the owner, and
-- nothing else. Who may call it follows crm_purge_expired: every role that holds a grant on
-- prospects when this migration runs (role names differ per environment, so they are found, not
-- named). So each such role may list the ids of the legal entities that have calon mitra: ids
-- only, no name and no count, and the rows themselves stay behind RLS.
CREATE FUNCTION "crm_report_entities"() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT "legal_entity_id" FROM "crm_legal_entities" ORDER BY "legal_entity_id"
$$;
DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "crm_report_entities"() FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'prospects' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.crm_report_entities() TO %I', r.grantee);
  END LOOP;
END $$;
