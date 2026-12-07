-- The public site's role (ai_site) reads site_live_claims, and the view called claim_legal_state(), a SECURITY INVOKER
-- function that reads legal_review_items and legal_reviews. A view checks the tables it names against its owner, but a
-- function it calls runs as the caller. ai_site rightly has no grant on the legal tables, so at the go-live of
-- depothydromart.id (7 Dec 2026) every page failed with "permission denied for table legal_review_items". The footer's
-- company facts (20261218100000_company_facts) put the view on every page. CI never had an ai_site role to show it.
-- The rule keeps one copy: site_claim_legal_state() runs claim_legal_state() as its owner, and only a role that may read
-- the view may run it. ai_site still has no grant on any legal table.
-- Rollback: CREATE OR REPLACE VIEW site_live_claims from 20261218100000_company_facts, then
-- DROP FUNCTION site_claim_legal_state(uuid, text).

CREATE FUNCTION "site_claim_legal_state"(p_claim_id uuid, p_day text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT claim_legal_state(p_claim_id, p_day)
$$;

-- The same view as 20261218100000_company_facts, calling the definer wrapper (grants are kept by CREATE OR REPLACE).
CREATE OR REPLACE VIEW "site_live_claims" AS
SELECT c."id", c."text", c."category"::text AS "category", c."figure_key", c."valid_from", c."valid_to",
       site_claim_legal_state(c."id", d."today") AS "legal_state", pv."label" AS "prospectus_label", pv."issued_on" AS "prospectus_issued_on"
FROM "claims" c
CROSS JOIN (SELECT to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD') AS "today") d
LEFT JOIN "prospectus_versions" pv ON pv."id" = c."prospectus_version_id"
WHERE c."status" = 'APPROVED' AND c."valid_from" <= d."today" AND (c."valid_to" IS NULL OR c."valid_to" >= d."today")
  AND site_claim_legal_state(c."id", d."today") IN ('NONE', 'CLEARED')
  AND ((c."figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND c."category" = 'LAINNYA')
       OR EXISTS (SELECT 1 FROM "site_version_claims" vc JOIN "site_page_versions" v ON v."id" = vc."version_id"
                  WHERE vc."claim_id" = c."id" AND v."status" = 'LIVE'));

-- Whoever may read the view may run its helper (ai_app, and ai_site where it exists); nobody else.
DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "site_claim_legal_state"(uuid, text) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'site_live_claims' AND privilege_type = 'SELECT'
      AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.site_claim_legal_state(uuid, text) TO %I', r.grantee);
  END LOOP;
END $$;
