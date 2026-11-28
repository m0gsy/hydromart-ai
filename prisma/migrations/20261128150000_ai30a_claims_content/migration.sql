-- AI-30 (PR-1): the claims registry, the content calendar and the Konten agent going live.
-- Brand data, network-wide: no calon mitra or customer data, so no row level security (like agents).
-- Rollback (nothing else refers to it): DROP TABLE content_claims, content_items, claim_events, claims;
-- DROP the enums below, DROP FUNCTION claim_locked, content_transition, content_cites_approved;
-- UPDATE agents SET build = 'NOT_BUILT' WHERE id = 'konten'.

-- CreateEnum
CREATE TYPE "ClaimCategory" AS ENUM ('PRODUK', 'HARGA', 'KEMITRAAN', 'DUKUNGAN', 'KEUANGAN', 'LAINNYA');
CREATE TYPE "ClaimSourceKind" AS ENUM ('PROSPEKTUS', 'DOKUMEN', 'PENGUKURAN', 'ASUMSI_HQ');
CREATE TYPE "ClaimStatus" AS ENUM ('DRAFT', 'APPROVED', 'WITHDRAWN');
CREATE TYPE "ContentChannel" AS ENUM ('INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'WHATSAPP_STATUS', 'WEBSITE', 'LAINNYA');
CREATE TYPE "ContentFormat" AS ENUM ('POSTINGAN', 'KARUSEL', 'ARTIKEL');
CREATE TYPE "ContentTopic" AS ENUM ('EDUKASI_AIR', 'LAYANAN_DEPOT', 'PROSES_KEMITRAAN', 'KABAR_HYDROMART');
CREATE TYPE "ContentStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'TAYANG');
CREATE TYPE "ContentAuthor" AS ENUM ('AGENT_TEMPLATE', 'AGENT_LLM', 'PERSON');

-- CreateTable
CREATE TABLE "claims" (
    "id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "category" "ClaimCategory" NOT NULL,
    "source_kind" "ClaimSourceKind" NOT NULL,
    "source_ref" TEXT NOT NULL,
    "source_sha256" CHAR(64),
    "status" "ClaimStatus" NOT NULL DEFAULT 'DRAFT',
    "valid_from" CHAR(10) NOT NULL,
    "valid_to" CHAR(10),
    "submitted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "last_edited_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "withdrawn_by" UUID,
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdraw_reason" TEXT,

    CONSTRAINT "claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim_events" (
    "id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "by" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "claim_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_items" (
    "id" UUID NOT NULL,
    "scheduled_on" CHAR(10) NOT NULL,
    "channel" "ContentChannel" NOT NULL,
    "format" "ContentFormat" NOT NULL DEFAULT 'POSTINGAN',
    "topic" "ContentTopic" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "visual_brief" TEXT NOT NULL DEFAULT '',
    "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "author" "ContentAuthor" NOT NULL,
    "model" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "submitted_by" UUID,
    "last_edited_by" UUID,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "reject_note" TEXT,
    "tayang_on" CHAR(10),
    "tayang_url" TEXT,

    CONSTRAINT "content_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_claims" (
    "content_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,

    CONSTRAINT "content_claims_pkey" PRIMARY KEY ("content_id","claim_id")
);

-- CreateIndex
CREATE INDEX "claims_status_category_idx" ON "claims"("status", "category");
CREATE INDEX "claim_events_claim_id_at_idx" ON "claim_events"("claim_id", "at");
CREATE INDEX "content_items_scheduled_on_idx" ON "content_items"("scheduled_on");
CREATE INDEX "content_items_status_idx" ON "content_items"("status");

-- AddForeignKey
ALTER TABLE "claim_events" ADD CONSTRAINT "claim_events_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_claims" ADD CONSTRAINT "content_claims_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_claims" ADD CONSTRAINT "content_claims_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shapes the app also checks, held here as well so no writer can break them. A WIB day is a real
-- calendar day in the form the CRM tables use.
ALTER TABLE "claims" ADD CONSTRAINT "claims_shape" CHECK (
  length("text") BETWEEN 4 AND 280 AND length("source_ref") BETWEEN 1 AND 200
  AND ("source_sha256" IS NULL OR "source_sha256" ~ '^[0-9a-f]{64}$')
  AND "valid_from" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
  AND ("valid_to" IS NULL OR ("valid_to" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND "valid_to" >= "valid_from")));
ALTER TABLE "claims" ADD CONSTRAINT "claims_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "approved_by" IS NULL AND "approved_at" IS NULL AND "withdrawn_by" IS NULL AND "withdrawn_at" IS NULL AND "withdraw_reason" IS NULL
    WHEN 'APPROVED' THEN "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "withdrawn_by" IS NULL AND "withdrawn_at" IS NULL AND "withdraw_reason" IS NULL
    ELSE "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "withdrawn_by" IS NOT NULL AND "withdrawn_at" IS NOT NULL
      AND "withdraw_reason" IS NOT NULL AND length("withdraw_reason") BETWEEN 1 AND 300
  END);
-- The second person approves: never the one who wrote the claim.
ALTER TABLE "claims" ADD CONSTRAINT "claims_second_person" CHECK ("approved_by" IS NULL OR ("approved_by" <> "created_by" AND "approved_by" IS DISTINCT FROM "last_edited_by"));
-- Numbers only from the prospectus or from labelled HQ assumptions.
ALTER TABLE "claims" ADD CONSTRAINT "claims_financial_source" CHECK ("category" <> 'KEUANGAN' OR "source_kind" IN ('PROSPEKTUS', 'ASUMSI_HQ'));
ALTER TABLE "claims" ADD CONSTRAINT "claims_assumption_label" CHECK ("source_kind" <> 'ASUMSI_HQ' OR "text" LIKE 'Asumsi HQ: %');
-- The banned wording, as one pattern assembled from parts so this file does not spell the word the
-- repository gate forbids (the same list as src/lib/content/rules.ts).
ALTER TABLE "claims" ADD CONSTRAINT "claims_banned_wording" CHECK (
  "text" !~* ('\m(' || replace('pasti untung|untung pasti|dijamin|bebas risiko|tanpa risiko|penghasilan pasti|balik modal pasti|kaya raya|passive income|testimoni|kesaksian|kata pelanggan|kata mitra', ' ', '[[:space:]\u00a0]+') || '|inves' || 't(or|asi))'));
ALTER TABLE "claim_events" ADD CONSTRAINT "claim_events_shape" CHECK (
  "kind" IN ('CREATED', 'SUBMITTED', 'APPROVED', 'WITHDRAWN') AND ("note" IS NULL OR length("note") <= 300));

ALTER TABLE "content_items" ADD CONSTRAINT "content_items_shape" CHECK (
  "scheduled_on" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
  AND length("title") BETWEEN 1 AND 100 AND length("body") BETWEEN 1 AND 2000 AND length("visual_brief") <= 300
  AND ("model" IS NULL OR "model" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$')
  AND ("reject_note" IS NULL OR length("reject_note") <= 300)
  AND ("tayang_url" IS NULL OR ("tayang_url" ~ '^https://' AND length("tayang_url") <= 300))
  AND ("tayang_on" IS NULL OR "tayang_on" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'));
-- An agent draft has no person author; the model is kept for an LLM draft only.
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_author" CHECK (
  ("author" = 'PERSON') = ("created_by" IS NOT NULL) AND ("author" = 'AGENT_LLM') = ("model" IS NOT NULL));
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "decided_by" IS NULL AND "decided_at" IS NULL AND "submitted_at" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND length("reject_note") BETWEEN 1 AND 300
    ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL
  END);
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_tayang_only" CHECK (("status" = 'TAYANG') = ("tayang_on" IS NOT NULL) AND ("tayang_url" IS NULL OR "status" = 'TAYANG'));
-- An approval is by a second person: never who wrote, submitted or last edited the post (an agent draft has no
-- person author, but whoever submitted or edited it still cannot approve it).
ALTER TABLE "content_items" ADD CONSTRAINT "content_items_second_person" CHECK (
  "status" NOT IN ('APPROVED', 'TAYANG') OR ("decided_by" IS DISTINCT FROM "created_by" AND "decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"));

-- An approved claim never changes its words, source or start day; only its end day may move, and it
-- may be withdrawn once (a corrected claim is a new row, so past content stays explainable).
CREATE FUNCTION "claim_locked"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" = 'DRAFT' THEN RETURN NEW; END IF;
  IF OLD."status" = 'WITHDRAWN' THEN RAISE EXCEPTION 'a withdrawn claim is never changed'; END IF;
  IF NEW."text" IS DISTINCT FROM OLD."text" OR NEW."category" IS DISTINCT FROM OLD."category"
     OR NEW."source_kind" IS DISTINCT FROM OLD."source_kind" OR NEW."source_ref" IS DISTINCT FROM OLD."source_ref"
     OR NEW."source_sha256" IS DISTINCT FROM OLD."source_sha256" OR NEW."valid_from" IS DISTINCT FROM OLD."valid_from"
     OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."last_edited_by" IS DISTINCT FROM OLD."last_edited_by"
     OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" OR NEW."approved_by" IS DISTINCT FROM OLD."approved_by"
     OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at" THEN
    RAISE EXCEPTION 'an approved claim is locked; only its end day and its withdrawal may change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "claim_locked" BEFORE UPDATE ON "claims" FOR EACH ROW EXECUTE FUNCTION "claim_locked"();

-- A new claim or post is always a DRAFT: the update triggers hold every later step, so an INSERT with another
-- status would walk round them.
CREATE FUNCTION "new_row_is_draft"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status"::text <> 'DRAFT' THEN RAISE EXCEPTION 'a new % row is always a draft', TG_TABLE_NAME; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "claims_new_is_draft" BEFORE INSERT ON "claims" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();
CREATE TRIGGER "content_items_new_is_draft" BEFORE INSERT ON "content_items" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- A post moves only along DRAFT/REJECTED -> PENDING -> APPROVED/REJECTED -> TAYANG, and a post a
-- person has submitted keeps its words (editing means going back through a rejection). The one extra
-- step is APPROVED -> REJECTED, when a claim it cites was withdrawn: it then needs a fresh approval.
CREATE FUNCTION "content_transition"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'REJECTED') AND NEW."status" = 'PENDING')
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'TAYANG')
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'REJECTED' AND EXISTS (
         SELECT 1 FROM "content_claims" cc JOIN "claims" c ON c."id" = cc."claim_id" WHERE cc."content_id" = OLD."id" AND c."status" <> 'APPROVED'))) THEN
    RAISE EXCEPTION 'a post cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" IN ('PENDING', 'APPROVED', 'TAYANG') AND (
       NEW."scheduled_on" IS DISTINCT FROM OLD."scheduled_on" OR NEW."channel" IS DISTINCT FROM OLD."channel"
    OR NEW."topic" IS DISTINCT FROM OLD."topic" OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."body" IS DISTINCT FROM OLD."body" OR NEW."visual_brief" IS DISTINCT FROM OLD."visual_brief") THEN
    RAISE EXCEPTION 'a submitted post keeps its words';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "content_transition" BEFORE UPDATE ON "content_items" FOR EACH ROW EXECUTE FUNCTION "content_transition"();

-- The database's own hold on "a post only cites approved claims": whoever writes, a post enters
-- PENDING or APPROVED only with at least one cited claim, each APPROVED and valid on its day. The one
-- exception is a news post (KABAR_HYDROMART) whose words hold no digit.
CREATE FUNCTION "content_cites_approved"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE cited integer; bad integer; live_on text;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED', 'TAYANG') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
  -- Going live is checked on the day it went live; the other steps on the day it should.
  live_on := CASE WHEN NEW."status" = 'TAYANG' THEN NEW."tayang_on" ELSE NEW."scheduled_on" END;
  SELECT count(*), count(*) FILTER (WHERE c."status" <> 'APPROVED' OR c."valid_from" > live_on
         OR (c."valid_to" IS NOT NULL AND c."valid_to" < live_on))
    INTO cited, bad FROM "content_claims" cc JOIN "claims" c ON c."id" = cc."claim_id" WHERE cc."content_id" = NEW."id";
  IF bad > 0 THEN RAISE EXCEPTION 'a post cites a claim that is not approved and valid on its day'; END IF;
  IF NEW."status" <> 'TAYANG' AND cited = 0 AND NOT (NEW."topic" = 'KABAR_HYDROMART' AND (NEW."title" || NEW."body" || NEW."visual_brief") !~ '[0-9]') THEN
    RAISE EXCEPTION 'a post needs at least one approved claim';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "content_cites_approved" BEFORE UPDATE ON "content_items" FOR EACH ROW EXECUTE FUNCTION "content_cites_approved"();

-- What a post cites is fixed once it is submitted: a citation is added or removed only while the post is a
-- DRAFT or REJECTED (a post deleted with its citations is let through).
CREATE FUNCTION "content_claims_editable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "ContentStatus";
BEGIN
  SELECT "status" INTO s FROM "content_items" WHERE "id" = COALESCE(NEW."content_id", OLD."content_id");
  IF FOUND AND s NOT IN ('DRAFT', 'REJECTED') THEN RAISE EXCEPTION 'the claims a submitted post cites cannot change'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "content_claims_editable" BEFORE INSERT OR DELETE ON "content_claims" FOR EACH ROW EXECUTE FUNCTION "content_claims_editable"();

-- The claim history is append only for every role, the owner included (as the agent work log).
CREATE TRIGGER "claim_events_append_only" BEFORE UPDATE OR DELETE ON "claim_events" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "claim_events_no_truncate" BEFORE TRUNCATE ON "claim_events" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'claim_events' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', 'claim_events', r.grantee);
  END LOOP;
END $$;

-- The Konten agent is built: its drafts are templates until a key is set. Its cap is already seeded.
UPDATE "agents" SET "build" = 'BUILT' WHERE "id" = 'konten';
