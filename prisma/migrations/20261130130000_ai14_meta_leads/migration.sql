-- AI-14 (SA-4): Meta Lead Ads intake. meta_leads holds IDS ONLY (the lead's name, phone and answers
-- are read from Meta, written into the prospect, and never kept here). Nothing reads it until
-- META_LEADS_ENABLED is set. Rollback: DROP FUNCTION "meta_leads_purge_expired"(uuid);
-- DROP TABLE "meta_leads"; DROP TYPE "MetaLeadState";

-- CreateEnum
CREATE TYPE "MetaLeadState" AS ENUM ('PENDING', 'CREATED', 'DUPLICATE', 'REJECTED', 'FAILED');

-- CreateTable
CREATE TABLE "meta_leads" (
    "leadgen_id" TEXT NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "page_id" TEXT NOT NULL,
    "form_id" TEXT NOT NULL,
    "ad_id" TEXT,
    "state" "MetaLeadState" NOT NULL DEFAULT 'PENDING',
    -- a code (FORM_NOT_ALLOWED, PHONE_INVALID, ...), never a value from the lead
    "reject_reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_try_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMPTZ(3),
    "prospect_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meta_leads_pkey" PRIMARY KEY ("leadgen_id")
);

-- The worker's queue.
CREATE INDEX "meta_leads_due" ON "meta_leads"("next_try_at") WHERE "state" = 'PENDING';

-- Isolation per legal entity, the policy of every CRM table, FORCEd.
ALTER TABLE "meta_leads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "meta_leads" FORCE ROW LEVEL SECURITY;
CREATE POLICY "meta_leads_by_legal_entity" ON "meta_leads"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- Retention: the ids go after 90 days (the prospect is the long-lived record). A function of its
-- own, not an edit of wa_purge_expired: Lead Ads runs whether or not number 2 is on. The clock is the database's.
-- Any role holding a grant on meta_leads may run this; it only deletes rows older than the retention window.
CREATE FUNCTION "meta_leads_purge_expired"(entity uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $ml$
DECLARE
  n integer;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  PERFORM set_config('app.legal_entity_ids', entity::text, true);
  DELETE FROM "meta_leads" WHERE "legal_entity_id" = entity AND "created_at" < now() - interval '90 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN n;
END $ml$;
DO $ml$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "meta_leads_purge_expired"(uuid) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'meta_leads' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.meta_leads_purge_expired(uuid) TO %I', r.grantee);
  END LOOP;
END $ml$;
