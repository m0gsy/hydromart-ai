-- AI-25c: WhatsApp reminders for the invoice of a calon mitra, OFF (INVOICE_REMINDERS_ENABLED, also INVOICES_ENABLED). Needs
-- 20261201130000_ai25_invoices. Rollback: DROP TABLE doc_reminders; DROP TYPE "DocReminderStatus", "DocReminderKind", "DocReminderSource";
--   DROP FUNCTION doc_reminders_purge_expired().
-- One row per reminder (source, ref, kind), written once: the UNIQUE index is what makes the daily run idempotent, also under two
-- runs at once. Both sources and every kind are created now (INVOICE: BEFORE3, DUE, LATE3, LATE7; PARTNER_BILL: BEFORE3, LATE1,
-- LATE7) so AI-25d needs no enum migration; AI-25c writes INVOICE rows only. `reason` is a code, never a text.

CREATE TYPE "DocReminderSource" AS ENUM ('INVOICE', 'PARTNER_BILL');
CREATE TYPE "DocReminderKind" AS ENUM ('BEFORE3', 'DUE', 'LATE1', 'LATE3', 'LATE7');
CREATE TYPE "DocReminderStatus" AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'FAILED');

CREATE TABLE "doc_reminders" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "source" "DocReminderSource" NOT NULL,
    "ref_id" UUID NOT NULL,
    "kind" "DocReminderKind" NOT NULL,
    "due_day" CHAR(10) NOT NULL,
    "prospect_id" UUID,
    "status" "DocReminderStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "wa_message_id" UUID,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doc_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "doc_reminders_due_day_shape" CHECK ("due_day" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    CONSTRAINT "doc_reminders_kind_of_source" CHECK (
      ("source" = 'INVOICE' AND "kind" IN ('BEFORE3', 'DUE', 'LATE3', 'LATE7'))
      OR ("source" = 'PARTNER_BILL' AND "kind" IN ('BEFORE3', 'LATE1', 'LATE7'))),
    CONSTRAINT "doc_reminders_reason_code" CHECK ("reason" IS NULL OR "reason" IN ('NO_CONSENT', 'STOPPED', 'PAID', 'VOID', 'MISSED', 'QUIET', 'GATE', 'NO_CONTACT', 'OFF'))
);

CREATE UNIQUE INDEX "doc_reminders_source_ref_id_kind_key" ON "doc_reminders"("source", "ref_id", "kind");
CREATE INDEX "doc_reminders_legal_entity_id_at_idx" ON "doc_reminders"("legal_entity_id", "at");

-- Isolation per legal entity, exactly as the other CRM tables (AI-13a).
ALTER TABLE "doc_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "doc_reminders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "doc_reminders_by_legal_entity" ON "doc_reminders"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- Retention (spec 3.5): a reminder row is kept 24 months, then goes. As quotes_purge_expired: one entity at a time, owner-run.
CREATE FUNCTION "doc_reminders_purge_expired"() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  n integer;
  total integer := 0;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    DELETE FROM "doc_reminders" WHERE "legal_entity_id" = e AND "at" < now() - interval '24 months';
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN total;
END $$;

-- The table is new and follows the owner's default privileges (a uuid key, so no sequence to grant). Only the roles that hold grants on it may purge.
DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "doc_reminders_purge_expired"() FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'doc_reminders' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.doc_reminders_purge_expired() TO %I', r.grantee);
  END LOOP;
END $$;
