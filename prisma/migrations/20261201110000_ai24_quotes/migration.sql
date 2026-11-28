-- AI-24a: quote and proposal documents, staff side, OFF (QUOTES_ENABLED). Needs 20261201100000_doc_enums.
-- Rollback: DROP TABLE quotes, quote_template_claims, quote_templates, doc_settings;
--   DROP FUNCTION quote_guard(), quote_template_guard(), quote_template_deletable(), quote_cites_valid(), quote_template_claims_editable();
-- Templates are brand data (no entity, like site_page_versions); doc_settings and quotes are per legal entity (FORCE RLS like the CRM tables).

-- CreateTable
CREATE TABLE "doc_settings" (
    "legal_entity_id" UUID NOT NULL,
    "quote_valid_days" INTEGER NOT NULL DEFAULT 14,
    "invoice_due_days" INTEGER NOT NULL DEFAULT 14,
    "ppn_bp" INTEGER NOT NULL DEFAULT 0,
    "is_pkp" BOOLEAN NOT NULL DEFAULT false,
    "npwp" TEXT,
    "legal_address" TEXT,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doc_settings_pkey" PRIMARY KEY ("legal_entity_id")
);

CREATE TABLE "quote_templates" (
    "id" UUID NOT NULL,
    "kind" "DocKind" NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "TemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "last_edited_by" UUID,
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "reject_note" TEXT,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "quote_template_claims" (
    "template_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,

    CONSTRAINT "quote_template_claims_pkey" PRIMARY KEY ("template_id", "claim_id")
);

CREATE TABLE "quotes" (
    "id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "kind" "DocKind" NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "template_id" UUID NOT NULL,
    "template_number" INTEGER NOT NULL,
    "prospectus_version_label" TEXT NOT NULL,
    "handover_id" UUID NOT NULL,
    "simulation_id" UUID,
    "note" TEXT,
    "snapshot" JSONB NOT NULL,
    "claim_ids" UUID[],
    "snapshot_sha256" CHAR(64) NOT NULL,
    "earliest_sign_on" CHAR(10) NOT NULL,
    "valid_until" CHAR(10) NOT NULL,
    "link_version" INTEGER NOT NULL DEFAULT 1,
    "sent_at" TIMESTAMPTZ(3),
    "sent_by" UUID,
    "sent_via" TEXT,
    "first_opened_at" TIMESTAMPTZ(3),
    "last_opened_at" TIMESTAMPTZ(3),
    "open_count" INTEGER NOT NULL DEFAULT 0,
    "accepted_at" TIMESTAMPTZ(3),
    "accepted_name" TEXT,
    "wrong_tries" INTEGER NOT NULL DEFAULT 0,
    "locked_at" TIMESTAMPTZ(3),
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawn_by" UUID,
    "withdraw_reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quote_templates_kind_number_key" ON "quote_templates"("kind", "number");
-- At most one APPROVED template per kind.
CREATE UNIQUE INDEX "quote_templates_one_approved" ON "quote_templates"("kind") WHERE "status" = 'APPROVED';
-- At most one unfinished template per kind, held by the database as well as by the service's advisory lock.
CREATE UNIQUE INDEX "quote_templates_one_open" ON "quote_templates"("kind") WHERE "status" IN ('DRAFT', 'PENDING');
CREATE INDEX "quotes_prospect_id_created_at_idx" ON "quotes"("prospect_id", "created_at");
CREATE INDEX "quotes_sent_valid_until_idx" ON "quotes"("valid_until") WHERE "status" = 'SENT';

-- AddForeignKey
ALTER TABLE "quote_template_claims" ADD CONSTRAINT "quote_template_claims_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "quote_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quote_template_claims" ADD CONSTRAINT "quote_template_claims_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "quote_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shapes the code checks, held by the database as well.
ALTER TABLE "doc_settings" ADD CONSTRAINT "doc_settings_shape" CHECK (
  "quote_valid_days" BETWEEN 7 AND 30 AND "invoice_due_days" BETWEEN 3 AND 30 AND "ppn_bp" BETWEEN 0 AND 2000
  AND ("npwp" IS NULL OR length("npwp") <= 40) AND ("legal_address" IS NULL OR length("legal_address") <= 300));
ALTER TABLE "quote_templates" ADD CONSTRAINT "quote_templates_shape" CHECK (
  "number" >= 1 AND length("title") BETWEEN 1 AND 120 AND jsonb_typeof("blocks") = 'array' AND octet_length("blocks"::text) <= 20480
  AND NOT jsonb_path_exists("blocks", '$[*] ? (@.type == "FAQ" || @.type == "CTA")')
  AND ("reject_note" IS NULL OR length("reject_note") <= 300));
-- The banned wording is the site's list, read over the title and the blocks.
ALTER TABLE "quote_templates" ADD CONSTRAINT "quote_templates_banned_wording" CHECK (
  ("title" || ' ' || "blocks"::text) !~* ('\m(' || replace('pasti untung|untung pasti|dijamin|bebas risiko|tanpa risiko|penghasilan pasti|balik modal pasti|kaya raya|passive income|testimoni|kesaksian|kata pelanggan|kata mitra', ' ', '[[:space:] ]+') || '|inves' || 't(or|asi))'));
ALTER TABLE "quote_templates" ADD CONSTRAINT "quote_templates_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "approved_by" IS NULL AND "approved_at" IS NULL AND "retired_at" IS NULL
    WHEN 'PENDING' THEN "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL AND "approved_by" IS NULL AND "approved_at" IS NULL AND "retired_at" IS NULL
    WHEN 'APPROVED' THEN "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL AND "retired_at" IS NULL
    ELSE "retired_at" IS NOT NULL
  END);
-- An approval is by a second person: never who wrote, submitted or last edited the template.
ALTER TABLE "quote_templates" ADD CONSTRAINT "quote_templates_second_person" CHECK (
  "approved_by" IS NULL OR ("approved_by" IS DISTINCT FROM "created_by" AND "approved_by" IS DISTINCT FROM "submitted_by" AND "approved_by" IS DISTINCT FROM "last_edited_by"));
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_shape" CHECK (
  "template_number" >= 1 AND "link_version" >= 1 AND "open_count" >= 0 AND "wrong_tries" BETWEEN 0 AND 5
  AND jsonb_typeof("snapshot") = 'array' AND octet_length("snapshot"::text) <= 40960 AND "snapshot_sha256" ~ '^[0-9a-f]{64}$'
  AND "earliest_sign_on" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "valid_until" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  AND ("note" IS NULL OR (length("note") BETWEEN 1 AND 200 AND "note" !~ '[0-9]'))
  AND ("sent_via" IS NULL OR "sent_via" IN ('LINK', 'WHATSAPP'))
  AND ("accepted_name" IS NULL OR length("accepted_name") BETWEEN 2 AND 120)
  AND ("withdraw_reason" IS NULL OR length("withdraw_reason") BETWEEN 1 AND 300));
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "sent_at" IS NULL AND "accepted_at" IS NULL AND "withdrawn_at" IS NULL
    WHEN 'SENT' THEN "sent_at" IS NOT NULL AND "sent_by" IS NOT NULL AND "accepted_at" IS NULL AND "withdrawn_at" IS NULL
    WHEN 'EXPIRED' THEN "sent_at" IS NOT NULL AND "accepted_at" IS NULL AND "withdrawn_at" IS NULL
    WHEN 'ACCEPTED' THEN "sent_at" IS NOT NULL AND "accepted_at" IS NOT NULL AND "accepted_name" IS NOT NULL
    ELSE "withdrawn_at" IS NOT NULL AND "withdraw_reason" IS NOT NULL
  END);

-- A new template or quote is always a DRAFT (new_row_is_draft is AI-30's function): the update triggers hold every later step.
CREATE TRIGGER "quote_templates_new_is_draft" BEFORE INSERT ON "quote_templates" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();
CREATE TRIGGER "quotes_new_is_draft" BEFORE INSERT ON "quotes" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- A template moves DRAFT -> PENDING -> APPROVED -> RETIRED (PENDING -> DRAFT is a rejection, DRAFT -> RETIRED a discard),
-- and one that was submitted keeps its words.
CREATE FUNCTION "quote_template_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'DRAFT' AND NEW."status" IN ('PENDING', 'RETIRED'))
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'DRAFT'))
    OR (OLD."status" = 'APPROVED' AND NEW."status" = 'RETIRED')) THEN
    RAISE EXCEPTION 'a quote template cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."number" IS DISTINCT FROM OLD."number"
    OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."blocks" IS DISTINCT FROM OLD."blocks") THEN
    RAISE EXCEPTION 'a submitted quote template keeps its words';
  END IF;
  -- Who wrote it, last edited it and submitted it is the record the second-person rule reads: frozen once it leaves DRAFT.
  IF OLD."status" <> 'DRAFT' AND (
       NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."last_edited_by" IS DISTINCT FROM OLD."last_edited_by"
    OR NEW."submitted_by" IS DISTINCT FROM OLD."submitted_by") THEN
    RAISE EXCEPTION 'a submitted quote template keeps its authors';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "quote_template_guard" BEFORE UPDATE ON "quote_templates" FOR EACH ROW EXECUTE FUNCTION "quote_template_guard"();

CREATE FUNCTION "quote_template_deletable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' THEN RAISE EXCEPTION 'a % quote template is never deleted', OLD."status"; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "quote_template_deletable" BEFORE DELETE ON "quote_templates" FOR EACH ROW EXECUTE FUNCTION "quote_template_deletable"();

-- Copy of site_cites_valid for templates: PENDING and APPROVED need every cited claim APPROVED and valid on the WIB day
-- and every CLAIM/FIGURE block cited; APPROVED also needs the legal clearance of every legal-required claim.
CREATE FUNCTION "quote_cites_valid"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD'); bad integer;
BEGIN
  IF NEW."status" NOT IN ('PENDING', 'APPROVED') OR NEW."status" IS NOT DISTINCT FROM OLD."status" THEN RETURN NEW; END IF;
  IF NEW."status" = 'PENDING' THEN
    SELECT count(*) INTO bad FROM (
      SELECT (jsonb_path_query(NEW."blocks", '$[*] ? (@.type == "CLAIM").claimId') #>> '{}') AS ref, 'C' AS kind
      UNION ALL SELECT (jsonb_path_query(NEW."blocks", '$[*] ? (@.type == "FIGURE").figureKey') #>> '{}'), 'F') r
      WHERE NOT EXISTS (SELECT 1 FROM "quote_template_claims" tc JOIN "claims" c ON c."id" = tc."claim_id"
        WHERE tc."template_id" = NEW."id" AND ((r.kind = 'C' AND c."id"::text = r.ref) OR (r.kind = 'F' AND c."figure_key" = r.ref)));
    IF bad > 0 THEN RAISE EXCEPTION 'a quote template shows a claim or figure it does not cite'; END IF;
  END IF;
  SELECT count(*) INTO bad FROM "quote_template_claims" tc JOIN "claims" c ON c."id" = tc."claim_id"
    WHERE tc."template_id" = NEW."id" AND (c."status" <> 'APPROVED' OR c."valid_from" > today OR (c."valid_to" IS NOT NULL AND c."valid_to" < today));
  IF bad > 0 THEN RAISE EXCEPTION 'a quote template cites a claim that is not approved and valid today'; END IF;
  IF NEW."status" = 'APPROVED' THEN
    SELECT count(*) INTO bad FROM "quote_template_claims" tc JOIN "claims" c ON c."id" = tc."claim_id"
      WHERE tc."template_id" = NEW."id" AND (c."category" IN ('KEUANGAN', 'KEMITRAAN') OR c."figure_key" IS NOT NULL)
        AND claim_legal_state(c."id", today) <> 'CLEARED';
    IF bad > 0 THEN RAISE EXCEPTION 'a quote template cites a claim without a legal clearance'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "quote_cites_valid" BEFORE UPDATE ON "quote_templates" FOR EACH ROW EXECUTE FUNCTION "quote_cites_valid"();

-- What a template cites changes only while it is a DRAFT (a template deleted with its citations is let through).
CREATE FUNCTION "quote_template_claims_editable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "TemplateStatus";
BEGIN
  SELECT "status" INTO s FROM "quote_templates" WHERE "id" = COALESCE(NEW."template_id", OLD."template_id");
  IF FOUND AND s <> 'DRAFT' THEN RAISE EXCEPTION 'the claims a submitted quote template cites cannot change'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "quote_template_claims_editable" BEFORE INSERT OR DELETE ON "quote_template_claims" FOR EACH ROW EXECUTE FUNCTION "quote_template_claims_editable"();

-- A quote moves DRAFT -> SENT -> ACCEPTED/EXPIRED, any live one -> WITHDRAWN; ACCEPTED is terminal except WITHDRAWN.
-- Once it leaves DRAFT its words, citations, hash and days are frozen; only status, open_*, accepted_*, wrong_tries,
-- locked_at, withdrawn_* and link_version may change.
CREATE FUNCTION "quote_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'DRAFT' AND NEW."status" IN ('SENT', 'WITHDRAWN'))
    OR (OLD."status" = 'SENT' AND NEW."status" IN ('ACCEPTED', 'EXPIRED', 'WITHDRAWN'))
    OR (OLD."status" = 'ACCEPTED' AND NEW."status" = 'WITHDRAWN')) THEN
    RAISE EXCEPTION 'a quote cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."prospect_id" IS DISTINCT FROM OLD."prospect_id" OR NEW."kind" IS DISTINCT FROM OLD."kind"
    OR NEW."template_id" IS DISTINCT FROM OLD."template_id" OR NEW."template_number" IS DISTINCT FROM OLD."template_number"
    OR NEW."prospectus_version_label" IS DISTINCT FROM OLD."prospectus_version_label" OR NEW."handover_id" IS DISTINCT FROM OLD."handover_id"
    OR NEW."simulation_id" IS DISTINCT FROM OLD."simulation_id" OR NEW."note" IS DISTINCT FROM OLD."note"
    OR NEW."snapshot" IS DISTINCT FROM OLD."snapshot" OR NEW."claim_ids" IS DISTINCT FROM OLD."claim_ids"
    OR NEW."snapshot_sha256" IS DISTINCT FROM OLD."snapshot_sha256" OR NEW."earliest_sign_on" IS DISTINCT FROM OLD."earliest_sign_on"
    OR NEW."valid_until" IS DISTINCT FROM OLD."valid_until" OR NEW."sent_at" IS DISTINCT FROM OLD."sent_at" OR NEW."sent_by" IS DISTINCT FROM OLD."sent_by") THEN
    RAISE EXCEPTION 'a sent quote keeps its snapshot';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "quote_guard" BEFORE UPDATE ON "quotes" FOR EACH ROW EXECUTE FUNCTION "quote_guard"();

-- Isolation per legal entity, exactly as the other CRM tables (AI-13a).
ALTER TABLE "doc_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "doc_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "doc_settings_by_legal_entity" ON "doc_settings"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quotes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "quotes_by_legal_entity" ON "quotes"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
