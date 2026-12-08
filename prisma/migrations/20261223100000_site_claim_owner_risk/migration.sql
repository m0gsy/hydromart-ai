-- Owner decision, 8 Dec 2026: for the public site only, the owner (SUPER_ADMIN) may record "risiko diterima" PER CLAIM as an alternative to
-- the lawyer clearance, for ONE kind of claim: a partnership or price claim (category KEMITRAAN or HARGA), never KEUANGAN (profit, return,
-- payback), never an HQ assumption (source ASUMSI_HQ). It mirrors the ad gate (20261222100000_ads_owner_risk).
-- A cited claim then counts as cleared for "Tayangkan" (the site_cites_valid LIVE check) when claim_legal_state() is CLEARED, or is NONE and a
-- CURRENT acceptance exists: not revoked, under statement version '2026-12-08', recorded against the claim's present approved_at (a
-- replacement is a new claim, so it has none). That rule lives in ONE function, claim_site_cleared(); src/lib/claims/rules.ts claimSiteCleared
-- is its twin. A lawyer review that exists with any outcome other than CLEARED is never overridden (state NONE only).
-- The version is pinned here and in src/lib/claims/rules.ts (SITE_RISK_VERSION): a new statement means a new version in both places, and the
-- old acceptances then stop counting. This is NOT a legal review: nothing here reads or writes legal_reviews or legal_review_items.
-- claim_legal_state(), quotes, invoices, video and ads are untouched.
-- The public renderer (src/site/render.ts) leaves out a legal-required claim whose legal_state is not CLEARED, so site_live_claims now
-- reports legal_state 'SITE_RISK' for a claim whose raw state is NONE and that claim_site_cleared() passes (the row filter still reads the raw
-- state IN ('NONE','CLEARED')); the renderer treats CLEARED and SITE_RISK as cleared. The role that reads the view (ai_site) has no grant on
-- claim_site_risk or the legal tables, so the view calls the SECURITY DEFINER wrapper site_claim_site_cleared(), as it does site_claim_legal_state().
-- Revoking blocks NEW "Tayangkan" (the trigger fires on the move into LIVE). A page already LIVE stays LIVE as a record, but a revoked
-- claim reports NONE again, so the public page leaves that number out at its next render; "Tarik" takes the whole page off.
-- Trail: claim_site_risk rows are never deleted; once written only revoked_by / revoked_at may be set (once).
-- Rollback (nothing else refers to them): restore site_cites_valid from 20261218100000_company_facts,
-- and site_live_claims from 20261219100000_site_claims_definer, then DROP FUNCTION site_claim_site_cleared(uuid, text);
-- DROP TABLE claim_site_risk; DROP FUNCTION claim_site_cleared(uuid, text), claim_site_risk_guard().

CREATE TABLE "claim_site_risk" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "claim_id" UUID NOT NULL,
    "accepted_by" UUID NOT NULL,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "statement_version" TEXT NOT NULL,
    "claim_approved_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_by" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    CONSTRAINT "claim_site_risk_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "claim_site_risk_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "claim_site_risk_version" CHECK ("statement_version" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
    CONSTRAINT "claim_site_risk_revoked_shape" CHECK (("revoked_by" IS NULL) = ("revoked_at" IS NULL))
);
-- At most one unrevoked acceptance per claim: revoke first.
CREATE UNIQUE INDEX "claim_site_risk_one_open" ON "claim_site_risk"("claim_id") WHERE "revoked_at" IS NULL;

CREATE OR REPLACE FUNCTION "claim_site_risk_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); c record;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a site risk acceptance is never deleted; revoke it'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."revoked_at" IS NOT NULL OR NEW."revoked_at" IS NULL OR NEW."revoked_by" IS NULL
       OR (NEW."id", NEW."claim_id", NEW."accepted_by", NEW."accepted_at", NEW."statement_version", NEW."claim_approved_at")
          IS DISTINCT FROM (OLD."id", OLD."claim_id", OLD."accepted_by", OLD."accepted_at", OLD."statement_version", OLD."claim_approved_at") THEN
      RAISE EXCEPTION 'a site risk acceptance can only be revoked, once';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."revoked_at" IS NOT NULL THEN RAISE EXCEPTION 'a site risk acceptance starts unrevoked'; END IF;
  SELECT * INTO c FROM "claims" WHERE "id" = NEW."claim_id";
  IF NOT FOUND OR c."status" <> 'APPROVED' OR (c."valid_to" IS NOT NULL AND c."valid_to" < today) THEN
    RAISE EXCEPTION 'the risk is accepted only for an approved claim that is still valid';
  END IF;
  IF c."category" NOT IN ('KEMITRAAN', 'HARGA') OR c."source_kind" = 'ASUMSI_HQ'
     OR NOT (c."category" = 'KEMITRAAN' OR c."figure_key" IS NOT NULL) THEN
    RAISE EXCEPTION 'the risk is accepted only for a legal-required partnership or price claim that is not an HQ assumption';
  END IF;
  IF claim_legal_state(c."id", today) <> 'NONE' THEN RAISE EXCEPTION 'the risk is accepted only for a claim with no legal review'; END IF;
  IF NEW."accepted_by" = c."approved_by" THEN RAISE EXCEPTION 'the risk is accepted by someone other than the claim''s approver'; END IF;
  IF NEW."claim_approved_at" IS DISTINCT FROM c."approved_at" THEN RAISE EXCEPTION 'the risk is recorded against the claim''s approval'; END IF;
  IF NEW."statement_version" <> '2026-12-08' THEN RAISE EXCEPTION 'the risk is accepted under the current statement version'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "claim_site_risk_guard" BEFORE INSERT OR UPDATE OR DELETE ON "claim_site_risk" FOR EACH ROW EXECUTE FUNCTION "claim_site_risk_guard"();

-- The one rule: cleared by a lawyer, or (no review at all and) the owner's current acceptance. SECURITY INVOKER like claim_legal_state().
CREATE OR REPLACE FUNCTION "claim_site_cleared"(p_claim_id uuid, p_day text) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE claim_legal_state(p_claim_id, p_day)
    WHEN 'CLEARED' THEN true
    WHEN 'NONE' THEN EXISTS (SELECT 1 FROM "claim_site_risk" r JOIN "claims" c ON c."id" = r."claim_id"
      WHERE r."claim_id" = p_claim_id AND r."revoked_at" IS NULL AND r."statement_version" = '2026-12-08' AND r."claim_approved_at" = c."approved_at")
    ELSE false END
$$;

-- Same as 20261218100000_company_facts, the LIVE check calling claim_site_cleared().
CREATE OR REPLACE FUNCTION "site_cites_valid"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); bad integer;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED', 'LIVE') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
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
        AND NOT claim_site_cleared(c."id", today);
    IF bad > 0 THEN RAISE EXCEPTION 'a site version cites a claim without a legal clearance'; END IF;
  END IF;
  RETURN NEW;
END $$;

-- Never deleted or truncated, by any role (UPDATE stays: the revoke needs it, and the guard allows nothing else).
CREATE TRIGGER "claim_site_risk_no_truncate" BEFORE TRUNCATE ON "claim_site_risk" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'claim_site_risk' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE DELETE, TRUNCATE ON public.%I FROM %I', 'claim_site_risk', r.grantee);
  END LOOP;
END $$;

-- The public view's wrapper: runs claim_site_cleared() as its owner, only for a role that may read the view.
CREATE FUNCTION "site_claim_site_cleared"(p_claim_id uuid, p_day text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT claim_site_cleared(p_claim_id, p_day)
$$;

-- Same view as 20261219100000_site_claims_definer; legal_state is SITE_RISK for a NONE claim the owner accepted (grants kept by CREATE OR REPLACE).
CREATE OR REPLACE VIEW "site_live_claims" AS
SELECT c."id", c."text", c."category"::text AS "category", c."figure_key", c."valid_from", c."valid_to",
       CASE WHEN s."raw" = 'NONE' AND site_claim_site_cleared(c."id", d."today") THEN 'SITE_RISK' ELSE s."raw" END AS "legal_state",
       pv."label" AS "prospectus_label", pv."issued_on" AS "prospectus_issued_on"
FROM "claims" c
CROSS JOIN (SELECT to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD') AS "today") d
CROSS JOIN LATERAL (SELECT site_claim_legal_state(c."id", d."today") AS "raw") s
LEFT JOIN "prospectus_versions" pv ON pv."id" = c."prospectus_version_id"
WHERE c."status" = 'APPROVED' AND c."valid_from" <= d."today" AND (c."valid_to" IS NULL OR c."valid_to" >= d."today")
  AND s."raw" IN ('NONE', 'CLEARED')
  AND ((c."figure_key" IN ('perusahaan.stpw', 'perusahaan.alamat') AND c."category" = 'LAINNYA')
       OR EXISTS (SELECT 1 FROM "site_version_claims" vc JOIN "site_page_versions" v ON v."id" = vc."version_id"
                  WHERE vc."claim_id" = c."id" AND v."status" = 'LIVE'));

DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "site_claim_site_cleared"(uuid, text) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'site_live_claims' AND privilege_type = 'SELECT'
      AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.site_claim_site_cleared(uuid, text) TO %I', r.grantee);
  END LOOP;
END $$;
