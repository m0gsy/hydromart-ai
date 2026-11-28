-- AI-15 (PR-A1): the full claims registry. Official figures tied to a registered prospectus version, a recorded
-- legal review that is not the internal approval, retire-and-replace links. Expand only: every new column is
-- nullable, so an AI-30 row stays valid and the old release still runs. Brand data, no row level security.
-- Rollback (nothing else refers to it): DROP TABLE legal_review_items, legal_reviews; DROP FUNCTION claim_legal_state;
-- DROP TRIGGER claim_figure_single ON claims; DROP FUNCTION claim_figure_single;
-- ALTER TABLE claims DROP CONSTRAINT claims_figure_shape, DROP CONSTRAINT claims_prospectus_source, DROP CONSTRAINT claims_official_money,
--   DROP CONSTRAINT claims_replaces_other, DROP COLUMN figure_key, DROP COLUMN prospectus_version_id, DROP COLUMN replaces_id;
-- DROP TABLE prospectus_versions; DROP FUNCTION prospectus_version_locked, legal_item_on_approved; DROP TYPE "LegalOutcome"; restore claim_locked() and claim_events_shape from migration
-- 20261128150000 (the four old event kinds).

-- CreateEnum
CREATE TYPE "LegalOutcome" AS ENUM ('CLEARED', 'CLEARED_WITH_CHANGES', 'NOT_CLEARED');

-- CreateTable
CREATE TABLE "prospectus_versions" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "issued_on" CHAR(10) NOT NULL,
    "superseded_on" CHAR(10),
    "note" TEXT NOT NULL DEFAULT '',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prospectus_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "prospectus_versions_label_key" ON "prospectus_versions"("label");
-- At most one CURRENT version (not superseded).
CREATE UNIQUE INDEX "prospectus_versions_one_current" ON "prospectus_versions"((true)) WHERE "superseded_on" IS NULL;
ALTER TABLE "prospectus_versions" ADD CONSTRAINT "prospectus_versions_shape" CHECK (
  length("label") BETWEEN 1 AND 40 AND "sha256" ~ '^[0-9a-f]{64}$' AND length("note") <= 300
  AND to_char("issued_on"::date, 'YYYY-MM-DD') = "issued_on"
  AND ("superseded_on" IS NULL OR (to_char("superseded_on"::date, 'YYYY-MM-DD') = "superseded_on" AND "superseded_on" >= "issued_on")));

-- Only the end of a version's life may be written, once; a version is never deleted.
CREATE FUNCTION "prospectus_version_locked"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a prospectus version is never deleted'; END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."label" IS DISTINCT FROM OLD."label" OR NEW."sha256" IS DISTINCT FROM OLD."sha256"
     OR NEW."issued_on" IS DISTINCT FROM OLD."issued_on" OR NEW."note" IS DISTINCT FROM OLD."note"
     OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR (OLD."superseded_on" IS NOT NULL AND NEW."superseded_on" IS DISTINCT FROM OLD."superseded_on") THEN
    RAISE EXCEPTION 'a prospectus version keeps its words; only its end day may be written, once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "prospectus_version_locked" BEFORE UPDATE OR DELETE ON "prospectus_versions" FOR EACH ROW EXECUTE FUNCTION "prospectus_version_locked"();

-- Claims: the official figure, the version it follows, the claim it replaces.
ALTER TABLE "claims" ADD COLUMN "prospectus_version_id" UUID, ADD COLUMN "figure_key" TEXT, ADD COLUMN "replaces_id" UUID;
ALTER TABLE "claims" ADD CONSTRAINT "claims_prospectus_version_id_fkey" FOREIGN KEY ("prospectus_version_id") REFERENCES "prospectus_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "claims" ADD CONSTRAINT "claims_replaces_id_fkey" FOREIGN KEY ("replaces_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "claims_replaces_id_idx" ON "claims"("replaces_id");
CREATE INDEX "claims_figure_key_idx" ON "claims"("figure_key") WHERE "figure_key" IS NOT NULL;
ALTER TABLE "claims" ADD CONSTRAINT "claims_replaces_other" CHECK ("replaces_id" IS NULL OR "replaces_id" <> "id");
-- AI-30 rows have all three columns null, so these hold for them as they are.
ALTER TABLE "claims" ADD CONSTRAINT "claims_figure_shape" CHECK (
  "figure_key" IS NULL OR ("figure_key" ~ '^[a-z][a-z0-9_.]{2,60}$'
    AND "source_kind" IN ('PROSPEKTUS', 'ASUMSI_HQ') AND "category" IN ('KEUANGAN', 'KEMITRAAN', 'HARGA')
    AND ("source_kind" = 'ASUMSI_HQ' OR "prospectus_version_id" IS NOT NULL)));
ALTER TABLE "claims" ADD CONSTRAINT "claims_prospectus_source" CHECK ("prospectus_version_id" IS NULL OR "source_kind" = 'PROSPEKTUS');
-- A new official money DRAFT names its prospectus version. The check binds drafts only, so a legacy approved row that has none can still be
-- withdrawn, given an end day or replaced (a NOT VALID check is enforced on every later UPDATE of the row). NOT VALID, never VALIDATEd.
ALTER TABLE "claims" ADD CONSTRAINT "claims_official_money" CHECK (NOT ("category" = 'KEUANGAN' AND "source_kind" = 'PROSPEKTUS') OR "prospectus_version_id" IS NOT NULL OR "status" <> 'DRAFT') NOT VALID;

-- An approved claim also keeps its figure key, version and replacement link.
CREATE OR REPLACE FUNCTION "claim_locked"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" = 'DRAFT' THEN RETURN NEW; END IF;
  IF OLD."status" = 'WITHDRAWN' THEN RAISE EXCEPTION 'a withdrawn claim is never changed'; END IF;
  IF NEW."text" IS DISTINCT FROM OLD."text" OR NEW."category" IS DISTINCT FROM OLD."category"
     OR NEW."source_kind" IS DISTINCT FROM OLD."source_kind" OR NEW."source_ref" IS DISTINCT FROM OLD."source_ref"
     OR NEW."source_sha256" IS DISTINCT FROM OLD."source_sha256" OR NEW."valid_from" IS DISTINCT FROM OLD."valid_from"
     OR NEW."figure_key" IS DISTINCT FROM OLD."figure_key" OR NEW."prospectus_version_id" IS DISTINCT FROM OLD."prospectus_version_id"
     OR NEW."replaces_id" IS DISTINCT FROM OLD."replaces_id"
     OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."last_edited_by" IS DISTINCT FROM OLD."last_edited_by"
     OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" OR NEW."approved_by" IS DISTINCT FROM OLD."approved_by"
     OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at" THEN
    RAISE EXCEPTION 'an approved claim is locked; only its end day and its withdrawal may change';
  END IF;
  RETURN NEW;
END $$;

-- "The number" is unique on any day: an approved claim with a figure key never overlaps another approved claim
-- with the same key (an open end is the far future). Checked when it is approved and when its end day moves.
CREATE FUNCTION "claim_figure_single"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."figure_key" IS NULL OR NEW."status" <> 'APPROVED' THEN RETURN NEW; END IF;
  IF OLD."status" = 'APPROVED' AND NEW."valid_to" IS NOT DISTINCT FROM OLD."valid_to" THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('claim_figure:' || NEW."figure_key"));
  IF EXISTS (
    SELECT 1 FROM "claims" o WHERE o."figure_key" = NEW."figure_key" AND o."status" = 'APPROVED' AND o."id" <> NEW."id"
      AND o."valid_from" <= COALESCE(NEW."valid_to", '9999-12-31') AND NEW."valid_from" <= COALESCE(o."valid_to", '9999-12-31')) THEN
    RAISE EXCEPTION 'another approved claim holds the figure % on those days', NEW."figure_key";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "claim_figure_single" BEFORE UPDATE ON "claims" FOR EACH ROW EXECUTE FUNCTION "claim_figure_single"();

-- More things happen to a claim: its end day moves, another replaces it, a legal review names it.
ALTER TABLE "claim_events" DROP CONSTRAINT "claim_events_shape";
ALTER TABLE "claim_events" ADD CONSTRAINT "claim_events_shape" CHECK (
  "kind" IN ('CREATED', 'SUBMITTED', 'APPROVED', 'WITHDRAWN', 'END_DAY', 'REPLACED', 'LEGAL') AND ("note" IS NULL OR length("note") <= 300));

-- The legal opinion: an outside person, recorded by a manager, never an account. A correction is a new row.
CREATE TABLE "legal_reviews" (
    "id" UUID NOT NULL,
    "reviewer_name" TEXT NOT NULL,
    "reviewer_org" TEXT NOT NULL DEFAULT '',
    "doc_ref" TEXT NOT NULL,
    "doc_sha256" CHAR(64),
    "reviewed_on" CHAR(10) NOT NULL,
    "valid_until" CHAR(10),
    "scope_note" TEXT NOT NULL,
    "recorded_by" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_reviews_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "legal_reviews" ADD CONSTRAINT "legal_reviews_shape" CHECK (
  length("reviewer_name") BETWEEN 1 AND 120 AND length("reviewer_org") <= 120 AND length("doc_ref") BETWEEN 1 AND 200
  AND ("doc_sha256" IS NULL OR "doc_sha256" ~ '^[0-9a-f]{64}$') AND length("scope_note") BETWEEN 1 AND 300
  AND to_char("reviewed_on"::date, 'YYYY-MM-DD') = "reviewed_on"
  AND ("valid_until" IS NULL OR (to_char("valid_until"::date, 'YYYY-MM-DD') = "valid_until" AND "valid_until" >= "reviewed_on")));

CREATE TABLE "legal_review_items" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "claim_id" UUID,
    "prospectus_version_id" UUID,
    "outcome" "LegalOutcome" NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "legal_review_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "legal_review_items_review_claim_key" ON "legal_review_items"("review_id", "claim_id");
CREATE INDEX "legal_review_items_claim_id_idx" ON "legal_review_items"("claim_id");
ALTER TABLE "legal_review_items" ADD CONSTRAINT "legal_review_items_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "legal_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_review_items" ADD CONSTRAINT "legal_review_items_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_review_items" ADD CONSTRAINT "legal_review_items_prospectus_version_id_fkey" FOREIGN KEY ("prospectus_version_id") REFERENCES "prospectus_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_review_items" ADD CONSTRAINT "legal_review_items_shape" CHECK (
  ("claim_id" IS NULL) <> ("prospectus_version_id" IS NULL) AND length("note") <= 300);

-- A review may name a claim only once it is APPROVED (the lawyer may read ahead of its start day).
CREATE FUNCTION "legal_item_on_approved"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."claim_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "claims" WHERE "id" = NEW."claim_id" AND "status" = 'APPROVED') THEN
    RAISE EXCEPTION 'a legal review names only an approved claim';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "legal_item_on_approved" BEFORE INSERT ON "legal_review_items" FOR EACH ROW EXECUTE FUNCTION "legal_item_on_approved"();

-- Both are append only for every role, the owner included (as claim_events).
CREATE TRIGGER "legal_reviews_append_only" BEFORE UPDATE OR DELETE ON "legal_reviews" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "legal_reviews_no_truncate" BEFORE TRUNCATE ON "legal_reviews" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "legal_review_items_append_only" BEFORE UPDATE OR DELETE ON "legal_review_items" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "legal_review_items_no_truncate" BEFORE TRUNCATE ON "legal_review_items" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee, table_name FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name IN ('legal_reviews', 'legal_review_items') AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', r.table_name, r.grantee);
  END LOOP;
END $$;

-- The legal state of a claim on a day: its newest review item (by review day, then recording time).
-- CLEARED turns EXPIRED once the opinion's valid-until day has passed; CLEARED_WITH_CHANGES never counts as
-- cleared for the unchanged text (the fix is a new claim). src/lib/claims/rules.ts legalState is its twin.
CREATE FUNCTION "claim_legal_state"(p_claim_id uuid, p_day text) RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE((
    SELECT CASE i."outcome"
      WHEN 'CLEARED' THEN CASE WHEN r."valid_until" IS NOT NULL AND r."valid_until" < p_day THEN 'EXPIRED' ELSE 'CLEARED' END
      WHEN 'CLEARED_WITH_CHANGES' THEN 'CHANGES'
      ELSE 'NOT_CLEARED' END
    FROM "legal_review_items" i JOIN "legal_reviews" r ON r."id" = i."review_id"
    WHERE i."claim_id" = p_claim_id ORDER BY r."reviewed_on" DESC, r."recorded_at" DESC LIMIT 1), 'NONE')
$$;
