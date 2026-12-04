-- The 30 Nov 2026 entity correction for "Tentang Indowater": PT Indowater Air Minum is the brand owner and the franchisor (FRANCHISOR),
-- and it controls the calon mitra data. The first paragraph is the sentence set on 30 Nov 2026 in the lawyer pack (Topik 4).
-- The seed said "Indowater adalah perusahaan di balik merek Hydromart." The second paragraph and the CTA stay as seeded.
-- Case 1 only: the page's open version is a DRAFT nobody edited or submitted, and its blocks equal the seed's (jsonb to jsonb): that
-- draft's blocks and meta description are replaced in place. In every other state nothing changes: no new version, nothing overwritten.
-- Rollback: UPDATE site_page_versions SET blocks = <the seed blocks of 20261129120000_ai15b_site>, meta_description = <its meta description> WHERE (the same conditions).

UPDATE "site_page_versions" v SET
  "blocks" = '[{"type":"PARAGRAPH","text":"PT Indowater Air Minum adalah pemilik merek dan pemberi waralaba Hydromart, serta pengelola data calon mitra."},{"type":"PARAGRAPH","text":"Untuk pertanyaan tentang kemitraan, hubungi tim kami lewat halaman konsultasi."},{"type":"CTA","kind":"KONSULTASI"}]'::jsonb,
  "meta_description" = 'Kenali PT Indowater Air Minum, pemilik merek dan pemberi waralaba Hydromart, serta cara menghubungi tim kemitraan.'
FROM "site_pages" p
WHERE p."slug" = 'tentang' AND v."page_id" = p."id" AND v."status" = 'DRAFT' AND v."last_edited_by" IS NULL AND v."submitted_at" IS NULL
  AND v."blocks" = '[{"type":"PARAGRAPH","text":"Indowater adalah perusahaan di balik merek Hydromart."},{"type":"PARAGRAPH","text":"Untuk pertanyaan tentang kemitraan, hubungi tim kami lewat halaman konsultasi."},{"type":"CTA","kind":"KONSULTASI"}]'::jsonb;
