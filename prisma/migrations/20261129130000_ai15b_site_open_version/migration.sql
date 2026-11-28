-- AI-15 (PR-S2): a page has at most one unfinished version (DRAFT, REJECTED, PENDING or APPROVED), held by the database
-- as the CMS service promises (startVersion). A LIVE and a RETIRED version are not unfinished, so a LIVE page may have one next draft.
-- Rollback: DROP INDEX "site_page_versions_one_open";

-- CreateIndex
CREATE UNIQUE INDEX "site_page_versions_one_open" ON "site_page_versions"("page_id") WHERE "status" IN ('DRAFT', 'REJECTED', 'PENDING', 'APPROVED');
