-- The 30 Nov 2026 entity correction for "Tentang Kelola": PT Indowater Air Minum (FRANCHISOR) offers the franchise, and PT Hydromart Kelola
-- Profesional (OPERATOR) runs the depots and recruits for them. The text is the sentence set on 30 Nov 2026 in the lawyer pack (Topik 4).
-- The seed said "adalah bagian dari Hydromart ... kemitraan dan rekrutmen".
-- Case 1 only: the page's open version is a DRAFT nobody edited or submitted, and its blocks equal the seed's (jsonb to jsonb): that
-- draft's blocks and meta description are replaced in place. In every other state nothing changes: no new version, nothing overwritten.
-- Rollback: UPDATE site_page_versions SET blocks = <the seed blocks of 20261129120000_ai15b_site>, meta_description = <its meta description> WHERE (the same conditions).

UPDATE "site_page_versions" v SET
  "blocks" = '[{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional (Kelola) adalah perusahaan yang mengelola depot HYDROMART. Waralaba Hydromart ditawarkan oleh PT Indowater Air Minum. Hubungi kami untuk rekrutmen; untuk kemitraan waralaba, isi formulir Konsultasi."},{"type":"CTA","kind":"KONSULTASI"}]'::jsonb,
  "meta_description" = 'Kenali PT Hydromart Kelola Profesional, perusahaan yang mengelola depot HYDROMART.'
FROM "site_pages" p
WHERE p."slug" = 'kelola' AND v."page_id" = p."id" AND v."status" = 'DRAFT' AND v."last_edited_by" IS NULL AND v."submitted_at" IS NULL
  AND v."blocks" = '[{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional, disebut Kelola, adalah bagian dari Hydromart. Hubungi kami untuk kemitraan dan rekrutmen."},{"type":"CTA","kind":"KONSULTASI"}]'::jsonb;
