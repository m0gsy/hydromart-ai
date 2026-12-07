-- Company facts (owner decision 7 Dec 2026): the STPW number and the registered address, claims with figure key
-- perusahaan.stpw / perusahaan.alamat, come from official documents. They are category LAINNYA, source DOKUMEN, no
-- prospectus version, are NOT legal-required, and the public site footer reads them even when no LIVE page cites them.
-- Every other figure key, and KEUANGAN / KEMITRAAN claims, keep their rules. The second-person approval is unchanged.
--   1. claims_figure_shape also accepts a company fact (the old shape is unchanged, so old rows still validate);
--   2. the three legal checks exempt a company-fact key: site_cites_valid (from 20261205160000_ak5a_site),
--      quote_cites_valid (from 20261201110000_ai24_quotes), video_tayang_cleared (from 20261202120100_ai18_video);
--   3. site_live_claims also returns an approved company fact that no LIVE version cites (grants are kept by CREATE OR REPLACE).
-- The two keys are reserved for the company shape: an old-shape (KEUANGAN / KEMITRAAN / HARGA) row can no longer carry them.
-- A company fact is identified by shape: a company key AND category LAINNYA (the CHECK then forces DOKUMEN and no version); the
-- triggers and the view still test the category too (defence in depth).
-- Its text is constrained, since it is public without a legal review (src/lib/claims/rules.ts holds the same rules:
-- COMPANY_TEXT_CHARS, COMPANY_BANNED_SQL): only ASCII letters, digits, space and . , ( ) / - (no percent or currency sign, no
-- invisible or look-alike character); none of the money and return words below, in any case, also when a digit or a sign
-- touches them ("Rp5.000", "50jt", "bagi-hasil"); no digits around a . or , and no digit group split by a space ("50.000", "5 000"); the STPW text starts with "STPW "; the
-- address holds no run of six digits or more (a postal code has five).
-- A company fact needs no legal review, but a review that exists still counts: the view hides any claim whose newest review is
-- neither NONE nor CLEARED, a company fact included (the same as for every other claim that is not legal-required).
-- No data changes. Rollback: ALTER TABLE claims DROP CONSTRAINT claims_figure_shape, then re-add it as in 20261128170000_ai15a_claims_full
--   (it fails while a company-fact claim exists: withdraw or delete those first); restore the three functions from the migrations
--   named above and site_live_claims from 20261129120100_ai15b_site_views (CREATE OR REPLACE VIEW).

ALTER TABLE "claims" DROP CONSTRAINT "claims_figure_shape";
ALTER TABLE "claims" ADD CONSTRAINT "claims_figure_shape" CHECK (
  "figure_key" IS NULL OR ("figure_key" ~ '^[a-z][a-z0-9_.]{2,60}$'
    AND (("source_kind" IN ('PROSPEKTUS', 'ASUMSI_HQ') AND "category" IN ('KEUANGAN', 'KEMITRAAN', 'HARGA')
          AND ("source_kind" = 'ASUMSI_HQ' OR "prospectus_version_id" IS NOT NULL)
          AND "figure_key" NOT IN ('perusahaan.stpw', 'perusahaan.alamat'))
      OR ("figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND "category" = 'LAINNYA' AND "source_kind" = 'DOKUMEN'
          AND "prospectus_version_id" IS NULL
          AND "text" ~ '^[A-Za-z0-9 .,()/-]+$'
          AND "text" !~* '(^|[^A-Za-z])(rp|rupiah|idr|usd|ribu|rb|juta|jt|miliar|triliun|jutaan|ribuan|untung|keuntungan|laba|rugi|profit|cuan|margin|return|income|gaji|pemasukan|royalti|fee|investasi|cashback|omzet|omset|modal|penghasilan|pendapatan|dividen|bep|roi|persen|bonus|komisi|cicilan|bagi[^A-Za-z]*hasil|balik[^A-Za-z]*modal)($|[^A-Za-z])'
          AND "text" !~ '[0-9]([.,][0-9]| [0-9]{3})'
          AND (("figure_key" = 'perusahaan.stpw' AND "text" LIKE 'STPW %') OR ("figure_key" = 'perusahaan.alamat' AND "text" !~ '[0-9]{6}'))))));

CREATE OR REPLACE FUNCTION "site_cites_valid"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); bad integer;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED', 'LIVE') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
  -- Every CLAIM and FIGURE block, and every claim or figure inside a HERO, CARDS or TABLE block, must have its citation row
  -- (a figure through the claim holding its key), or the checks below would pass over a claim the page shows.
  IF NEW."status" IN ('PENDING', 'LIVE') THEN
    SELECT count(*) INTO bad FROM (
      SELECT (jsonb_path_query(NEW."blocks", 'lax $[*].claimId') #>> '{}') AS ref, 'C' AS kind
      UNION ALL SELECT (jsonb_path_query(NEW."blocks", 'lax $[*].items[*].claimId') #>> '{}'), 'C'
      UNION ALL SELECT (jsonb_path_query(NEW."blocks", 'lax $[*].figureKey') #>> '{}'), 'F'
      UNION ALL SELECT (jsonb_path_query(NEW."blocks", 'lax $[*].rows[*].cells[*].figureKey') #>> '{}'), 'F') r
      WHERE NOT EXISTS (SELECT 1 FROM "site_version_claims" vc JOIN "claims" c ON c."id" = vc."claim_id"
        WHERE vc."version_id" = NEW."id" AND ((r.kind = 'C' AND c."id"::text = r.ref) OR (r.kind = 'F' AND c."figure_key" = r.ref)));
    IF bad > 0 THEN RAISE EXCEPTION 'a site version shows a claim or figure it does not cite'; END IF;
  END IF;
  SELECT count(*) INTO bad FROM "site_version_claims" vc JOIN "claims" c ON c."id" = vc."claim_id"
    WHERE vc."version_id" = NEW."id" AND (c."status" <> 'APPROVED' OR c."valid_from" > today OR (c."valid_to" IS NOT NULL AND c."valid_to" < today));
  IF bad > 0 THEN RAISE EXCEPTION 'a site version cites a claim that is not approved and valid today'; END IF;
  IF NEW."status" = 'LIVE' THEN
    SELECT count(*) INTO bad FROM "site_version_claims" vc JOIN "claims" c ON c."id" = vc."claim_id"
      WHERE vc."version_id" = NEW."id" AND (c."category" IN ('KEUANGAN', 'KEMITRAAN') OR (c."figure_key" IS NOT NULL AND NOT (c."figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND c."category" = 'LAINNYA')))
        AND claim_legal_state(c."id", today) <> 'CLEARED';
    IF bad > 0 THEN RAISE EXCEPTION 'a site version cites a claim without a legal clearance'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "quote_cites_valid"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); bad integer;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
  IF NEW."status" = 'PENDING' THEN
    SELECT count(*) INTO bad FROM (
      SELECT (jsonb_path_query(NEW."blocks", '$[*] ? (@.type == "CLAIM").claimId') #>> '{}') AS ref, 'C' AS kind
      UNION ALL SELECT (jsonb_path_query(NEW."blocks", '$[*] ? (@.type == "FIGURE").figureKey') #>> '{}'), 'F') r
      WHERE NOT EXISTS (SELECT 1 FROM "quote_template_claims" tc JOIN "claims" c ON c."id" = tc."claim_id"
        WHERE tc."template_id" = NEW."id" AND ((r.kind = 'C' AND c."id"::text = r.ref) OR (r.kind = 'F' AND c."figure_key" = r.ref)));
    IF bad > 0 THEN RAISE EXCEPTION 'a quote template shows a claim or figure it does not cite'; END IF;
  END IF;
  SELECT count(*) INTO bad FROM "quote_template_claims" tc JOIN "claims" c ON c."id" = tc."claim_id"
    WHERE tc."template_id" = NEW."id" AND (c."status" <> 'APPROVED' OR c."valid_from" > today OR (c."valid_to" IS NOT NULL AND c."valid_to" < today));
  IF bad > 0 THEN RAISE EXCEPTION 'a quote template cites a claim that is not approved and valid today'; END IF;
  IF NEW."status" = 'APPROVED' THEN
    SELECT count(*) INTO bad FROM "quote_template_claims" tc JOIN "claims" c ON c."id" = tc."claim_id"
      WHERE tc."template_id" = NEW."id" AND (c."category" IN ('KEUANGAN', 'KEMITRAAN') OR (c."figure_key" IS NOT NULL AND NOT (c."figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND c."category" = 'LAINNYA')))
        AND claim_legal_state(c."id", today) <> 'CLEARED';
    IF bad > 0 THEN RAISE EXCEPTION 'a quote template cites a claim without a legal clearance'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "video_tayang_cleared"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE bad integer;
BEGIN
  IF NEW."format" <> 'VIDEO' OR NEW."status" <> 'TAYANG' OR OLD."status" = 'TAYANG' THEN RETURN NEW; END IF;
  IF NEW."tayang_url" IS NULL THEN RAISE EXCEPTION 'a video needs its public address to go live'; END IF;
  SELECT count(*) INTO bad FROM "content_claims" cc JOIN "claims" c ON c."id" = cc."claim_id"
    WHERE cc."content_id" = NEW."id" AND (c."category" IN ('KEUANGAN', 'KEMITRAAN') OR (c."figure_key" IS NOT NULL AND NOT (c."figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND c."category" = 'LAINNYA')))
      AND claim_legal_state(c."id", NEW."tayang_on") <> 'CLEARED';
  IF bad > 0 THEN RAISE EXCEPTION 'a video cites a claim without a legal clearance'; END IF;
  RETURN NEW;
END $$;

-- Only what a live page may show: claims cited by a LIVE version, plus the company facts the footer reads (cited or not),
-- APPROVED, started and not ended today (WIB), and not a claim whose newest legal review is anything but CLEARED.
CREATE OR REPLACE VIEW "site_live_claims" AS
SELECT c."id", c."text", c."category"::text AS "category", c."figure_key", c."valid_from", c."valid_to",
       claim_legal_state(c."id", d."today") AS "legal_state", pv."label" AS "prospectus_label", pv."issued_on" AS "prospectus_issued_on"
FROM "claims" c
CROSS JOIN (SELECT to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD') AS "today") d
LEFT JOIN "prospectus_versions" pv ON pv."id" = c."prospectus_version_id"
WHERE c."status" = 'APPROVED' AND c."valid_from" <= d."today" AND (c."valid_to" IS NULL OR c."valid_to" >= d."today")
  AND claim_legal_state(c."id", d."today") IN ('NONE', 'CLEARED')
  AND ((c."figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND c."category" = 'LAINNYA')
       OR EXISTS (SELECT 1 FROM "site_version_claims" vc JOIN "site_page_versions" v ON v."id" = vc."version_id"
                  WHERE vc."claim_id" = c."id" AND v."status" = 'LIVE'));
