-- AI-25b: invoices for calon mitra, OFF (INVOICES_ENABLED). Needs 20261201100000_doc_enums and 20261201120000_ai25_accounts.
-- Rollback: DROP TABLE invoice_lines, invoices, invoice_counters; DROP TYPE "InvoiceLineRole", "InvoiceKind", "InvoiceStatus";
--   ALTER TABLE doc_settings DROP COLUMN invoice_prefix;
--   DROP FUNCTION invoice_guard(), invoice_issue(), invoice_deletable(), invoice_lines_editable(), invoice_take_number(uuid, integer), invoice_entity(uuid);
--   then restore crm_purge_expired() from 20261126100000_ai13a_crm.
-- Two kinds. BOOKING_FEE (biaya pendaftaran) may be issued before the 14 days after the prospectus handover, and only from the
-- booking-fee claims (key biaya.booking for the amount, biaya.booking.pengembalian for the refund wording). REGULAR (every
-- other line, KEUANGAN claims from the prospectus) only from handed_on + 14 days. Every number stands in an approved, valid,
-- legal-cleared claim. The number of an invoice is taken by a trigger when it becomes ISSUED, from a per-entity, per-WIB-year
-- counter under a row lock, so the series has no hole; a VOID invoice keeps its number. PPN is a rate in doc_settings (default 0);
-- the document is an invoice, not a faktur pajak.

CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PAID', 'VOID');
CREATE TYPE "InvoiceKind" AS ENUM ('BOOKING_FEE', 'REGULAR');
CREATE TYPE "InvoiceLineRole" AS ENUM ('AMOUNT', 'TERMS');

-- The first part of the number: 3 to 5 capitals per legal entity (HKP/INV/2026/00001).
ALTER TABLE "doc_settings" ADD COLUMN "invoice_prefix" TEXT;
ALTER TABLE "doc_settings" ADD CONSTRAINT "doc_settings_invoice_prefix" CHECK ("invoice_prefix" IS NULL OR "invoice_prefix" ~ '^[A-Z]{3,5}$');

CREATE TABLE "invoice_counters" (
    "legal_entity_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "last_seq" INTEGER NOT NULL,

    CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("legal_entity_id", "year")
);

CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "kind" "InvoiceKind" NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "number" TEXT,
    "bill_to_name" TEXT NOT NULL,
    "bill_to_city" TEXT NOT NULL,
    "subtotal_idr" BIGINT NOT NULL DEFAULT 0,
    "ppn_bp" INTEGER NOT NULL DEFAULT 0,
    "ppn_idr" BIGINT NOT NULL DEFAULT 0,
    "total_idr" BIGINT NOT NULL DEFAULT 0,
    "tax_invoice_ref" TEXT,
    "prospectus_version_label" TEXT NOT NULL,
    "handover_id" UUID NOT NULL,
    "issue_date" CHAR(10),
    "due_on" CHAR(10),
    "account_id" UUID,
    "bank_name" TEXT,
    "account_number" TEXT,
    "account_holder" TEXT,
    "seller_name" TEXT,
    "seller_npwp" TEXT,
    "seller_address" TEXT,
    "snapshot_sha256" CHAR(64),
    "link_version" INTEGER NOT NULL DEFAULT 1,
    "memo" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issued_by" UUID,
    "issued_at" TIMESTAMPTZ(3),
    "issued_as_admin" BOOLEAN NOT NULL DEFAULT false,
    "paid_on" CHAR(10),
    "paid_amount_idr" BIGINT,
    "paid_ref" TEXT,
    "paid_marked_by" UUID,
    "paid_marked_at" TIMESTAMPTZ(3),
    "void_reason" TEXT,
    "voided_by" UUID,
    "voided_at" TIMESTAMPTZ(3),

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "role" "InvoiceLineRole" NOT NULL,
    "claim_id" UUID NOT NULL,
    "figure_key" TEXT,
    "label" TEXT NOT NULL,
    "claim_text" TEXT NOT NULL,
    "source_label" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unit_idr" BIGINT NOT NULL,
    "amount_idr" BIGINT NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoices_id_legal_entity_id_key" ON "invoices"("id", "legal_entity_id");
CREATE UNIQUE INDEX "invoices_legal_entity_id_number_key" ON "invoices"("legal_entity_id", "number");
CREATE INDEX "invoices_prospect_id_created_at_idx" ON "invoices"("prospect_id", "created_at");
CREATE UNIQUE INDEX "invoice_lines_invoice_id_position_key" ON "invoice_lines"("invoice_id", "position");

-- ON DELETE RESTRICT: a prospect with an invoice is never deleted (retention 10 years); the CRM purge below skips it.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_legal_entity_id_fkey" FOREIGN KEY ("invoice_id", "legal_entity_id") REFERENCES "invoices"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shapes the code checks, held by the database as well.
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_shape" CHECK ("year" BETWEEN 2000 AND 9999 AND "last_seq" >= 1);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_shape" CHECK (
  "subtotal_idr" >= 0 AND "ppn_idr" >= 0 AND "ppn_bp" BETWEEN 0 AND 2000 AND "total_idr" = "subtotal_idr" + "ppn_idr" AND "link_version" >= 1
  AND length("bill_to_name") BETWEEN 1 AND 200 AND length("bill_to_city") BETWEEN 1 AND 200
  AND ("number" IS NULL OR "number" ~ '^[A-Z]{3,5}/INV/[0-9]{4}/[0-9]{5,}$')
  AND ("issue_date" IS NULL OR "issue_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') AND ("due_on" IS NULL OR "due_on" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  AND ("paid_on" IS NULL OR "paid_on" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  AND ("snapshot_sha256" IS NULL OR "snapshot_sha256" ~ '^[0-9a-f]{64}$')
  AND ("memo" IS NULL OR length("memo") BETWEEN 1 AND 200)
  AND ("tax_invoice_ref" IS NULL OR length("tax_invoice_ref") BETWEEN 3 AND 40)
  AND ("paid_ref" IS NULL OR length("paid_ref") BETWEEN 3 AND 200)
  AND ("void_reason" IS NULL OR length("void_reason") BETWEEN 1 AND 300)
  AND ("paid_amount_idr" IS NULL OR "paid_amount_idr" = "total_idr"));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_status_consistent" CHECK (
  CASE "status"
    WHEN 'DRAFT' THEN "number" IS NULL AND "issue_date" IS NULL AND "due_on" IS NULL AND "issued_by" IS NULL AND "issued_at" IS NULL AND "account_id" IS NULL
      AND "snapshot_sha256" IS NULL AND "paid_on" IS NULL AND "paid_amount_idr" IS NULL AND "paid_marked_at" IS NULL AND "voided_at" IS NULL
    WHEN 'ISSUED' THEN "number" IS NOT NULL AND "issue_date" IS NOT NULL AND "due_on" IS NOT NULL AND "issued_by" IS NOT NULL AND "issued_at" IS NOT NULL
      AND "account_id" IS NOT NULL AND "bank_name" IS NOT NULL AND "account_number" IS NOT NULL AND "account_holder" IS NOT NULL AND "seller_name" IS NOT NULL
      AND "snapshot_sha256" IS NOT NULL AND "total_idr" > 0 AND "paid_on" IS NULL AND "paid_marked_at" IS NULL AND "voided_at" IS NULL
    WHEN 'PAID' THEN "number" IS NOT NULL AND "issue_date" IS NOT NULL AND "due_on" IS NOT NULL AND "issued_by" IS NOT NULL AND "issued_at" IS NOT NULL
      AND "account_id" IS NOT NULL AND "snapshot_sha256" IS NOT NULL AND "paid_on" IS NOT NULL AND "paid_amount_idr" IS NOT NULL AND "paid_ref" IS NOT NULL
      AND "paid_marked_by" IS NOT NULL AND "paid_marked_at" IS NOT NULL AND "voided_at" IS NULL
    ELSE "number" IS NOT NULL AND "issued_by" IS NOT NULL AND "issued_at" IS NOT NULL AND "snapshot_sha256" IS NOT NULL
      AND "void_reason" IS NOT NULL AND "voided_by" IS NOT NULL AND "voided_at" IS NOT NULL AND "paid_on" IS NULL AND "paid_marked_at" IS NULL
  END);
-- Who issues and who marks it paid is not who wrote it (SUPER_ADMIN may issue their own draft; the row says so).
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issuer_not_author" CHECK ("issued_by" IS NULL OR "issued_by" IS DISTINCT FROM "created_by" OR "issued_as_admin");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payer_not_author" CHECK ("paid_marked_by" IS NULL OR "paid_marked_by" IS DISTINCT FROM "created_by");
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_shape" CHECK (
  "position" >= 1 AND length("label") BETWEEN 1 AND 200 AND length("claim_text") BETWEEN 1 AND 400 AND length("source_label") BETWEEN 1 AND 300
  AND CASE "role"
    WHEN 'AMOUNT' THEN "qty" BETWEEN 1 AND 999 AND "unit_idr" > 0 AND "amount_idr" = "qty" * "unit_idr"
    ELSE "qty" = 0 AND "unit_idr" = 0 AND "amount_idr" = 0
  END);

-- A new invoice is always a DRAFT (new_row_is_draft is AI-30's function): the update triggers hold every later step.
CREATE TRIGGER "invoices_new_is_draft" BEFORE INSERT ON "invoices" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- DRAFT -> ISSUED -> PAID or VOID; nothing else. Once it leaves DRAFT the content, the numbers and the people are frozen; PAID
-- and VOID are final. A payment day is between the issue day and today.
CREATE FUNCTION "invoice_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD');
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'DRAFT' AND NEW."status" = 'ISSUED')
    OR (OLD."status" = 'ISSUED' AND NEW."status" IN ('PAID', 'VOID'))) THEN
    RAISE EXCEPTION 'an invoice cannot go from % to %', OLD."status", NEW."status";
  END IF;
  IF NEW."legal_entity_id" IS DISTINCT FROM OLD."legal_entity_id" OR NEW."prospect_id" IS DISTINCT FROM OLD."prospect_id"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."created_by" IS DISTINCT FROM OLD."created_by" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'an invoice keeps its entity, prospect, kind and author';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."number" IS DISTINCT FROM OLD."number" OR NEW."bill_to_name" IS DISTINCT FROM OLD."bill_to_name" OR NEW."bill_to_city" IS DISTINCT FROM OLD."bill_to_city"
    OR NEW."subtotal_idr" IS DISTINCT FROM OLD."subtotal_idr" OR NEW."ppn_bp" IS DISTINCT FROM OLD."ppn_bp" OR NEW."ppn_idr" IS DISTINCT FROM OLD."ppn_idr"
    OR NEW."total_idr" IS DISTINCT FROM OLD."total_idr" OR NEW."tax_invoice_ref" IS DISTINCT FROM OLD."tax_invoice_ref"
    OR NEW."prospectus_version_label" IS DISTINCT FROM OLD."prospectus_version_label" OR NEW."handover_id" IS DISTINCT FROM OLD."handover_id"
    OR NEW."issue_date" IS DISTINCT FROM OLD."issue_date" OR NEW."due_on" IS DISTINCT FROM OLD."due_on" OR NEW."account_id" IS DISTINCT FROM OLD."account_id"
    OR NEW."bank_name" IS DISTINCT FROM OLD."bank_name" OR NEW."account_number" IS DISTINCT FROM OLD."account_number" OR NEW."account_holder" IS DISTINCT FROM OLD."account_holder"
    OR NEW."seller_name" IS DISTINCT FROM OLD."seller_name" OR NEW."seller_npwp" IS DISTINCT FROM OLD."seller_npwp" OR NEW."seller_address" IS DISTINCT FROM OLD."seller_address"
    OR NEW."snapshot_sha256" IS DISTINCT FROM OLD."snapshot_sha256" OR NEW."memo" IS DISTINCT FROM OLD."memo"
    OR NEW."issued_by" IS DISTINCT FROM OLD."issued_by" OR NEW."issued_at" IS DISTINCT FROM OLD."issued_at" OR NEW."issued_as_admin" IS DISTINCT FROM OLD."issued_as_admin") THEN
    RAISE EXCEPTION 'an issued invoice keeps its content';
  END IF;
  IF OLD."status" IN ('PAID', 'VOID') AND (
       NEW."status" IS DISTINCT FROM OLD."status" OR NEW."paid_on" IS DISTINCT FROM OLD."paid_on" OR NEW."paid_amount_idr" IS DISTINCT FROM OLD."paid_amount_idr"
    OR NEW."paid_ref" IS DISTINCT FROM OLD."paid_ref" OR NEW."paid_marked_by" IS DISTINCT FROM OLD."paid_marked_by" OR NEW."paid_marked_at" IS DISTINCT FROM OLD."paid_marked_at"
    OR NEW."void_reason" IS DISTINCT FROM OLD."void_reason" OR NEW."voided_by" IS DISTINCT FROM OLD."voided_by" OR NEW."voided_at" IS DISTINCT FROM OLD."voided_at") THEN
    RAISE EXCEPTION 'a paid or void invoice is final';
  END IF;
  IF NEW."status" = 'PAID' AND OLD."status" = 'ISSUED' AND (NEW."paid_on"::date < OLD."issue_date"::date OR NEW."paid_on"::date > today::date) THEN
    RAISE EXCEPTION 'the payment day of an invoice is between its issue day and today';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "invoice_guard" BEFORE UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION "invoice_guard"();

CREATE FUNCTION "invoice_deletable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' THEN RAISE EXCEPTION 'a % invoice is never deleted', OLD."status"; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "invoice_deletable" BEFORE DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION "invoice_deletable"();

-- The lines change only while the invoice is a DRAFT (a draft deleted with its lines is let through).
CREATE FUNCTION "invoice_lines_editable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "InvoiceStatus";
BEGIN
  SELECT "status" INTO s FROM "invoices" WHERE "id" = COALESCE(NEW."invoice_id", OLD."invoice_id");
  IF FOUND AND s <> 'DRAFT' THEN RAISE EXCEPTION 'the lines of an issued invoice cannot change'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "invoice_lines_editable" BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines" FOR EACH ROW EXECUTE FUNCTION "invoice_lines_editable"();

-- The next number of an entity in a year. The row is locked until the transaction ends, so two issues of one entity take turns
-- and a rollback gives the number back. SECURITY DEFINER because the app's role has no write grant on the counters (below);
-- the policy still applies, so only the entity declared to the transaction can be counted.
CREATE FUNCTION "invoice_take_number"("e" uuid, "y" integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  -- Only the issue trigger may take a number, and only for an entity declared to this transaction: a direct call would burn numbers.
  IF pg_trigger_depth() = 0 OR NOT ("e"::text = ANY (string_to_array(coalesce(current_setting('app.legal_entity_ids', true), ''), ','))) THEN
    RAISE EXCEPTION 'invoice numbers are taken only by issuing an invoice';
  END IF;
  INSERT INTO "invoice_counters" ("legal_entity_id", "year", "last_seq") VALUES ("e", "y", 1)
  ON CONFLICT ("legal_entity_id", "year") DO UPDATE SET "last_seq" = "invoice_counters"."last_seq" + 1
  RETURNING "last_seq" INTO n;
  RETURN n;
END $$;

-- (bill_to_* and seller_* are copied by the service, the only writer, and are not compared with the prospect or settings here.)
-- The whole issue rule, on the DRAFT -> ISSUED step: the day, the handover and its 14 days (REGULAR only), the official account,
-- every line from a cleared claim of the right kind with its amount written in that claim, the totals, the due day, the tax
-- reference, and then the number. Runs after invoice_guard (trigger names fire in order).
CREATE FUNCTION "invoice_issue"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  today text := to_char(timezone('Asia/Jakarta', now()), 'YYYY-MM-DD');
  h record;
  s record;
  l record;
  amounts integer := 0;
  terms integer := 0;
  total bigint := 0;
BEGIN
  IF NOT (OLD."status" = 'DRAFT' AND NEW."status" = 'ISSUED') THEN RETURN NEW; END IF;
  IF NEW."issue_date" IS NULL OR NEW."issue_date" > today OR NEW."issue_date" < to_char(timezone('Asia/Jakarta', now()) - interval '1 day', 'YYYY-MM-DD') THEN
    RAISE EXCEPTION 'invoice issue day is not today';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "official_accounts" a WHERE a."id" = NEW."account_id" AND a."legal_entity_id" = NEW."legal_entity_id" AND a."status" = 'APPROVED'
       AND a."bank_name" = NEW."bank_name" AND a."account_number" = NEW."account_number" AND a."account_holder" = NEW."account_holder") THEN
    RAISE EXCEPTION 'invoice needs the approved official account';
  END IF;
  SELECT "handed_on", "status", "version_label", "prospect_id" INTO h FROM "prospectus_handovers" WHERE "id" = NEW."handover_id";
  IF NOT FOUND OR h."status" <> 'ACTIVE' OR h."prospect_id" <> NEW."prospect_id" OR h."version_label" <> NEW."prospectus_version_label" THEN
    RAISE EXCEPTION 'invoice needs the active prospectus handover';
  END IF;
  IF NEW."kind" = 'REGULAR' AND to_char(h."handed_on"::date + 14, 'YYYY-MM-DD') > NEW."issue_date" THEN
    RAISE EXCEPTION 'a regular invoice waits 14 days after the prospectus handover';
  END IF;
  SELECT "ppn_bp", "is_pkp", "invoice_prefix", "invoice_due_days" INTO s FROM "doc_settings" WHERE "legal_entity_id" = NEW."legal_entity_id";
  IF NOT FOUND OR s."invoice_prefix" IS NULL THEN RAISE EXCEPTION 'invoice number prefix is not set'; END IF;
  FOR l IN
    SELECT il."role", il."qty", il."unit_idr", il."amount_idr", il."figure_key", il."claim_text", il."claim_id",
           c."status"::text AS c_status, c."valid_from", c."valid_to", c."figure_key" AS c_key, c."category"::text AS c_cat, c."source_kind"::text AS c_src,
           c."text" AS c_text, c."prospectus_version_id" AS c_ver
    FROM "invoice_lines" il JOIN "claims" c ON c."id" = il."claim_id" WHERE il."invoice_id" = NEW."id"
  LOOP
    IF l.c_status <> 'APPROVED' OR l."valid_from" > today OR (l."valid_to" IS NOT NULL AND l."valid_to" < today)
       OR l.c_src = 'ASUMSI_HQ' OR claim_legal_state(l."claim_id", today) <> 'CLEARED' THEN
      RAISE EXCEPTION 'invoice line is not from a cleared claim';
    END IF;
    IF l."claim_text" IS DISTINCT FROM l.c_text OR l."figure_key" IS DISTINCT FROM l.c_key THEN
      RAISE EXCEPTION 'invoice line differs from its claim';
    END IF;
    IF l.c_ver IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "prospectus_versions" v WHERE v."id" = l.c_ver AND v."label" = NEW."prospectus_version_label") THEN
      RAISE EXCEPTION 'invoice line follows another prospectus';
    END IF;
    IF NEW."kind" = 'BOOKING_FEE' THEN
      IF NOT ((l."role" = 'AMOUNT' AND coalesce(l.c_key, '') = 'biaya.booking' AND l."qty" = 1) OR (l."role" = 'TERMS' AND coalesce(l.c_key, '') = 'biaya.booking.pengembalian')) THEN
        RAISE EXCEPTION 'invoice line is not allowed on a booking fee';
      END IF;
    ELSIF NOT (l."role" = 'AMOUNT' AND l.c_cat = 'KEUANGAN' AND l.c_src = 'PROSPEKTUS' AND coalesce(l.c_key, '') NOT IN ('biaya.booking', 'biaya.booking.pengembalian')) THEN
      RAISE EXCEPTION 'invoice line is not allowed on a regular invoice';
    END IF;
    IF l."role" = 'AMOUNT' THEN
      -- The amount is one of the Rp figures written in the claim's own sentence (dots as thousands separators).
      -- The claim holds exactly one distinct Rp figure and it is the unit (as unitOf in src/lib/docs/invoice-rules.ts).
      IF (SELECT count(DISTINCT replace(m[1], '.', '')::bigint) FROM regexp_matches(l."claim_text", 'Rp ?([0-9]{1,3}([.][0-9]{3}){1,4}|[0-9]{1,15})', 'g') AS m) <> 1
         OR NOT EXISTS (SELECT 1 FROM regexp_matches(l."claim_text", 'Rp ?([0-9]{1,3}([.][0-9]{3}){1,4}|[0-9]{1,15})', 'g') AS m WHERE replace(m[1], '.', '')::bigint = l."unit_idr") THEN
        RAISE EXCEPTION 'invoice amount is not written in its claim';
      END IF;
      amounts := amounts + 1;
      total := total + l."amount_idr";
    ELSE
      terms := terms + 1;
    END IF;
  END LOOP;
  IF amounts < 1 OR (NEW."kind" = 'BOOKING_FEE' AND (amounts <> 1 OR terms < 1)) THEN RAISE EXCEPTION 'invoice lines are incomplete'; END IF;
  IF NEW."subtotal_idr" <> total OR NEW."ppn_bp" <> s."ppn_bp" OR NEW."ppn_idr" <> (total * s."ppn_bp" + 5000) / 10000 THEN
    RAISE EXCEPTION 'invoice totals do not match its lines';
  END IF;
  IF NEW."due_on" IS DISTINCT FROM to_char(NEW."issue_date"::date + s."invoice_due_days", 'YYYY-MM-DD') THEN RAISE EXCEPTION 'invoice due day does not match the settings'; END IF;
  IF s."is_pkp" AND s."ppn_bp" > 0 AND NEW."tax_invoice_ref" IS NULL THEN RAISE EXCEPTION 'invoice tax reference is required'; END IF;
  NEW."number" := s."invoice_prefix" || '/INV/' || substr(NEW."issue_date", 1, 4) || '/' ||
    lpad(invoice_take_number(NEW."legal_entity_id", substr(NEW."issue_date", 1, 4)::integer)::text, 5, '0');
  RETURN NEW;
END $$;
CREATE TRIGGER "invoice_issue" BEFORE UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION "invoice_issue"();

-- Isolation per legal entity, exactly as the other CRM tables (AI-13a).
ALTER TABLE "invoice_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_counters" FORCE ROW LEVEL SECURITY;
CREATE POLICY "invoice_counters_by_legal_entity" ON "invoice_counters"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "invoices_by_legal_entity" ON "invoices"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
ALTER TABLE "invoice_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "invoice_lines_by_legal_entity" ON "invoice_lines"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- The public link carries only the invoice id; as quote_entity does for quotes, this finds the entity of one id (an id only).
CREATE FUNCTION "invoice_entity"("iid" uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  hit uuid := NULL;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    IF EXISTS (SELECT 1 FROM "invoices" WHERE "id" = "iid") THEN
      hit := e;
      EXIT;
    END IF;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN hit;
END $$;

-- Retention (D9): invoices and counters are kept 10 years and never purged, so a prospect that owns an invoice stays (a phone
-- withdrawal removes consent, not the record). The rest of the function is unchanged from 20261126100000_ai13a_crm.
CREATE OR REPLACE FUNCTION "crm_purge_expired"() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  n integer;
  total integer := 0;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    -- The rows are locked first, in id order: the order rescoreEntity (src/lib/crm/scoring.ts) locks
    -- in, so a purge and a rescoring of one entity cannot deadlock.
    DELETE FROM "prospects" WHERE "id" IN (
      SELECT p."id" FROM "prospects" p
      WHERE p."legal_entity_id" = e
        AND NOT EXISTS (SELECT 1 FROM "invoices" i WHERE i."prospect_id" = p."id")
        AND (
          (p."stage" = 'LOST' AND coalesce(p."lost_at", p."updated_at") < now() - interval '12 months')
          OR (
            p."stage" NOT IN ('WON', 'ONBOARDING')
            AND p."created_at" < now() - interval '12 months'
            AND NOT EXISTS (
              SELECT 1 FROM "prospect_phones" ph
              WHERE ph."prospect_id" = p."id" AND ph."consent" AND ph."withdrawn_at" IS NULL
            )
          )
        )
      ORDER BY p."id" FOR UPDATE
    );
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN total;
END $$;

-- Grants. The counters are written only through invoice_take_number: the app's role keeps SELECT and loses the rest. The
-- functions may be called only by roles that hold grants on invoices (as quote_entity and crm_purge_expired).
DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "invoice_take_number"(uuid, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION "invoice_entity"(uuid) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'invoices' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.invoice_take_number(uuid, integer) TO %I', r.grantee);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.invoice_entity(uuid) TO %I', r.grantee);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.invoice_counters FROM %I', r.grantee);
  END LOOP;
END $$;
