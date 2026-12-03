-- AK-5a: the public site in the Desain Akrab look. Three things, none of which publishes anything:
--   1. site_cites_valid also sees the claims and figures the new blocks carry (HERO and CARDS claimId, TABLE cells), so a
--      version cannot enter PENDING or LIVE showing a number it does not cite;
--   2. the seventh fixed page, "depot" (Depot kami);
--   3. a new DRAFT version of "beranda" (the design's composition) and a first DRAFT of "depot". The versions that are LIVE
--      stay live until someone approves a draft through the CMS. Every number reaches these drafts only through a CLAIM or
--      FIGURE block; the drafts hold no digit, and no placeholder.
-- Rollback: DELETE FROM site_page_versions WHERE number = (the new one) AND status = 'DRAFT'; DELETE FROM site_pages WHERE slug = 'depot' (after its draft);
--   then restore site_cites_valid() from 20261129120000_ai15b_site.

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
      WHERE vc."version_id" = NEW."id" AND (c."category" IN ('KEUANGAN', 'KEMITRAAN') OR c."figure_key" IS NOT NULL)
        AND claim_legal_state(c."id", today) <> 'CLEARED';
    IF bad > 0 THEN RAISE EXCEPTION 'a site version cites a claim without a legal clearance'; END IF;
  END IF;
  RETURN NEW;
END $$;

INSERT INTO "site_pages" ("id", "slug") VALUES (gen_random_uuid(), 'depot');

-- The new content, one row per page. The Beranda's number is the next after its newest version. The TABLE is bound to the
-- three new package figure keys (paket.owner.biaya_waralaba, biaya_bangun, luas_minimum): until the registry holds an approved claim for each key the version
-- cannot be submitted (FIGURE_UNRESOLVED). The depot page's CLAIM holds a nil id on purpose for the same reason.
CREATE TEMP TABLE "ak5a_new" AS
SELECT v."slug", v."number"::integer AS "number", v."title", v."meta_title", v."meta_description", v."blocks"::jsonb AS "blocks"
FROM (VALUES
  ('beranda', (SELECT COALESCE(max(x."number"), 0) + 1 FROM "site_page_versions" x JOIN "site_pages" q ON q."id" = x."page_id" WHERE q."slug" = 'beranda'),
   'Buka depot air minum isi ulang HYDROMART di lingkungan Anda', 'Hydromart: waralaba depot air minum isi ulang',
   'Waralaba depot air minum isi ulang dari PT Indowater Air Minum: lima tahap dari konsultasi sampai depot buka.',
   '[{"type":"HERO","title":"Buka depot air minum isi ulang HYDROMART di lingkungan Anda","text":"Waralaba dari PT Indowater Air Minum. Lima tahap dari konsultasi sampai depot buka. Prospektus Anda terima sebelum perjanjian ditandatangani."},{"type":"HEADING","level":2,"text":"Bagaimana cara kerja waralaba HYDROMART?","id":"cara-kerja"},{"type":"STEPS","items":[{"title":"Konsultasi","text":"Bicara dengan tim kami tentang lokasi dan kesiapan Anda."},{"title":"Survei lokasi","text":"Tim kami menilai lokasi yang Anda usulkan."},{"title":"Prospektus diserahkan","text":"Anda menerima prospektus sebelum perjanjian ditandatangani."},{"title":"Perjanjian dan pembangunan","text":"Perjanjian ditandatangani, lalu depot dibangun sesuai standar."},{"title":"Pelatihan dan buka","text":"Anda dan tim depot dilatih, lalu depot mulai melayani."}]},{"type":"HEADING","level":2,"text":"Berapa biaya tiap paket?","id":"paket"},{"type":"TABLE","caption":"Semua angka diambil dari prospektus. Kami tidak menjanjikan hasil usaha; hasil tiap depot berbeda tergantung lokasi dan pengelolaan.","columns":["Paket","Biaya waralaba","Perkiraan biaya pembangunan","Ukuran lokasi minimum"],"rows":[{"label":"Paket Owner","cells":[{"figureKey":"paket.owner.biaya_waralaba"},{"figureKey":"paket.owner.biaya_bangun"},{"figureKey":"paket.owner.luas_minimum"}]}]},{"type":"HEADING","level":2,"text":"Apa yang ada di prospektus?","id":"prospektus"},{"type":"LIST","items":["Prospektus diserahkan sebelum perjanjian ditandatangani.","Berisi profil PT Indowater Air Minum, rincian biaya, hak dan kewajiban mitra.","Tanyakan apa saja kepada tim kami sebelum Anda menandatangani."]},{"type":"HEADING","level":2,"text":"Siapa di balik HYDROMART?","id":"siapa"},{"type":"CARDS","items":[{"title":"PT Indowater Air Minum","text":"Pemilik merek dan pemberi waralaba HYDROMART."},{"title":"PT Hydromart Kelola Profesional","text":"Mengelola depot milik sendiri dan membantu operasional depot mitra."},{"title":"Uji lab air rutin","text":"Setiap depot diuji secara berkala."}]},{"type":"HEADING","level":2,"text":"Pertanyaan yang sering diajukan","id":"faq"},{"type":"FAQ","items":[{"q":"Berapa biaya membuka depot?","a":"Biaya mengikuti paket yang Anda pilih. Angka resminya ada di prospektus yang dijelaskan tim kami saat konsultasi."},{"q":"Apakah hasil usaha bisa dipastikan?","a":"Tidak. Hasil tiap depot berbeda, bergantung pada lokasi dan cara depot dikelola."},{"q":"Berapa lama dari konsultasi sampai depot buka?","a":"Lamanya bergantung pada lokasi dan perizinan. Tim kami menjelaskan tahapan dan perkiraan waktunya saat konsultasi."}]},{"type":"HEADING","level":2,"text":"Jadwalkan konsultasi","id":"kontak"},{"type":"PARAGRAPH","text":"Isi data singkat ini. Konsultasi tanpa biaya dan tanpa kewajiban."}]'),
  ('depot', 1, 'Depot kami', 'Depot kami | Hydromart',
   'Depot HYDROMART yang beroperasi dan dikelola PT Hydromart Kelola Profesional bersama mitra waralaba.',
   '[{"type":"PARAGRAPH","text":"Depot HYDROMART dikelola PT Hydromart Kelola Profesional dan mitra waralaba."},{"type":"CLAIM","claimId":"00000000-0000-4000-8000-000000000000"},{"type":"CTA","kind":"KONSULTASI"}]')
) AS v("slug", "number", "title", "meta_title", "meta_description", "blocks");

-- Beranda, case 1: its open version is still the untouched seed (a DRAFT nobody edited or submitted, blocks equal to the
-- seed's, jsonb to jsonb): that draft is replaced in place. Nobody's work is overwritten: any other draft stays as it is.
UPDATE "site_page_versions" v SET "title" = n."title", "meta_title" = n."meta_title", "meta_description" = n."meta_description", "blocks" = n."blocks"
FROM "site_pages" p, "ak5a_new" n
WHERE p."slug" = 'beranda' AND n."slug" = 'beranda' AND v."page_id" = p."id" AND v."status" = 'DRAFT' AND v."last_edited_by" IS NULL AND v."submitted_at" IS NULL
  AND v."blocks" = '[{"type":"PARAGRAPH","text":"Hydromart membantu calon mitra membuka dan menjalankan depot dengan pedoman, aplikasi, dan pendampingan dari Indowater."},{"type":"CTA","kind":"PELUANG"},{"type":"CTA","kind":"KONSULTASI"},{"type":"HEADING","level":2,"text":"Bagaimana prosesnya"},{"type":"STEPS","items":["Konsultasi","Penjelasan prospektus","Kunjungan lokasi","Keputusan Anda"]}]'::jsonb;

-- Case 2 (no open version at all): insert the new version. Case 3 (an open version someone has worked on, or that is
-- pending or approved, or the seed replaced above): nothing is added, because a page holds at most one open version
-- (site_page_versions_one_open). The depot page is new, so it always gets its draft.
INSERT INTO "site_page_versions" ("id", "page_id", "number", "title", "meta_title", "meta_description", "blocks", "created_by")
SELECT gen_random_uuid(), p."id", n."number", n."title", n."meta_title", n."meta_description", n."blocks", '00000000-0000-4000-8000-000000000015'
FROM "site_pages" p JOIN "ak5a_new" n ON n."slug" = p."slug"
WHERE NOT EXISTS (SELECT 1 FROM "site_page_versions" o WHERE o."page_id" = p."id" AND o."status" IN ('DRAFT', 'REJECTED', 'PENDING', 'APPROVED'));

DROP TABLE "ak5a_new";
