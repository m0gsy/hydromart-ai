-- Owner decisions, 30 Dec 2026:
-- 1. No lawyer opinion is needed for ads. The owner's accepted risk (20261222100000_ads_owner_risk) opened the gate, but every cited claim still
--    needed its own lawyer clearance, so no ad could go live without one. Now, while the risk is accepted under the CURRENT statement, a cited
--    claim with NO legal review counts as cleared. Never a KEUANGAN claim (profit, return, payback) and never an HQ assumption (ASUMSI_HQ), and
--    a review that exists with any outcome other than CLEARED is never overridden. That rule lives in ONE function, claim_ad_cleared().
-- 2. Two people are enough: whoever entered the Meta account may also mark an ad live. The owner who accepted the risk (or whoever recorded the
--    opinion) still may not, and still is not the one who enters the Meta account.
-- The statement now names the claims, so its version moves to '2026-12-30', pinned in ad_variant_go_live below and in src/lib/ads/rules.ts
-- (RISK_STATEMENT_VERSION). An acceptance of '2026-12-08' stops counting until the owner accepts the new words.
-- This is NOT a legal review: nothing here writes legal_reviews. Quotes, invoices, video and the public site are untouched.
-- An ad already LIVE stays LIVE as a record. Rollback: restore ad_variant_go_live from 20261222100000_ads_owner_risk, then
-- DROP FUNCTION claim_ad_cleared(uuid, text, boolean).

CREATE FUNCTION "claim_ad_cleared"(p_claim_id uuid, p_day text, p_risk_open boolean) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE claim_legal_state(p_claim_id, p_day)
    WHEN 'CLEARED' THEN true
    WHEN 'NONE' THEN COALESCE(p_risk_open, false) AND EXISTS (SELECT 1 FROM "claims" c
      WHERE c."id" = p_claim_id AND c."category" <> 'KEUANGAN' AND c."source_kind" <> 'ASUMSI_HQ')
    ELSE false END
$$;

-- Same as 20261222100000_ads_owner_risk, with the new statement version, the two-person rule and claim_ad_cleared().
CREATE OR REPLACE FUNCTION "ad_variant_go_live"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); g record; last_day text; bad integer; risk_open boolean; legal_ok boolean := false;
BEGIN
  IF NEW."status" <> 'LIVE' OR OLD."status" = 'LIVE' THEN RETURN NEW; END IF;
  SELECT * INTO g FROM "ad_gate" WHERE "id" = 1;
  IF NOT FOUND OR g."meta_account_ref" IS NULL OR (g."legal_review_id" IS NULL AND g."risk_accepted_by" IS NULL) THEN
    RAISE EXCEPTION 'an ad cannot go live: the legal opinion (or the owner''s accepted risk) and the Meta business account are not both entered in the gate';
  END IF;
  risk_open := g."risk_accepted_by" IS NOT NULL AND g."risk_statement_version" = '2026-12-30';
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
  -- Two people: whoever opened the legal half (the opinion, or the accepted risk) does not also mark an ad live. Whoever entered the Meta account may.
  IF NEW."live_by" = g."legal_confirmed_by" OR (risk_open AND NEW."live_by" = g."risk_accepted_by") THEN RAISE EXCEPTION 'whoever confirmed the legal half of the gate does not also mark an ad live'; END IF;
  IF NEW."destination" = 'FORMULIR_META' AND NEW."meta_form_id" IS NULL THEN RAISE EXCEPTION 'a Meta form ad needs its form id'; END IF;
  SELECT count(*) INTO bad FROM "ad_variant_claims" vc JOIN "claims" c ON c."id" = vc."claim_id"
    WHERE vc."variant_id" = NEW."id" AND (c."status" <> 'APPROVED' OR c."valid_from" > NEW."live_on"
      OR (c."valid_to" IS NOT NULL AND c."valid_to" < NEW."live_on") OR NOT claim_ad_cleared(c."id", NEW."live_on", risk_open));
  IF bad > 0 THEN RAISE EXCEPTION 'an ad cannot go live: a claim it cites has no legal clearance valid on that day'; END IF;
  RETURN NEW;
END $$;
