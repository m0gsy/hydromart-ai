-- AI-25a: the official bank account register of each legal entity (the PT), OFF (INVOICES_ENABLED). Needs 20261201100000_doc_enums.
-- Rollback: DROP TABLE official_accounts; DROP TYPE "AccountStatus";
--   DROP FUNCTION official_account_guard(), official_account_deletable(), official_accounts_pending();
-- A version is written by one person and approved by another; an approved version is never edited (a change is a new
-- version, and approving it retires the old one in the same transaction). One APPROVED account per legal entity.

CREATE TYPE "AccountStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'RETIRED');

CREATE TABLE "official_accounts" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "account_holder" TEXT NOT NULL,
    "evidence_ref" TEXT NOT NULL,
    "evidence_sha256" CHAR(64),
    "status" "AccountStatus" NOT NULL DEFAULT 'DRAFT',
    "effective_from" CHAR(10) NOT NULL,
    "created_by" UUID NOT NULL,
    "last_edited_by" UUID NOT NULL,
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "reject_note" TEXT,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "retired_by" UUID,
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "official_accounts_pkey" PRIMARY KEY ("id")
);

-- One APPROVED account per entity, and one unfinished version per entity.
CREATE UNIQUE INDEX "official_accounts_one_approved" ON "official_accounts"("legal_entity_id") WHERE "status" = 'APPROVED';
CREATE UNIQUE INDEX "official_accounts_one_open" ON "official_accounts"("legal_entity_id") WHERE "status" IN ('DRAFT', 'PENDING');

ALTER TABLE "official_accounts" ADD CONSTRAINT "official_accounts_shape" CHECK (
  "account_number" ~ '^[0-9]{5,30}$' AND length("bank_name") BETWEEN 2 AND 60 AND length("account_holder") BETWEEN 3 AND 120
  AND length("evidence_ref") BETWEEN 3 AND 200 AND ("evidence_sha256" IS NULL OR "evidence_sha256" ~ '^[0-9a-f]{64}$')
  AND "effective_from" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND ("reject_note" IS NULL OR length("reject_note") <= 300));
ALTER TABLE "official_accounts" ADD CONSTRAINT "official_accounts_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "approved_by" IS NULL AND "approved_at" IS NULL AND "retired_at" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "approved_by" IS NULL AND "approved_at" IS NULL AND "retired_at" IS NULL
    WHEN 'APPROVED' THEN "submitted_by" IS NOT NULL AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "retired_at" IS NULL
    ELSE "retired_at" IS NOT NULL
  END);
-- An approval is by a second person: never who wrote, last edited or submitted the version.
ALTER TABLE "official_accounts" ADD CONSTRAINT "official_accounts_second_person" CHECK (
  "approved_by" IS NULL OR ("approved_by" IS DISTINCT FROM "created_by" AND "approved_by" IS DISTINCT FROM "submitted_by" AND "approved_by" IS DISTINCT FROM "last_edited_by"));

CREATE TRIGGER "official_accounts_new_is_draft" BEFORE INSERT ON "official_accounts" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- DRAFT -> PENDING -> APPROVED -> RETIRED (PENDING -> DRAFT is a rejection, DRAFT -> RETIRED a discard). Once a version
-- leaves DRAFT its bank data and the people on it are frozen: nothing may null or swap the record the second-person rule reads.
CREATE FUNCTION "official_account_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'DRAFT' AND NEW."status" IN ('PENDING', 'RETIRED'))
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'DRAFT'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'RETIRED')) THEN
    RAISE EXCEPTION 'an official account cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF NEW."legal_entity_id" IS DISTINCT FROM OLD."legal_entity_id" THEN
    RAISE EXCEPTION 'an official account keeps its legal entity';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."bank_name" IS DISTINCT FROM OLD."bank_name" OR NEW."account_number" IS DISTINCT FROM OLD."account_number"
    OR NEW."account_holder" IS DISTINCT FROM OLD."account_holder" OR NEW."evidence_ref" IS DISTINCT FROM OLD."evidence_ref"
    OR NEW."evidence_sha256" IS DISTINCT FROM OLD."evidence_sha256" OR NEW."effective_from" IS DISTINCT FROM OLD."effective_from") THEN
    RAISE EXCEPTION 'a submitted official account keeps its data';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."last_edited_by" IS DISTINCT FROM OLD."last_edited_by"
    OR NEW."submitted_by" IS DISTINCT FROM OLD."submitted_by" OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at") THEN
    RAISE EXCEPTION 'a submitted official account keeps its authors';
  END IF;
  IF OLD."status" IN ('APPROVED', 'RETIRED') AND (NEW."approved_by" IS DISTINCT FROM OLD."approved_by" OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at") THEN
    RAISE EXCEPTION 'an approved official account keeps its approval';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "official_account_guard" BEFORE UPDATE ON "official_accounts" FOR EACH ROW EXECUTE FUNCTION "official_account_guard"();

CREATE FUNCTION "official_account_deletable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' THEN RAISE EXCEPTION 'a % official account is never deleted', OLD."status"; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "official_account_deletable" BEFORE DELETE ON "official_accounts" FOR EACH ROW EXECUTE FUNCTION "official_account_deletable"();

-- Isolation per legal entity, exactly as the other CRM tables (AI-13a).
ALTER TABLE "official_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "official_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "official_accounts_by_legal_entity" ON "official_accounts"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- The entity registry the CRM purge walks must also know an entity that has an account but no prospect yet.
CREATE TRIGGER "official_accounts_note_legal_entity" AFTER INSERT ON "official_accounts"
  FOR EACH ROW EXECUTE FUNCTION "crm_note_legal_entity"();

-- What waits for a second person, across entities, for the approval inbox (which has no entity list). Runs as the owner,
-- like crm_purge_expired, one entity at a time, and returns no account number: the bank and the dates only.
CREATE FUNCTION "official_accounts_pending"() RETURNS TABLE ("id" uuid, "legal_entity_id" uuid, "bank_name" text, "submitted_at" timestamptz, "created_at" timestamptz)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT r."legal_entity_id" FROM "crm_legal_entities" r LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    RETURN QUERY SELECT a."id", a."legal_entity_id", a."bank_name", a."submitted_at", a."created_at" FROM "official_accounts" a WHERE a."status" = 'PENDING';
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
END $$;

-- Only the roles that hold grants on the table may call it (as crm_purge_expired and crm_report_entities).
DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "official_accounts_pending"() FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'official_accounts' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.official_accounts_pending() TO %I', r.grantee);
  END LOOP;
END $$;
