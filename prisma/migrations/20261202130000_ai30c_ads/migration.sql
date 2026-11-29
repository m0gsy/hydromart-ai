-- AI-30c (D1): ad variants (Meta's visible copy limits), the legal and Meta gate as data, and the database's refusal of LIVE
-- until that gate is open. Brand data, network-wide: no calon mitra or customer data, so no row level security (like claims
-- and content_items). No sequence or identity column, so no new GRANT is needed (a new table follows the owner's default privileges).
-- Nothing reads or writes any of it until ADS_ENABLED is set. Nothing here publishes, pauses or pays: LIVE and ENDED record a human act in Meta.
-- Rollback (nothing else refers to them): ALTER TABLE lead_attributions DROP COLUMN variant_id; DROP TABLE ad_gate_events, ad_gate,
-- ad_variant_claims, ad_variants; DROP FUNCTION ad_variant_transition, ad_variant_cites_approved, ad_variant_claims_editable,
-- ad_variant_claims_limit, ad_variants_limit, ad_variant_go_live, ad_gate_legal_valid, ad_gate_keep, ad_gate_trail; the four enums;
-- DELETE FROM agent_spend_caps WHERE agent_id = 'iklan'.

-- CreateEnum
CREATE TYPE "AdFormat" AS ENUM ('GAMBAR', 'KARUSEL', 'VIDEO');
CREATE TYPE "AdCta" AS ENUM ('DAFTAR', 'HUBUNGI_KAMI', 'KIRIM_PESAN_WHATSAPP', 'PELAJARI_SELENGKAPNYA');
CREATE TYPE "AdDestination" AS ENUM ('FORMULIR', 'WHATSAPP', 'FORMULIR_META');
CREATE TYPE "AdStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'LIVE', 'ENDED');

-- CreateTable
CREATE TABLE "ad_variants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaign_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "format" "AdFormat" NOT NULL DEFAULT 'GAMBAR',
    "headline" TEXT NOT NULL,
    "primary_text" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "cta" "AdCta" NOT NULL,
    "destination" "AdDestination" NOT NULL,
    "meta_form_id" TEXT,
    "video_content_id" UUID,
    "visual_brief" TEXT NOT NULL DEFAULT '',
    "plan_start" CHAR(10) NOT NULL,
    "plan_end" CHAR(10) NOT NULL,
    "status" "AdStatus" NOT NULL DEFAULT 'DRAFT',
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
    "live_on" CHAR(10),
    "live_by" UUID,
    "meta_ad_id" TEXT,
    "ended_on" CHAR(10),
    "ended_by" UUID,

    CONSTRAINT "ad_variants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ad_variant_claims" (
    "variant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,

    CONSTRAINT "ad_variant_claims_pkey" PRIMARY KEY ("variant_id","claim_id")
);

-- The one row of the gate: the recorded outside legal opinion that covers ads, and the verified Meta business account.
CREATE TABLE "ad_gate" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "legal_review_id" UUID,
    "legal_confirmed_by" UUID,
    "legal_confirmed_at" TIMESTAMPTZ(3),
    "meta_account_ref" TEXT,
    "meta_verified_on" CHAR(10),
    "meta_confirmed_by" UUID,
    "meta_confirmed_at" TIMESTAMPTZ(3),

    CONSTRAINT "ad_gate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ad_gate_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" TEXT NOT NULL,
    "by" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detail" TEXT,

    CONSTRAINT "ad_gate_events_pkey" PRIMARY KEY ("id")
);

-- A variant's tag on links and in Meta's utm_content: the link back to lead_attributions (a purged variant just unlinks).
ALTER TABLE "lead_attributions" ADD COLUMN "variant_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "ad_variants_code_key" ON "ad_variants"("code");
CREATE INDEX "ad_variants_campaign_id_idx" ON "ad_variants"("campaign_id");
CREATE INDEX "ad_variants_status_idx" ON "ad_variants"("status");
CREATE INDEX "ad_variant_claims_claim_id_idx" ON "ad_variant_claims"("claim_id");
CREATE INDEX "ad_gate_events_at_idx" ON "ad_gate_events"("at");
CREATE INDEX "lead_attributions_variant_id_idx" ON "lead_attributions"("variant_id");
-- No duplicate variant inside a campaign (same words).
CREATE UNIQUE INDEX "ad_variants_no_duplicate" ON "ad_variants"("campaign_id", (md5("headline" || chr(10) || "primary_text")));

-- AddForeignKey
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_video_content_id_fkey" FOREIGN KEY ("video_content_id") REFERENCES "content_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ad_variant_claims" ADD CONSTRAINT "ad_variant_claims_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "ad_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ad_variant_claims" ADD CONSTRAINT "ad_variant_claims_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ad_gate" ADD CONSTRAINT "ad_gate_legal_review_id_fkey" FOREIGN KEY ("legal_review_id") REFERENCES "legal_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "lead_attributions" ADD CONSTRAINT "lead_attributions_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "ad_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Shapes the app also checks, held here as well so no writer can break them. Meta's own visible limits: headline 40,
-- primary text 500, description 30.
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_shape" CHECK (
  "code" ~ '^a-[23456789abcdefghjkmnpqrstuvwxyz]{6}$'
  AND char_length("headline") BETWEEN 1 AND 40 AND char_length("primary_text") BETWEEN 1 AND 500 AND char_length("description") <= 30
  AND char_length("visual_brief") <= 300
  AND ("model" IS NULL OR "model" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$')
  AND ("reject_note" IS NULL OR char_length("reject_note") <= 300)
  AND ("meta_form_id" IS NULL OR "meta_form_id" ~ '^[0-9]{5,30}$')
  AND ("meta_ad_id" IS NULL OR "meta_ad_id" ~ '^[0-9]{5,30}$')
  AND "plan_start" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
  AND "plan_end" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND "plan_end" >= "plan_start"
  AND ("live_on" IS NULL OR "live_on" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
  AND ("ended_on" IS NULL OR "ended_on" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
  AND ("format" = 'VIDEO') = ("video_content_id" IS NOT NULL)
  AND ("destination" = 'FORMULIR_META' OR "meta_form_id" IS NULL));
-- An agent draft has no person author; the model is kept for an LLM draft only.
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_author" CHECK (
  ("author" = 'PERSON') = ("created_by" IS NOT NULL) AND ("author" = 'AGENT_LLM') = ("model" IS NOT NULL));
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "submitted_at" IS NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'REJECTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "reject_note" IS NOT NULL AND char_length("reject_note") BETWEEN 1 AND 300 AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'APPROVED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_on" IS NULL AND "ended_on" IS NULL
    WHEN 'LIVE' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "live_on" IS NOT NULL AND "live_by" IS NOT NULL AND "ended_on" IS NULL
    ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "ended_on" IS NOT NULL AND "ended_by" IS NOT NULL
  END);
-- An approval is by a second person: never who wrote, submitted or last edited the variant (an agent draft has no person
-- author, but whoever submitted or edited it still cannot approve it).
ALTER TABLE "ad_variants" ADD CONSTRAINT "ad_variants_second_person" CHECK (
  "status" NOT IN ('APPROVED', 'LIVE', 'ENDED') OR ("decided_by" IS DISTINCT FROM "created_by" AND "decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"));

ALTER TABLE "ad_gate" ADD CONSTRAINT "ad_gate_one_row" CHECK ("id" = 1);
-- Two people: whoever confirmed the legal opinion is not the one who entered the Meta account (and the other way round).
ALTER TABLE "ad_gate" ADD CONSTRAINT "ad_gate_two_people" CHECK ("legal_confirmed_by" IS NULL OR "meta_confirmed_by" IS NULL OR "legal_confirmed_by" <> "meta_confirmed_by");
ALTER TABLE "ad_gate" ADD CONSTRAINT "ad_gate_shape" CHECK (
  (("legal_review_id" IS NULL) = ("legal_confirmed_by" IS NULL)) AND (("legal_review_id" IS NULL) = ("legal_confirmed_at" IS NULL))
  AND (("meta_account_ref" IS NULL) = ("meta_verified_on" IS NULL)) AND (("meta_account_ref" IS NULL) = ("meta_confirmed_by" IS NULL)) AND (("meta_account_ref" IS NULL) = ("meta_confirmed_at" IS NULL))
  AND ("meta_account_ref" IS NULL OR "meta_account_ref" ~ '^[0-9]{5,30}$')
  AND ("meta_verified_on" IS NULL OR "meta_verified_on" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'));
ALTER TABLE "ad_gate_events" ADD CONSTRAINT "ad_gate_events_shape" CHECK (
  "kind" IN ('LEGAL_SET', 'LEGAL_CLEARED', 'META_SET', 'META_CLEARED') AND ("detail" IS NULL OR char_length("detail") <= 200));

-- The one row, empty: the gate is closed until a manager fills it.
INSERT INTO "ad_gate" ("id") VALUES (1);

-- A new variant is always a DRAFT: the update triggers hold every later step, so an INSERT with another status would walk
-- round them (new_row_is_draft is the function of the claims and the content calendar).
CREATE TRIGGER "ad_variants_new_is_draft" BEFORE INSERT ON "ad_variants" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- At most 20 variants per campaign, under an advisory lock so two inserts at once cannot both pass.
CREATE FUNCTION "ad_variants_limit"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ad_variants:' || NEW."campaign_id"::text, 0));
  IF (SELECT count(*) FROM "ad_variants" WHERE "campaign_id" = NEW."campaign_id") >= 20 THEN
    RAISE EXCEPTION 'at most 20 variants per campaign';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_variants_limit" BEFORE INSERT ON "ad_variants" FOR EACH ROW EXECUTE FUNCTION "ad_variants_limit"();

-- A variant moves along DRAFT/REJECTED -> PENDING -> APPROVED/REJECTED -> LIVE -> ENDED, or APPROVED -> ENDED (cancelled
-- before it ran). The one extra step is APPROVED -> REJECTED, when a claim it cites is no longer approved. Once submitted it
-- keeps its words (editing means going back through a rejection). What the person typed at LIVE (the Meta ad id) is not text.
CREATE FUNCTION "ad_variant_transition"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" IN ('DRAFT', 'REJECTED') AND NEW."status" = 'PENDING')
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('LIVE', 'ENDED'))
    OR (OLD."status" = 'LIVE' AND NEW."status" = 'ENDED')
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'REJECTED' AND EXISTS (
         SELECT 1 FROM "ad_variant_claims" vc JOIN "claims" c ON c."id" = vc."claim_id" WHERE vc."variant_id" = OLD."id" AND c."status" <> 'APPROVED'))) THEN
    RAISE EXCEPTION 'an ad variant cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" IN ('PENDING', 'APPROVED', 'LIVE', 'ENDED') AND (
       NEW."campaign_id" IS DISTINCT FROM OLD."campaign_id" OR NEW."format" IS DISTINCT FROM OLD."format"
    OR NEW."headline" IS DISTINCT FROM OLD."headline" OR NEW."primary_text" IS DISTINCT FROM OLD."primary_text"
    OR NEW."description" IS DISTINCT FROM OLD."description" OR NEW."cta" IS DISTINCT FROM OLD."cta"
    OR NEW."destination" IS DISTINCT FROM OLD."destination" OR NEW."meta_form_id" IS DISTINCT FROM OLD."meta_form_id"
    OR NEW."video_content_id" IS DISTINCT FROM OLD."video_content_id" OR NEW."visual_brief" IS DISTINCT FROM OLD."visual_brief"
    OR NEW."plan_start" IS DISTINCT FROM OLD."plan_start" OR NEW."plan_end" IS DISTINCT FROM OLD."plan_end") THEN
    RAISE EXCEPTION 'a submitted ad variant keeps its words';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_variant_transition" BEFORE UPDATE ON "ad_variants" FOR EACH ROW EXECUTE FUNCTION "ad_variant_transition"();

-- The database's own hold on "an ad only cites approved claims": a variant enters PENDING or APPROVED only with at least one
-- cited claim, each APPROVED and valid on its first day AND its last day, so an ad cannot outlive a claim.
CREATE FUNCTION "ad_variant_cites_approved"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE cited integer; bad integer;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
  SELECT count(*), count(*) FILTER (WHERE c."status" <> 'APPROVED' OR c."valid_from" > NEW."plan_start"
         OR (c."valid_to" IS NOT NULL AND c."valid_to" < NEW."plan_end"))
    INTO cited, bad FROM "ad_variant_claims" vc JOIN "claims" c ON c."id" = vc."claim_id" WHERE vc."variant_id" = NEW."id";
  IF bad > 0 THEN RAISE EXCEPTION 'an ad variant cites a claim that is not approved and valid from its first to its last day'; END IF;
  IF cited = 0 THEN RAISE EXCEPTION 'an ad variant needs at least one approved claim'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_variant_cites_approved" BEFORE UPDATE ON "ad_variants" FOR EACH ROW EXECUTE FUNCTION "ad_variant_cites_approved"();

-- What a variant cites is fixed once it is submitted (a variant deleted with its citations is let through), and at most 3.
CREATE FUNCTION "ad_variant_claims_editable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "AdStatus";
BEGIN
  SELECT "status" INTO s FROM "ad_variants" WHERE "id" = COALESCE(NEW."variant_id", OLD."variant_id");
  IF FOUND AND s NOT IN ('DRAFT', 'REJECTED') THEN RAISE EXCEPTION 'the claims a submitted ad variant cites cannot change'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "ad_variant_claims_editable" BEFORE INSERT OR DELETE ON "ad_variant_claims" FOR EACH ROW EXECUTE FUNCTION "ad_variant_claims_editable"();
CREATE FUNCTION "ad_variant_claims_limit"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ad_variant_claims:' || NEW."variant_id"::text, 0));
  IF (SELECT count(*) FROM "ad_variant_claims" WHERE "variant_id" = NEW."variant_id") >= 3 THEN
    RAISE EXCEPTION 'an ad variant cites at most 3 claims';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_variant_claims_limit" BEFORE INSERT ON "ad_variant_claims" FOR EACH ROW EXECUTE FUNCTION "ad_variant_claims_limit"();

-- The legal opinion entered in the gate must be a recorded one that has not expired.
CREATE FUNCTION "ad_gate_legal_valid"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); last_day text;
BEGIN
  IF NEW."legal_review_id" IS NULL OR (TG_OP = 'UPDATE' AND NEW."legal_review_id" IS NOT DISTINCT FROM OLD."legal_review_id") THEN RETURN NEW; END IF;
  SELECT "valid_until" INTO last_day FROM "legal_reviews" WHERE "id" = NEW."legal_review_id";
  IF last_day IS NOT NULL AND last_day < today THEN RAISE EXCEPTION 'the legal opinion entered in the ad gate has expired'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_gate_legal_valid" BEFORE INSERT OR UPDATE ON "ad_gate" FOR EACH ROW EXECUTE FUNCTION "ad_gate_legal_valid"();

-- The gate row is never deleted or truncated (it is emptied, and the history says by whom).
CREATE FUNCTION "ad_gate_keep"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'the ad gate row is never deleted';
END $$;
CREATE TRIGGER "ad_gate_no_delete" BEFORE DELETE ON "ad_gate" FOR EACH ROW EXECUTE FUNCTION "ad_gate_keep"();
CREATE TRIGGER "ad_gate_no_truncate" BEFORE TRUNCATE ON "ad_gate" FOR EACH STATEMENT EXECUTE FUNCTION "ad_gate_keep"();

-- Every change of the gate writes its own history row, so a direct UPDATE cannot skip the trail. A set is by the person who confirmed it;
-- a clear is by app.actor (the service sets it), else the nil id.
CREATE FUNCTION "ad_gate_trail"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE actor uuid := COALESCE(NULLIF(current_setting('app.actor', true), '')::uuid, '00000000-0000-4000-8000-000000000000');
BEGIN
  IF NEW."legal_review_id" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."legal_review_id" END) THEN
    IF NEW."legal_review_id" IS NOT NULL THEN
      INSERT INTO "ad_gate_events" ("kind", "by", "detail") VALUES ('LEGAL_SET', NEW."legal_confirmed_by", 'review=' || NEW."legal_review_id");
    ELSE
      INSERT INTO "ad_gate_events" ("kind", "by") VALUES ('LEGAL_CLEARED', actor);
    END IF;
  END IF;
  IF NEW."meta_account_ref" IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD."meta_account_ref" END) THEN
    IF NEW."meta_account_ref" IS NOT NULL THEN
      INSERT INTO "ad_gate_events" ("kind", "by", "detail") VALUES ('META_SET', NEW."meta_confirmed_by", 'account=' || NEW."meta_account_ref");
    ELSE
      INSERT INTO "ad_gate_events" ("kind", "by") VALUES ('META_CLEARED', actor);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_gate_trail" AFTER INSERT OR UPDATE ON "ad_gate" FOR EACH ROW EXECUTE FUNCTION "ad_gate_trail"();

-- LIVE is refused by the database unless the gate is open: the legal opinion recorded and not expired, a Meta business account
-- entered, and EVERY cited claim (an ad is public marketing, not only the legal-required ones) CLEARED and valid on the day it
-- went live. Preparing and approving the copy stays possible earlier.
CREATE FUNCTION "ad_variant_go_live"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); g record; last_day text; bad integer;
BEGIN
  IF NEW."status" <> 'LIVE' OR OLD."status" = 'LIVE' THEN RETURN NEW; END IF;
  SELECT * INTO g FROM "ad_gate" WHERE "id" = 1;
  IF NOT FOUND OR g."legal_review_id" IS NULL OR g."meta_account_ref" IS NULL THEN
    RAISE EXCEPTION 'an ad cannot go live: the legal opinion and the Meta business account are not both entered in the gate';
  END IF;
  SELECT "valid_until" INTO last_day FROM "legal_reviews" WHERE "id" = g."legal_review_id";
  IF NOT FOUND OR (last_day IS NOT NULL AND last_day < today) THEN RAISE EXCEPTION 'an ad cannot go live: the legal opinion in the gate has expired'; END IF;
  IF NEW."live_on" IS NULL OR NEW."live_on" <> today THEN RAISE EXCEPTION 'an ad is marked live on the day it goes live: today'; END IF;
  -- Three people: whoever confirmed either half of the gate does not also mark an ad live.
  IF NEW."live_by" IN (g."legal_confirmed_by", g."meta_confirmed_by") THEN RAISE EXCEPTION 'whoever confirmed the gate does not also mark an ad live'; END IF;
  IF NEW."destination" = 'FORMULIR_META' AND NEW."meta_form_id" IS NULL THEN RAISE EXCEPTION 'a Meta form ad needs its form id'; END IF;
  SELECT count(*) INTO bad FROM "ad_variant_claims" vc JOIN "claims" c ON c."id" = vc."claim_id"
    WHERE vc."variant_id" = NEW."id" AND (c."status" <> 'APPROVED' OR c."valid_from" > NEW."live_on"
      OR (c."valid_to" IS NOT NULL AND c."valid_to" < NEW."live_on") OR claim_legal_state(c."id", NEW."live_on") <> 'CLEARED');
  IF bad > 0 THEN RAISE EXCEPTION 'an ad cannot go live: a claim it cites has no legal clearance valid on that day'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ad_variant_go_live" BEFORE UPDATE ON "ad_variants" FOR EACH ROW EXECUTE FUNCTION "ad_variant_go_live"();

-- Who set or cleared what in the gate, append only for every role, the owner included.
CREATE TRIGGER "ad_gate_events_append_only" BEFORE UPDATE OR DELETE ON "ad_gate_events" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "ad_gate_events_no_truncate" BEFORE TRUNCATE ON "ad_gate_events" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'ad_gate_events' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', 'ad_gate_events', r.grantee);
  END LOOP;
END $$;

-- The Iklan agent keeps its place in the team cap: Rp250.000 a month (micro-rupiah). It is NOT marked built here (the agent is D2's;
-- a built agent would get weekly targets proposed and show as built while ADS_ENABLED is blank).
INSERT INTO "agent_spend_caps" ("agent_id", "monthly_cap_micro_idr", "changed_by") VALUES ('iklan', 250000000000, '00000000-0000-4000-8000-000000000000');
