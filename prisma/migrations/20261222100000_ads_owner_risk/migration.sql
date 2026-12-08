-- Owner decision, 8 Dec 2026: the owner (SUPER_ADMIN) may record "risiko diterima" (risk accepted) in the ad gate as an alternative to the
-- recorded lawyer opinion. The gate is then open when: (the legal opinion is recorded and not expired) OR (the risk is accepted under the
-- CURRENT statement version), AND the Meta business account is entered. Everything else about an ad is unchanged: the second-person
-- approval, the claims rules, the wording rules, every cited claim CLEARED, and whoever confirmed the legal or Meta half, or accepted the risk
-- that opens the gate, does not mark an ad live.
-- This is NOT a legal review: nothing here reads or writes legal_reviews.
-- The current version is pinned in ad_variant_go_live below and in src/lib/ads/rules.ts (RISK_STATEMENT_VERSION): changing the statement means
-- a new version in both places, and the old acceptance then stops counting until the owner records it again.
-- Revoking only blocks NEW transitions to LIVE. Ads that are already LIVE stay LIVE (the trigger only fires on a move into LIVE);
-- ending them stays a human act in Meta, recorded with "Tandai selesai".
-- Rollback (nothing else refers to them): restore ad_gate_trail, ad_variant_go_live and ad_gate_events_shape from 20261202130000_ai30c_ads,
-- then ALTER TABLE ad_gate DROP CONSTRAINT ad_gate_risk_shape, DROP COLUMN risk_accepted_by, DROP COLUMN risk_accepted_at, DROP COLUMN risk_statement_version.

ALTER TABLE "ad_gate" ADD COLUMN "risk_accepted_by" UUID, ADD COLUMN "risk_accepted_at" TIMESTAMPTZ(3), ADD COLUMN "risk_statement_version" TEXT;

-- All or nothing: who, when and which statement version, or none of them.
ALTER TABLE "ad_gate" ADD CONSTRAINT "ad_gate_risk_shape" CHECK (
  (("risk_accepted_by" IS NULL) = ("risk_accepted_at" IS NULL)) AND (("risk_accepted_by" IS NULL) = ("risk_statement_version" IS NULL))
  AND ("risk_statement_version" IS NULL OR "risk_statement_version" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'));

ALTER TABLE "ad_gate_events" DROP CONSTRAINT "ad_gate_events_shape";
ALTER TABLE "ad_gate_events" ADD CONSTRAINT "ad_gate_events_shape" CHECK (
  "kind" IN ('LEGAL_SET', 'LEGAL_CLEARED', 'META_SET', 'META_CLEARED', 'RISK_ACCEPTED', 'RISK_REVOKED') AND ("detail" IS NULL OR char_length("detail") <= 200));

-- The history trigger now also writes RISK_ACCEPTED (by the owner who accepted, detail = the version) and RISK_REVOKED (by app.actor).
CREATE OR REPLACE FUNCTION "ad_gate_trail"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE actor uuid := COALESCE(NULLIF(current_setting('app.actor', true), '')::uuid, '00000000-0000-4000-8000-000000000000');
BEGIN
  IF NEW."legal_review_id" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."legal_review_id" END) THEN
    IF NEW."legal_review_id" IS NOT NULL THEN
      INSERT INTO "ad_gate_events" ("kind", "by", "detail") VALUES ('LEGAL_SET', NEW."legal_confirmed_by", 'review=' || NEW."legal_review_id");
    ELSE
      INSERT INTO "ad_gate_events" ("kind", "by") VALUES ('LEGAL_CLEARED', actor);
    END IF;
  END IF;
  IF NEW."meta_account_ref" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."meta_account_ref" END) THEN
    IF NEW."meta_account_ref" IS NOT NULL THEN
      INSERT INTO "ad_gate_events" ("kind", "by", "detail") VALUES ('META_SET', NEW."meta_confirmed_by", 'account=' || NEW."meta_account_ref");
    ELSE
      INSERT INTO "ad_gate_events" ("kind", "by") VALUES ('META_CLEARED', actor);
    END IF;
  END IF;
  -- A change of the acceptor counts too, so a re-accept by someone else at the same version leaves its row.
  IF NEW."risk_statement_version" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."risk_statement_version" END)
    OR NEW."risk_accepted_by" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."risk_accepted_by" END) THEN
    IF NEW."risk_statement_version" IS NOT NULL THEN
      INSERT INTO "ad_gate_events" ("kind", "by", "detail") VALUES ('RISK_ACCEPTED', NEW."risk_accepted_by", NEW."risk_statement_version");
    ELSE
      INSERT INTO "ad_gate_events" ("kind", "by", "detail") VALUES ('RISK_REVOKED', actor, OLD."risk_statement_version");
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- LIVE: the Meta account is always needed (entered by someone other than the risk acceptor when the risk stands in for the opinion); then EITHER a recorded, unexpired legal opinion OR the owner's risk accepted under version '2026-12-08'.
CREATE OR REPLACE FUNCTION "ad_variant_go_live"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); g record; last_day text; bad integer; risk_open boolean; legal_ok boolean := false;
BEGIN
  IF NEW."status" <> 'LIVE' OR OLD."status" = 'LIVE' THEN RETURN NEW; END IF;
  SELECT * INTO g FROM "ad_gate" WHERE "id" = 1;
  IF NOT FOUND OR g."meta_account_ref" IS NULL OR (g."legal_review_id" IS NULL AND g."risk_accepted_by" IS NULL) THEN
    RAISE EXCEPTION 'an ad cannot go live: the legal opinion (or the owner''s accepted risk) and the Meta business account are not both entered in the gate';
  END IF;
  risk_open := g."risk_accepted_by" IS NOT NULL AND g."risk_statement_version" = '2026-12-08';
  IF g."legal_review_id" IS NOT NULL THEN
    SELECT "valid_until" INTO last_day FROM "legal_reviews" WHERE "id" = g."legal_review_id";
    legal_ok := FOUND AND (last_day IS NULL OR last_day >= today);
  END IF;
  IF NOT risk_open AND NOT legal_ok THEN
    IF g."legal_review_id" IS NULL THEN RAISE EXCEPTION 'an ad cannot go live: the owner''s accepted risk is of an older statement and there is no legal opinion in the gate'; END IF;
    RAISE EXCEPTION 'an ad cannot go live: the legal opinion in the gate has expired';
  END IF;
  -- The two halves need two different people also when the risk stands in for the opinion.
  IF NOT legal_ok AND g."risk_accepted_by" = g."meta_confirmed_by" THEN RAISE EXCEPTION 'an ad cannot go live: the owner who accepted the risk also entered the Meta account'; END IF;
  -- A NULL live_by would slip past the person check below (NULL IN (...) is not true).
  IF NEW."live_by" IS NULL THEN RAISE EXCEPTION 'an ad is marked live by a person'; END IF;
  IF NEW."live_on" IS NULL OR NEW."live_on" <> today THEN RAISE EXCEPTION 'an ad is marked live on the day it goes live: today'; END IF;
  -- Three people: whoever confirmed either half of the gate does not also mark an ad live.
  -- The owner whose accepted risk is what opens the gate counts as a confirmer too.
  IF NEW."live_by" IN (g."legal_confirmed_by", g."meta_confirmed_by") OR (risk_open AND NEW."live_by" = g."risk_accepted_by") THEN RAISE EXCEPTION 'whoever confirmed the gate does not also mark an ad live'; END IF;
  IF NEW."destination" = 'FORMULIR_META' AND NEW."meta_form_id" IS NULL THEN RAISE EXCEPTION 'a Meta form ad needs its form id'; END IF;
  SELECT count(*) INTO bad FROM "ad_variant_claims" vc JOIN "claims" c ON c."id" = vc."claim_id"
    WHERE vc."variant_id" = NEW."id" AND (c."status" <> 'APPROVED' OR c."valid_from" > NEW."live_on"
      OR (c."valid_to" IS NOT NULL AND c."valid_to" < NEW."live_on") OR claim_legal_state(c."id", NEW."live_on") <> 'CLEARED');
  IF bad > 0 THEN RAISE EXCEPTION 'an ad cannot go live: a claim it cites has no legal clearance valid on that day'; END IF;
  RETURN NEW;
END $$;
