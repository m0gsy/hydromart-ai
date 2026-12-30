-- An agent draft that passes every automatic check is approved by itself (owner, 30 Dec 2026): six drafts had piled up
-- untouched. Such a row is APPROVED (later TAYANG) with decided_at and no decided_by, allowed only for an agent post no
-- person edited or submitted; content_transition gains that one step, DRAFT -> APPROVED with no decider (never a video or
-- a Google Business post), and one step back, APPROVED -> DRAFT, only while there is no decider (a person takes an
-- automatic approval back). Constraints and a function only: no table or column changes.
-- Rollback (needs no APPROVED or TAYANG row with "decided_by" IS NULL left): put back content_items_status_consistent,
-- content_items_second_person and content_transition as 20261208100100_ak7a_revisi defines them.

ALTER TABLE "content_items" DROP CONSTRAINT "content_items_status_consistent";
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "decided_by" IS NULL AND "decided_at" IS NULL AND "submitted_at" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND length("reject_note") BETWEEN 1 AND 300
    WHEN 'REVISI' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NULL
    ELSE "decided_at" IS NOT NULL AND ("decided_by" IS NOT NULL OR ("author" <> 'PERSON' AND "last_edited_by" IS NULL AND "submitted_by" IS NULL))
  END);

ALTER TABLE "content_items" DROP CONSTRAINT "content_items_second_person";
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_second_person" CHECK (
  "status" NOT IN ('APPROVED', 'TAYANG', 'REVISI') OR "decided_by" IS NULL OR ("decided_by" IS DISTINCT FROM "created_by" AND "decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"));

CREATE OR REPLACE FUNCTION "content_transition"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'REJECTED') AND NEW."status" = 'PENDING')
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'REVISI'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'TAYANG')
    OR (OLD."status" = 'DRAFT' AND NEW."status" = 'APPROVED' AND NEW."decided_by" IS NULL AND NEW."format" <> 'VIDEO' AND NEW."channel" <> 'GOOGLE_BUSINESS')
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'DRAFT' AND OLD."decided_by" IS NULL)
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
