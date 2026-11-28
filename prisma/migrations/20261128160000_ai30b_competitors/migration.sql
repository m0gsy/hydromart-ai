-- AI-30 (PR-2): the competitor register, the price sightings, the weekly summary and the Riset Pasar agent going live.
-- Public, aggregate or staff-entered data only; no calon mitra or customer data, so no row level security (like agents).
-- Rollback (nothing else refers to it): DROP TABLE competitor_weekly, competitor_sightings, competitors;
-- DROP TYPE "CompetitorKind", "CompetitorSource", "SightingProduct";
-- UPDATE agents SET build = 'NOT_BUILT' WHERE id = 'riset-pasar'.

-- CreateEnum
CREATE TYPE "CompetitorKind" AS ENUM ('DEPOT_ISI_ULANG', 'AGEN_GALON', 'MEREK_GALON', 'ANTAR_ONLINE', 'LAINNYA');
CREATE TYPE "CompetitorSource" AS ENUM ('LAPANGAN', 'DATA_TERBUKA', 'PUBLIK_DIAMATI_STAF', 'LAINNYA');
CREATE TYPE "SightingProduct" AS ENUM ('ISI_ULANG_19L', 'GALON_BARU', 'ONGKIR_ANTAR');

-- CreateTable
CREATE TABLE "competitors" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "brand" TEXT NOT NULL DEFAULT '',
    "kind" "CompetitorKind" NOT NULL,
    "kecamatan_code" TEXT NOT NULL,
    "kelurahan_code" TEXT,
    "source" "CompetitorSource" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT NOT NULL DEFAULT '',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "competitor_sightings" (
    "id" UUID NOT NULL,
    "competitor_id" UUID NOT NULL,
    "seen_on" CHAR(10) NOT NULL,
    "product" "SightingProduct" NOT NULL,
    "price_idr" INTEGER,
    "source_url" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "entered_by" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitor_sightings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "competitor_weekly" (
    "week_start" CHAR(10) NOT NULL,
    "summary" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitor_weekly_pkey" PRIMARY KEY ("week_start")
);

-- CreateIndex
CREATE UNIQUE INDEX "competitors_name_key_kecamatan_code_key" ON "competitors"("name_key", "kecamatan_code");
CREATE INDEX "competitors_kecamatan_code_idx" ON "competitors"("kecamatan_code");
CREATE INDEX "competitor_sightings_competitor_id_seen_on_idx" ON "competitor_sightings"("competitor_id", "seen_on");
CREATE INDEX "competitor_sightings_seen_on_idx" ON "competitor_sightings"("seen_on");

-- AddForeignKey
ALTER TABLE "competitor_sightings" ADD CONSTRAINT "competitor_sightings_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Shapes the app also checks, held here as well so no writer can break them. A note holds no phone
-- number (a run of 7 digits), no email (@) and no link (http): that does not belong in a register of
-- what staff saw in public. The dedupe key is the name_key (the app's lower-cased name) per kecamatan.
ALTER TABLE "competitors" ADD CONSTRAINT "competitors_shape" CHECK (
  length("name") BETWEEN 1 AND 100 AND length("brand") <= 60 AND length("note") <= 300
  AND "kecamatan_code" ~ '^[0-9]{4,10}$' AND ("kelurahan_code" IS NULL OR "kelurahan_code" ~ '^[0-9]{4,12}$')
  AND "note" !~ '[0-9]{7}' AND "note" !~ '@' AND "note" !~* 'http');
ALTER TABLE "competitor_sightings" ADD CONSTRAINT "competitor_sightings_shape" CHECK (
  "seen_on" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
  -- a real calendar day (the shape alone lets 2026-02-30 through); to_char keeps it DateStyle-proof
  AND to_char("seen_on"::date, 'YYYY-MM-DD') = "seen_on"
  AND ("price_idr" IS NULL OR "price_idr" BETWEEN 1 AND 1000000)
  AND ("source_url" IS NULL OR ("source_url" ~ '^https://[^[:space:]@]+$' AND length("source_url") <= 300
    AND "source_url" !~ '[0-9]{7}' AND "source_url" !~* '(wa\.me|whatsapp|t\.me|telegram|mailto)'))
  AND length("note") <= 300 AND "note" !~ '[0-9]{7}' AND "note" !~ '@' AND "note" !~* 'http');
ALTER TABLE "competitor_weekly" ADD CONSTRAINT "competitor_weekly_shape" CHECK (
  "week_start" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND jsonb_typeof("summary") = 'object');

-- The Riset Pasar agent is built: its summary is deterministic, a key only adds a short narrative. Its cap is already seeded.
UPDATE "agents" SET "build" = 'BUILT' WHERE "id" = 'riset-pasar';
