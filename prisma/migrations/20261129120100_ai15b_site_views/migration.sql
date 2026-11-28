-- AI-15 (PR-S1): what the public site may read. The site service connects (PR-S5) as a role `ai_site` that can
-- SELECT these two views and write only the hit counts: no claim drafts, no person ids, no staff table.
-- Views run with their owner's rights, so the role needs nothing on the tables behind them.
-- Rollback: DROP VIEW site_live_pages, site_live_claims.

-- The LIVE version of each page, and nothing else (the preview of a draft reads the tables in the staff container).
CREATE VIEW "site_live_pages" AS
SELECT p."slug", p."title", v."meta_title", v."meta_description", v."blocks", v."live_from"
FROM "site_pages" p JOIN "site_page_versions" v ON v."page_id" = p."id" AND v."status" = 'LIVE';

-- The claims a page may carry today (WIB): APPROVED and not ended, with their legal state on this day and the
-- prospectus version an official figure follows. The renderer decides what a page may show from legal_state.
CREATE VIEW "site_live_claims" AS
SELECT c."id", c."text", c."category"::text AS "category", c."figure_key", c."valid_from", c."valid_to",
       claim_legal_state(c."id", d."today") AS "legal_state", pv."label" AS "prospectus_label", pv."issued_on" AS "prospectus_issued_on"
FROM "claims" c
CROSS JOIN (SELECT to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD') AS "today") d
LEFT JOIN "prospectus_versions" pv ON pv."id" = c."prospectus_version_id"
WHERE c."status" = 'APPROVED' AND (c."valid_to" IS NULL OR c."valid_to" >= d."today");

-- Granted only when the role exists, so CI (no such role) and the box before PR-S5 both migrate cleanly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_site') THEN
    GRANT SELECT ON "site_live_pages", "site_live_claims" TO "ai_site";
    GRANT SELECT, INSERT, UPDATE ON "site_daily_hits" TO "ai_site";
  END IF;
END $$;
