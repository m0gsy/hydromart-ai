-- AI-17a: where a calon mitra came from (first touch), the ad campaign registry, hand-typed monthly ad spend and the
-- calon mitra referral codes. Nothing reads or writes any of it until ATTRIBUTION_ENABLED is set.
-- No sequence or identity column, so no new GRANT is needed (a new table follows the owner's default privileges).
-- Rollback (nothing else refers to them): ALTER TABLE "wa_sales_state" DROP COLUMN "src_code"; DROP TABLE "ad_spend_events"; DROP TABLE "ad_spend";
-- DROP TABLE "lead_attributions"; DROP TABLE "referral_codes"; DROP TABLE "ad_campaigns"; then the seven types.

-- CreateEnum
CREATE TYPE "AttrChannel" AS ENUM ('FORM', 'LEAD_ADS', 'WHATSAPP');
CREATE TYPE "SourceBand" AS ENUM ('DIRECT', 'AD', 'VIDEO', 'REFERRAL');
CREATE TYPE "CampaignObjective" AS ENUM ('FORMULIR', 'LEAD_ADS', 'WHATSAPP');
CREATE TYPE "CampaignStatus" AS ENUM ('PLANNED', 'LIVE', 'ENDED');
CREATE TYPE "SpendSource" AS ENUM ('MANUAL', 'META_API');
CREATE TYPE "CodeHolderKind" AS ENUM ('PARTNER', 'STAFF', 'OTHER');
CREATE TYPE "CodeStatus" AS ENUM ('ACTIVE', 'PAUSED', 'RETIRED');

-- CreateTable
CREATE TABLE "ad_campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "objective" "CampaignObjective" NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'PLANNED',
    "planned_start" CHAR(10),
    "planned_end" CHAR(10),
    "budget_idr_planned" INTEGER,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "referral_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "code" CHAR(6) NOT NULL,
    "holder_kind" "CodeHolderKind" NOT NULL,
    "holder_prospect_id" UUID,
    "holder_label" TEXT NOT NULL,
    "status" "CodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "issued_by" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(3),
    "note" TEXT,

    CONSTRAINT "referral_codes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lead_attributions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "prospect_id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "channel" "AttrChannel" NOT NULL,
    "src_code" TEXT,
    "utm_campaign" TEXT,
    "utm_content" TEXT,
    "campaign_id" UUID,
    "referral_code_id" UUID,
    "meta_form_id" TEXT,
    "meta_ad_id" TEXT,
    "source_band" "SourceBand" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_attributions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ad_spend" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "amount_idr" INTEGER NOT NULL,
    "source" "SpendSource" NOT NULL DEFAULT 'MANUAL',
    "entered_by" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "ad_spend_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ad_spend_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "amount_idr" INTEGER NOT NULL,
    "by_account" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_spend_events_pkey" PRIMARY KEY ("id")
);

-- The WhatsApp flow keeps the "Kode:" tag of the first message until the prospect exists (dropped with the answers).
ALTER TABLE "wa_sales_state" ADD COLUMN "src_code" TEXT;
ALTER TABLE "wa_sales_state" ADD CONSTRAINT "wa_sales_state_src_code_shape" CHECK ("src_code" IS NULL OR "src_code" ~ '^[a-z0-9][a-z0-9._-]{0,63}$');

-- CreateIndex
CREATE UNIQUE INDEX "ad_campaigns_code_key" ON "ad_campaigns"("code");
CREATE UNIQUE INDEX "referral_codes_legal_entity_id_code_key" ON "referral_codes"("legal_entity_id", "code");
CREATE UNIQUE INDEX "lead_attributions_prospect_id_key" ON "lead_attributions"("prospect_id");
CREATE INDEX "lead_attributions_legal_entity_id_created_at_idx" ON "lead_attributions"("legal_entity_id", "created_at");
CREATE INDEX "lead_attributions_campaign_id_idx" ON "lead_attributions"("campaign_id");
CREATE UNIQUE INDEX "ad_spend_campaign_id_legal_entity_id_month_key" ON "ad_spend"("campaign_id", "legal_entity_id", "month");

-- AddForeignKey: an attribution goes with its prospect (the retention purge cascades); the composite key stops a row naming another entity's prospect.
ALTER TABLE "lead_attributions" ADD CONSTRAINT "lead_attributions_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lead_attributions" ADD CONSTRAINT "lead_attributions_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "lead_attributions" ADD CONSTRAINT "lead_attributions_referral_code_id_fkey" FOREIGN KEY ("referral_code_id") REFERENCES "referral_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ad_spend" ADD CONSTRAINT "ad_spend_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ad_spend_events" ADD CONSTRAINT "ad_spend_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- A partner's code outlives the partner's prospect record: the link goes, the code and its label stay.
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_holder_prospect_id_fkey" FOREIGN KEY ("holder_prospect_id") REFERENCES "prospects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- What Prisma cannot say.
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_shape" CHECK (
  "code" ~ '^[a-z0-9][a-z0-9._-]{0,63}$'
  AND "code" !~ '^(ref|v|a)-[a-z0-9]{6}$'
  AND char_length("name") BETWEEN 1 AND 80
  AND ("planned_start" IS NULL OR "planned_start" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  AND ("planned_end" IS NULL OR "planned_end" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  AND ("planned_start" IS NULL OR "planned_end" IS NULL OR "planned_end" >= "planned_start")
  AND ("budget_idr_planned" IS NULL OR "budget_idr_planned" BETWEEN 0 AND 2000000000)
  AND ("note" IS NULL OR char_length("note") <= 300)
);
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_shape" CHECK (
  "code" ~ '^[23456789abcdefghjkmnpqrstuvwxyz]{6}$'
  AND char_length("holder_label") BETWEEN 1 AND 80
  AND "holder_label" !~ '[0-9]{7}' AND "holder_label" !~ '@' AND "holder_label" !~* 'http'
  AND ("note" IS NULL OR char_length("note") <= 200)
  AND (("status" = 'RETIRED') = ("retired_at" IS NOT NULL))
);
ALTER TABLE "lead_attributions" ADD CONSTRAINT "lead_attributions_shape" CHECK (
  ("src_code" IS NULL OR "src_code" ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
  AND ("utm_campaign" IS NULL OR "utm_campaign" ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
  AND ("utm_content" IS NULL OR "utm_content" ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
  AND ("meta_form_id" IS NULL OR "meta_form_id" ~ '^[0-9]{5,30}$')
  AND ("meta_ad_id" IS NULL OR "meta_ad_id" ~ '^[0-9]{5,30}$')
  -- One way: a REFERRAL row may lose its link when its retired code is deleted (ON DELETE SET NULL); a link always means REFERRAL.
  AND ("referral_code_id" IS NULL OR "source_band" = 'REFERRAL')
  AND ("source_band" <> 'AD' OR "campaign_id" IS NOT NULL OR "channel" = 'LEAD_ADS')
);
ALTER TABLE "ad_spend" ADD CONSTRAINT "ad_spend_shape" CHECK (
  "month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "amount_idr" BETWEEN 0 AND 2000000000 AND ("note" IS NULL OR char_length("note") <= 200)
);

-- At most 2 live (not retired) codes per holder and 200 ACTIVE per entity. A trigger under an advisory lock, not a count in the
-- app: two issues at once cannot both pass.
CREATE FUNCTION "referral_codes_limits"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'RETIRED' THEN RETURN NEW; END IF;
  -- The partner's prospect record being purged only unlinks the code: not a new issue, never refused.
  IF TG_OP = 'UPDATE' AND NEW."status" = OLD."status" AND NEW."holder_label" = OLD."holder_label" THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('referral_codes:' || NEW."legal_entity_id"::text, 0));
  IF NEW."status" = 'ACTIVE' AND (SELECT count(*) FROM "referral_codes" WHERE "legal_entity_id" = NEW."legal_entity_id" AND "status" = 'ACTIVE' AND "id" <> NEW."id") >= 200 THEN
    RAISE EXCEPTION 'at most 200 active referral codes per legal entity';
  END IF;
  IF (SELECT count(*) FROM "referral_codes" WHERE "legal_entity_id" = NEW."legal_entity_id" AND "status" <> 'RETIRED' AND "id" <> NEW."id"
        AND (("holder_prospect_id" IS NOT NULL AND "holder_prospect_id" = NEW."holder_prospect_id")
          OR ("holder_prospect_id" IS NULL AND NEW."holder_prospect_id" IS NULL AND "holder_label" = NEW."holder_label"))) >= 2 THEN
    RAISE EXCEPTION 'at most 2 referral codes per holder';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "referral_codes_limits" BEFORE INSERT OR UPDATE ON "referral_codes" FOR EACH ROW EXECUTE FUNCTION "referral_codes_limits"();

-- A retired code is final (never reactivated) and a code never changes: a new code is a new row.
CREATE FUNCTION "referral_codes_final"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'RETIRED' AND NEW."status" <> 'RETIRED' THEN
    RAISE EXCEPTION 'a retired referral code stays retired';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."legal_entity_id" <> OLD."legal_entity_id" THEN
    RAISE EXCEPTION 'a referral code never changes';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "referral_codes_final" BEFORE UPDATE ON "referral_codes" FOR EACH ROW EXECUTE FUNCTION "referral_codes_final"();

-- "Hapus" only after "Cabut" (the holder's label leaves with the row; attributions keep their band and lose the link).
CREATE FUNCTION "referral_codes_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'RETIRED' THEN RAISE EXCEPTION 'only a retired referral code can be deleted'; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "referral_codes_delete" BEFORE DELETE ON "referral_codes" FOR EACH ROW EXECUTE FUNCTION "referral_codes_delete"();

-- Money used for decisions keeps its history: every saved amount is also a row here, for every role, the owner included.
CREATE TRIGGER "ad_spend_events_append_only" BEFORE UPDATE OR DELETE ON "ad_spend_events" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "ad_spend_events_no_truncate" BEFORE TRUNCATE ON "ad_spend_events" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'ad_spend_events' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', 'ad_spend_events', r.grantee);
  END LOOP;
END $$;

-- Isolation per legal entity, FORCEd (the policy of every CRM table, 20261126100000_ai13a_crm). ad_campaigns is the brand's
-- registry and not entity scoped; the codes, the attributions and the spend are.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['referral_codes', 'lead_attributions', 'ad_spend', 'ad_spend_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting(''app.legal_entity_ids'', true), ''''), '','')::uuid[])) '
      || 'WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting(''app.legal_entity_ids'', true), ''''), '','')::uuid[]))',
      t || '_by_legal_entity', t);
  END LOOP;
END $$;
