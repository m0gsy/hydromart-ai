-- AI-15 (PR-S1): the public site hydromart.id. Brand data, network-wide: no calon mitra or customer data, so no
-- row level security (like claims). Six fixed pages, each with versions whose words are typed blocks; a number
-- reaches a page only through a claim the registry approved, and the database holds that (site_cites_valid).
-- Rollback (newest migration first: the views migration's rollback runs before this one; nothing else refers to it):
-- DROP TABLE site_daily_hits, site_version_claims, site_page_versions, site_pages;
-- DROP FUNCTION site_version_transition(), site_cites_valid(), site_version_claims_editable(), site_version_deletable();
-- DROP TYPE "SiteVersionStatus";

-- CreateEnum
CREATE TYPE "SiteVersionStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'LIVE', 'RETIRED');

-- CreateTable
CREATE TABLE "site_pages" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,

    CONSTRAINT "site_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_page_versions" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "SiteVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "meta_title" TEXT NOT NULL,
    "meta_description" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "last_edited_by" UUID,
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "reject_note" TEXT,
    "live_from" TIMESTAMPTZ(3),
    "retired_by" UUID,
    "retired_at" TIMESTAMPTZ(3),
    "retired_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_page_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_version_claims" (
    "version_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,

    CONSTRAINT "site_version_claims_pkey" PRIMARY KEY ("version_id", "claim_id")
);

-- CreateTable
CREATE TABLE "site_daily_hits" (
    "day" CHAR(10) NOT NULL,
    "path" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "referrer_host" TEXT NOT NULL DEFAULT '',
    "device" TEXT NOT NULL DEFAULT '',
    "hits" INTEGER NOT NULL,

    CONSTRAINT "site_daily_hits_pkey" PRIMARY KEY ("day", "path", "kind", "referrer_host", "device")
);

-- CreateIndex
CREATE UNIQUE INDEX "site_pages_slug_key" ON "site_pages"("slug");
CREATE UNIQUE INDEX "site_page_versions_page_id_number_key" ON "site_page_versions"("page_id", "number");
-- A page has at most one LIVE version.
CREATE UNIQUE INDEX "site_page_versions_one_live" ON "site_page_versions"("page_id") WHERE "status" = 'LIVE';

-- AddForeignKey
ALTER TABLE "site_page_versions" ADD CONSTRAINT "site_page_versions_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "site_pages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "site_version_claims" ADD CONSTRAINT "site_version_claims_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "site_page_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_version_claims" ADD CONSTRAINT "site_version_claims_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The shapes the code checks, held by the database as well. The banned wording is the claims' own list
-- (claims_banned_wording), read over the page's words.
ALTER TABLE "site_pages" ADD CONSTRAINT "site_pages_shape" CHECK (
  "slug" ~ '^[a-z]{3,20}$');
ALTER TABLE "site_page_versions" ADD CONSTRAINT "site_page_versions_shape" CHECK (
  "number" >= 1 AND length("title") BETWEEN 1 AND 120 AND length("meta_title") BETWEEN 1 AND 60 AND length("meta_description") BETWEEN 1 AND 160
  AND jsonb_typeof("blocks") = 'array' AND octet_length("blocks"::text) <= 20480
  AND ("reject_note" IS NULL OR length("reject_note") <= 300) AND ("retired_note" IS NULL OR length("retired_note") <= 300));
ALTER TABLE "site_page_versions" ADD CONSTRAINT "site_page_versions_banned_wording" CHECK (
  ("title" || ' ' || "meta_title" || ' ' || "meta_description" || ' ' || "blocks"::text) !~* ('\m(' || replace('pasti untung|untung pasti|dijamin|bebas risiko|tanpa risiko|penghasilan pasti|balik modal pasti|kaya raya|passive income|testimoni|kesaksian|kata pelanggan|kata mitra', ' ', '[[:space:]\u00a0]+') || '|inves' || 't(or|asi))'));
ALTER TABLE "site_page_versions" ADD CONSTRAINT "site_page_versions_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "decided_by" IS NULL AND "decided_at" IS NULL AND "submitted_at" IS NULL AND "live_from" IS NULL AND "retired_at" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_from" IS NULL AND "retired_at" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND length("reject_note") BETWEEN 1 AND 300 AND "live_from" IS NULL AND "retired_at" IS NULL
    WHEN 'APPROVED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_from" IS NULL AND "retired_at" IS NULL
    WHEN 'LIVE' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_from" IS NOT NULL AND "retired_at" IS NULL
    ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_from" IS NOT NULL AND "retired_by" IS NOT NULL AND "retired_at" IS NOT NULL AND "retired_note" IS NOT NULL AND length("retired_note") BETWEEN 1 AND 300
  END);
-- An approval is by a second person: never who wrote, submitted or last edited the page.
ALTER TABLE "site_page_versions" ADD CONSTRAINT "site_page_versions_second_person" CHECK (
  "status" NOT IN ('APPROVED', 'LIVE', 'RETIRED') OR ("decided_by" IS DISTINCT FROM "created_by" AND "decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"));
ALTER TABLE "site_daily_hits" ADD CONSTRAINT "site_daily_hits_shape" CHECK (
  "day" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND "kind" IN ('VIEW', 'WA_CLICK', 'FORM_SENT')
  AND length("path") BETWEEN 1 AND 200 AND length("referrer_host") <= 100 AND length("device") <= 20 AND "hits" >= 0);

-- A new version is always a DRAFT (new_row_is_draft is AI-30's function): the update triggers hold every later step.
CREATE TRIGGER "site_page_versions_new_is_draft" BEFORE INSERT ON "site_page_versions" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- A version moves only along DRAFT/REJECTED -> PENDING -> APPROVED/REJECTED -> LIVE -> RETIRED, and a version
-- that was submitted keeps its words (editing means going back through a rejection). The one extra step is
-- APPROVED -> REJECTED, when a claim it cites was withdrawn: it then needs a fresh approval.
CREATE FUNCTION "site_version_transition"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'REJECTED') AND NEW."status" = 'PENDING')
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'LIVE')
    OR (OLD."status" = 'LIVE' AND NEW."status" = 'RETIRED')
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'REJECTED' AND EXISTS (
         SELECT 1 FROM "site_version_claims" vc JOIN "claims" c ON c."id" = vc."claim_id" WHERE vc."version_id" = OLD."id" AND c."status" <> 'APPROVED'))) THEN
    RAISE EXCEPTION 'a site version cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" IN ('PENDING', 'APPROVED', 'LIVE', 'RETIRED') AND (
       NEW."page_id" IS DISTINCT FROM OLD."page_id" OR NEW."number" IS DISTINCT FROM OLD."number"
    OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."meta_title" IS DISTINCT FROM OLD."meta_title" OR NEW."meta_description" IS DISTINCT FROM OLD."meta_description"
    OR NEW."blocks" IS DISTINCT FROM OLD."blocks") THEN
    RAISE EXCEPTION 'a submitted site version keeps its words';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "site_version_transition" BEFORE UPDATE ON "site_page_versions" FOR EACH ROW EXECUTE FUNCTION "site_version_transition"();

-- Only a DRAFT or REJECTED version may be deleted: a submitted, approved, live or retired one is the record.
CREATE FUNCTION "site_version_deletable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" NOT IN ('DRAFT', 'REJECTED') THEN RAISE EXCEPTION 'a % site version is never deleted', OLD."status"; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "site_version_deletable" BEFORE DELETE ON "site_page_versions" FOR EACH ROW EXECUTE FUNCTION "site_version_deletable"();

-- The database's own hold on "a page carries only claims the registry approved": a version enters PENDING,
-- APPROVED or LIVE only if every claim it cites is APPROVED and valid on that WIB day, and LIVE also only if
-- every legal-required claim (finance, partnership, any official figure) is CLEARED by the legal review record
-- (claim_legal_state, AI-15 PR-A1). The service writes site_version_claims from the CLAIM and FIGURE blocks.
CREATE FUNCTION "site_cites_valid"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); bad integer;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED', 'LIVE') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
  -- Every CLAIM and FIGURE block must have its citation row (a FIGURE through the claim holding its key), or the
  -- checks below would pass over a claim the page shows.
  IF NEW."status" IN ('PENDING', 'LIVE') THEN
    SELECT count(*) INTO bad FROM (
      SELECT (jsonb_path_query(NEW."blocks", '$[*] ? (@.type == "CLAIM").claimId') #>> '{}') AS ref, 'C' AS kind
      UNION ALL SELECT (jsonb_path_query(NEW."blocks", '$[*] ? (@.type == "FIGURE").figureKey') #>> '{}'), 'F') r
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
CREATE TRIGGER "site_cites_valid" BEFORE UPDATE ON "site_page_versions" FOR EACH ROW EXECUTE FUNCTION "site_cites_valid"();

-- What a version cites is fixed once it is submitted: a citation is added or removed only while the version is a
-- DRAFT or REJECTED (a version deleted with its citations is let through).
CREATE FUNCTION "site_version_claims_editable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "SiteVersionStatus";
BEGIN
  SELECT "status" INTO s FROM "site_page_versions" WHERE "id" = COALESCE(NEW."version_id", OLD."version_id");
  IF FOUND AND s NOT IN ('DRAFT', 'REJECTED') THEN RAISE EXCEPTION 'the claims a submitted site version cites cannot change'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "site_version_claims_editable" BEFORE INSERT OR DELETE ON "site_version_claims" FOR EACH ROW EXECUTE FUNCTION "site_version_claims_editable"();

-- The six fixed pages, each with a first DRAFT version of skeleton copy. Every number comes only through a
-- CLAIM or FIGURE block: the skeleton holds no digit. The two FIGURE keys on "peluang" are placeholders: the
-- approval step of the CMS (PR-S2) must resolve every key to a real approved claim before the page can go live. The author is a fixed
-- system id, so a person can approve it.
INSERT INTO "site_pages" ("id", "slug") VALUES
  (gen_random_uuid(), 'beranda'), (gen_random_uuid(), 'tentang'), (gen_random_uuid(), 'peluang'),
  (gen_random_uuid(), 'faq'), (gen_random_uuid(), 'konsultasi'), (gen_random_uuid(), 'kelola');

INSERT INTO "site_page_versions" ("id", "page_id", "number", "title", "meta_title", "meta_description", "blocks", "created_by")
SELECT gen_random_uuid(), p."id", 1, v."title", v."meta_title", v."meta_description", v."blocks"::jsonb, '00000000-0000-4000-8000-000000000015'
FROM "site_pages" p JOIN (VALUES
  ('beranda', 'Kemitraan depot air minum isi ulang, dijalankan dengan sistem.', 'Hydromart: kemitraan depot air minum isi ulang',
   'Hydromart membantu calon mitra membuka dan menjalankan depot air minum isi ulang dengan pedoman, aplikasi, dan pendampingan dari Indowater.',
   '[{"type":"PARAGRAPH","text":"Hydromart membantu calon mitra membuka dan menjalankan depot dengan pedoman, aplikasi, dan pendampingan dari Indowater."},{"type":"CTA","kind":"PELUANG"},{"type":"CTA","kind":"KONSULTASI"},{"type":"HEADING","level":2,"text":"Bagaimana prosesnya"},{"type":"STEPS","items":["Konsultasi","Penjelasan prospektus","Kunjungan lokasi","Keputusan Anda"]}]'),
  ('tentang', 'Tentang Indowater', 'Tentang Indowater | Hydromart',
   'Indowater adalah perusahaan di balik merek Hydromart. Kenali perusahaan dan cara menghubungi tim kemitraan.',
   '[{"type":"PARAGRAPH","text":"Indowater adalah perusahaan di balik merek Hydromart."},{"type":"PARAGRAPH","text":"Untuk pertanyaan tentang kemitraan, hubungi tim kami lewat halaman konsultasi."},{"type":"CTA","kind":"KONSULTASI"}]'),
  ('peluang', 'Peluang dan paket kemitraan', 'Peluang dan paket kemitraan Hydromart',
   'Paket kemitraan depot Hydromart untuk calon mitra, dengan angka yang mengikuti prospektus yang berlaku.',
   '[{"type":"PARAGRAPH","text":"Berikut paket kemitraan Hydromart untuk calon mitra. Setiap angka mengikuti prospektus yang berlaku."},{"type":"HEADING","level":2,"text":"Paket kemitraan"},{"type":"FIGURE","figureKey":"paket.owner.modal"},{"type":"FIGURE","figureKey":"paket.owner.bep"},{"type":"CTA","kind":"KONSULTASI"}]'),
  ('faq', 'Pertanyaan yang sering diajukan', 'Pertanyaan umum calon mitra | Hydromart',
   'Jawaban atas pertanyaan yang sering diajukan calon mitra tentang kemitraan depot Hydromart.',
   '[{"type":"FAQ","items":[{"q":"Bagaimana cara memulai?","a":"Isi formulir konsultasi. Tim kami akan menghubungi Anda untuk menjelaskan prospektus dan langkah berikutnya."},{"q":"Apakah hasil tiap depot sama?","a":"Tidak. Hasil tiap depot berbeda, bergantung pada lokasi dan cara depot dikelola."},{"q":"Apakah ada pendampingan?","a":"Ya. Indowater mendampingi calon mitra sejak konsultasi sampai depot berjalan."}]},{"type":"CTA","kind":"KONSULTASI"}]'),
  ('konsultasi', 'Konsultasi kemitraan', 'Konsultasi kemitraan | Hydromart',
   'Konsultasi gratis untuk calon mitra depot air minum isi ulang Hydromart.',
   '[{"type":"HEADING","level":2,"text":"Formulir belum dibuka."},{"type":"PARAGRAPH","text":"Pendaftaran calon mitra Hydromart belum dibuka. Silakan kembali lagi nanti."},{"type":"CTA","kind":"WA"}]'),
  ('kelola', 'Tentang Kelola', 'Tentang Kelola | Hydromart',
   'Kenali PT Hydromart Kelola Profesional: peran Kelola dalam Hydromart dan kontak untuk kemitraan dan rekrutmen.',
   '[{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional, disebut Kelola, adalah bagian dari Hydromart. Hubungi kami untuk kemitraan dan rekrutmen."},{"type":"CTA","kind":"KONSULTASI"}]')
) AS v("slug", "title", "meta_title", "meta_description", "blocks") ON v."slug" = p."slug";
