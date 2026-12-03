-- AK-7a: "Minta revisi" for posts and ad variants. REVISI is a closed status (nobody approves or edits it); the next
-- version is a new DRAFT row that points back with previous_version_id (unique: one next version per row).
-- Rollback (needs no REVISI row left): the constraints and triggers below are replaced by the AI-30a / AI-30c ones
-- (content_transition, ad_variant_transition, content_items_status_consistent, ad_variants_status_consistent,
-- *_second_person, ad_variants_no_duplicate without its WHERE); ALTER TABLE content_items, ad_variants DROP COLUMN version,
-- revision_note, reject_rule, previous_version_id; the enum values cannot be dropped (leave them).

ALTER TABLE "content_items" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "revision_note" TEXT, ADD COLUMN "reject_rule" TEXT, ADD COLUMN "previous_version_id" UUID;
ALTER TABLE "ad_variants" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "revision_note" TEXT, ADD COLUMN "reject_rule" TEXT, ADD COLUMN "previous_version_id" UUID;

CREATE UNIQUE INDEX "content_items_previous_version_id_key" ON "content_items"("previous_version_id");
CREATE UNIQUE INDEX "ad_variants_previous_version_id_key" ON "ad_variants"("previous_version_id");
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_previous_version_id_fkey" FOREIGN KEY ("previous_version_id") REFERENCES "content_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_previous_version_id_fkey" FOREIGN KEY ("previous_version_id") REFERENCES "ad_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The shape of a version: v1 has no earlier row, v2+ has one (never itself); the note and the rule belong to a REVISI row only.
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_version_shape" CHECK (
  "version" >= 1 AND ("version" > 1) = ("previous_version_id" IS NOT NULL) AND "previous_version_id" IS DISTINCT FROM "id"
  AND ("status" = 'REVISI') = ("revision_note" IS NOT NULL) AND ("revision_note" IS NULL OR char_length("revision_note") BETWEEN 1 AND 500)
  AND ("reject_rule" IS NULL OR ("status" = 'REVISI' AND "reject_rule" ~ '^[a-z]{1,20}$')));
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_version_shape" CHECK (
  "version" >= 1 AND ("version" > 1) = ("previous_version_id" IS NOT NULL) AND "previous_version_id" IS DISTINCT FROM "id"
  AND ("status" = 'REVISI') = ("revision_note" IS NOT NULL) AND ("revision_note" IS NULL OR char_length("revision_note") BETWEEN 1 AND 500)
  AND ("reject_rule" IS NULL OR ("status" = 'REVISI' AND "reject_rule" ~ '^[a-z]{1,20}$')));

-- A REVISI row is decided (by a person, with the time), as a rejection is; an ad one is neither live nor ended.
ALTER TABLE "ad_variants" DROP CONSTRAINT "ad_variants_status_consistent";
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "submitted_at" IS NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND char_length("reject_note") BETWEEN 1 AND 300 AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'REVISI' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'APPROVED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'LIVE' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_on" IS NOT NULL AND "live_by" IS NOT NULL AND "ended_on" IS NULL
    ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "ended_on" IS NOT NULL AND "ended_by" IS NOT NULL
  END);
ALTER TABLE "content_items" DROP CONSTRAINT "content_items_status_consistent";
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "decided_by" IS NULL AND "decided_at" IS NULL AND "submitted_at" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND length("reject_note") BETWEEN 1 AND 300
    WHEN 'REVISI' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NULL
    ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL
  END);

-- Asking for a revision is by a second person, as an approval is: never who wrote, submitted or last edited the row.
ALTER TABLE "content_items" DROP CONSTRAINT "content_items_second_person";
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_second_person" CHECK (
  "status" NOT IN ('APPROVED', 'TAYANG', 'REVISI') OR ("decided_by" IS DISTINCT FROM "created_by" AND "decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"));
ALTER TABLE "ad_variants" DROP CONSTRAINT "ad_variants_second_person";
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_second_person" CHECK (
  "status" NOT IN ('APPROVED', 'LIVE', 'ENDED', 'REVISI') OR ("decided_by" IS DISTINCT FROM "created_by" AND "decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"));

-- The next version starts with the words of the row it replaces, so the same-words rule skips a REVISI row.
DROP INDEX "ad_variants_no_duplicate";
CREATE UNIQUE INDEX "ad_variants_no_duplicate" ON "ad_variants"("campaign_id", (md5("headline" || chr(10) || "primary_text"))) WHERE "status" <> 'REVISI';

-- PENDING -> REVISI joins PENDING -> APPROVED/REJECTED; a REVISI row has no way out, keeps its words, and keeps its decision.
CREATE OR REPLACE FUNCTION "content_transition"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'REJECTED') AND NEW."status" = 'PENDING')
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'REVISI'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'TAYANG')
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'REJECTED' AND EXISTS (
         SELECT 1 FROM "content_claims" cc JOIN "claims" c ON c."id" = cc."claim_id" WHERE cc."content_id" = OLD."id" AND c."status" <> 'APPROVED'))) THEN
    RAISE EXCEPTION 'a post cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" IN ('PENDING', 'APPROVED', 'TAYANG', 'REVISI') AND (
       NEW."scheduled_on" IS DISTINCT FROM OLD."scheduled_on" OR NEW."channel" IS DISTINCT FROM OLD."channel"
    OR NEW."topic" IS DISTINCT FROM OLD."topic" OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."body" IS DISTINCT FROM OLD."body" OR NEW."visual_brief" IS DISTINCT FROM OLD."visual_brief") THEN
    RAISE EXCEPTION 'a submitted post keeps its words';
  END IF;
  IF OLD."status" = 'REVISI' AND (
       NEW."decided_by" IS DISTINCT FROM OLD."decided_by" OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at"
    OR NEW."revision_note" IS DISTINCT FROM OLD."revision_note" OR NEW."reject_rule" IS DISTINCT FROM OLD."reject_rule"
    OR NEW."version" IS DISTINCT FROM OLD."version" OR NEW."previous_version_id" IS DISTINCT FROM OLD."previous_version_id") THEN
    RAISE EXCEPTION 'a post asked to be revised is closed';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "ad_variant_transition"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'REJECTED') AND NEW."status" = 'PENDING')
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'REVISI'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('LIVE', 'ENDED'))
    OR (OLD."status" = 'LIVE' AND NEW."status" = 'ENDED')
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'REJECTED' AND EXISTS (
         SELECT 1 FROM "ad_variant_claims" vc JOIN "claims" c ON c."id" = vc."claim_id" WHERE vc."variant_id" = OLD."id" AND c."status" <> 'APPROVED'))) THEN
    RAISE EXCEPTION 'an ad variant cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" IN ('PENDING', 'APPROVED', 'LIVE', 'ENDED', 'REVISI') AND (
       NEW."campaign_id" IS DISTINCT FROM OLD."campaign_id" OR NEW."format" IS DISTINCT FROM OLD."format"
    OR NEW."headline" IS DISTINCT FROM OLD."headline" OR NEW."primary_text" IS DISTINCT FROM OLD."primary_text"
    OR NEW."description" IS DISTINCT FROM OLD."description" OR NEW."cta" IS DISTINCT FROM OLD."cta"
    OR NEW."destination" IS DISTINCT FROM OLD."destination" OR NEW."meta_form_id" IS DISTINCT FROM OLD."meta_form_id"
    OR NEW."video_content_id" IS DISTINCT FROM OLD."video_content_id" OR NEW."visual_brief" IS DISTINCT FROM OLD."visual_brief"
    OR NEW."plan_start" IS DISTINCT FROM OLD."plan_start" OR NEW."plan_end" IS DISTINCT FROM OLD."plan_end") THEN
    RAISE EXCEPTION 'a submitted ad variant keeps its words';
  END IF;
  IF OLD."status" = 'REVISI' AND (
       NEW."decided_by" IS DISTINCT FROM OLD."decided_by" OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at"
    OR NEW."revision_note" IS DISTINCT FROM OLD."revision_note" OR NEW."reject_rule" IS DISTINCT FROM OLD."reject_rule"
    OR NEW."version" IS DISTINCT FROM OLD."version" OR NEW."previous_version_id" IS DISTINCT FROM OLD."previous_version_id") THEN
    RAISE EXCEPTION 'an ad variant asked to be revised is closed';
  END IF;
  RETURN NEW;
END $$;
