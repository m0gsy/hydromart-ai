-- The 30 Nov 2026 entity correction for "Tentang Kelola": PT Indowater Air Minum (FRANCHISOR) sells the franchise, PT Hydromart Kelola
-- Profesional (OPERATOR) runs the depots, and the page has no recruitment channel. The seed said "adalah bagian dari Hydromart ... kemitraan
-- dan rekrutmen".
-- Case 1 only: the page's open version is a DRAFT nobody edited or submitted, and its blocks equal the seed's (jsonb to jsonb): that
-- draft's blocks and meta description are replaced in place. In every other state nothing changes: no new version, nothing overwritten.
-- Rollback: UPDATE site_page_versions SET blocks = <the seed blocks of 20261129120000_ai15b_site>, meta_description = <its meta description> WHERE (the same conditions).

UPDATE "site_page_versions" v SET
  "blocks" = '[{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional, disebut Kelola, mengelola depot HYDROMART."},{"type":"PARAGRAPH","text":"Untuk kemitraan waralaba, hubungi PT Indowater Air Minum lewat halaman konsultasi."},{"type":"CTA","kind":"KONSULTASI"}]'::jsonb,
  "meta_description" = 'Kenali PT Hydromart Kelola Profesional, pengelola depot HYDROMART, dan cara menghubungi PT Indowater Air Minum untuk kemitraan.'
FROM "site_pages" p
WHERE p."slug" = 'kelola' AND v."page_id" = p."id" AND v."status" = 'DRAFT' AND v."last_edited_by" IS NULL AND v."submitted_at" IS NULL
  AND v."blocks" = '[{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional, disebut Kelola, adalah bagian dari Hydromart. Hubungi kami untuk kemitraan dan rekrutmen."},{"type":"CTA","kind":"KONSULTASI"}]'::jsonb;
