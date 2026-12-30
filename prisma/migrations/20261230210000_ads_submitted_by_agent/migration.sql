-- The Iklan agent writes variants every week and submits the ones that pass the checks (owner, 30 Dec 2026). Such a row is
-- PENDING with submitted_at and no submitted_by, allowed only for an agent variant no person edited. Approving it still
-- takes a person: no other condition and no trigger changes. One constraint only: no table or column changes.
-- Rollback (needs no PENDING row with "submitted_by" IS NULL left): put back ad_variants_status_consistent as
-- 20261208100100_ak7a_revisi defines it.

ALTER TABLE "ad_variants" DROP CONSTRAINT "ad_variants_status_consistent";
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "submitted_at" IS NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND ("submitted_by" IS NOT NULL OR ("author" <> 'PERSON' AND "last_edited_by" IS NULL)) AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND char_length("reject_note") BETWEEN 1 AND 300 AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'REVISI' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'APPROVED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'LIVE' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_on" IS NOT NULL AND "live_by" IS NOT NULL AND "ended_on" IS NULL
    ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "ended_on" IS NOT NULL AND "ended_by" IS NOT NULL
  END);
