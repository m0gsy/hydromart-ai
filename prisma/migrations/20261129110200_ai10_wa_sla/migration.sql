-- AI-10 (WhatsApp number 2), part 3: SLA marks and the retention function. Rollback:
-- DROP FUNCTION "wa_purge_expired"(uuid); DROP TABLE "wa_sla_marks"; DROP TYPE "WaSlaLevel";

-- CreateEnum
CREATE TYPE "WaSlaLevel" AS ENUM ('REMIND', 'ESCALATE');


-- CreateTable
CREATE TABLE "wa_sla_marks" (
    "conversation_id" UUID NOT NULL,
    "level" "WaSlaLevel" NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "marked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_sla_marks_pkey" PRIMARY KEY ("conversation_id","level")
);


-- AddForeignKey
ALTER TABLE "wa_sla_marks" ADD CONSTRAINT "wa_sla_marks_conversation_id_legal_entity_id_fkey" FOREIGN KEY ("conversation_id", "legal_entity_id") REFERENCES "wa_conversations"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Isolation per legal entity, as in 20261129110000_ai10_wa_core.
ALTER TABLE "wa_sla_marks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wa_sla_marks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "wa_sla_marks_by_legal_entity" ON "wa_sla_marks"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- Retention (defaults for the lawyer list, docs/LEGAL_OPEN_ITEMS.md; not legal advice). One function,
-- run as the owner (SECURITY DEFINER) because no role may bypass row level security. It declares
-- ONE entity to the policy (the PT operator: the caller passes WA2_LEGAL_ENTITY_ID; number 2 has
-- one entity, so no registry is needed) and:
--  1. nulls the body of messages of a conversation closed over 90 days ago (the rows stay for cost
--     reconciliation) and the profile name of a contact with no open or recently closed conversation;
--  2. deletes a contact (with its conversations and messages) idle for 12 months that has no STOP row;
--  3. deletes wa_audit rows over 24 months old;
--  4. deletes wa_optouts rows of a phone whose newest row is a grant and over 3 years old (a phone
--     whose newest row is a revoke is never purged: the do-not-contact rule);
-- and, not scoped to an entity: wa_inbound_events over 30 days, wa_cost_counters over 24 months (WIB).
-- The clock is the database's own. Returns the number of rows changed or deleted.
CREATE FUNCTION "wa_purge_expired"(entity uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $wa$
DECLARE
  n integer;
  total integer := 0;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  PERFORM set_config('app.legal_entity_ids', entity::text, true);

  UPDATE "wa_messages" m SET "body" = NULL
  FROM "wa_conversations" c
  WHERE m."conversation_id" = c."id" AND m."legal_entity_id" = entity
    AND m."body" IS NOT NULL AND c."state" = 'CLOSED' AND c."closed_at" < now() - interval '90 days';
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  UPDATE "wa_contacts" k SET "profile_name" = NULL
  WHERE k."legal_entity_id" = entity AND k."profile_name" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "wa_conversations" c
      WHERE c."contact_id" = k."id" AND (c."state" <> 'CLOSED' OR c."closed_at" >= now() - interval '90 days')
    );
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  DELETE FROM "wa_contacts" k
  WHERE k."legal_entity_id" = entity
    AND coalesce(k."last_inbound_at", k."created_at") < now() - interval '12 months'
    AND NOT EXISTS (
      SELECT 1 FROM "wa_conversations" c
      WHERE c."contact_id" = k."id" AND (c."state" <> 'CLOSED' OR c."last_message_at" >= now() - interval '12 months')
    )
    AND NOT EXISTS (SELECT 1 FROM "wa_optouts" o WHERE o."phone" = k."phone" AND NOT o."granted");
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  DELETE FROM "wa_audit" WHERE "legal_entity_id" = entity AND "at" < now() - interval '24 months';
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  DELETE FROM "wa_optouts" o
  WHERE o."legal_entity_id" = entity
    AND o."phone" IN (
      SELECT x."phone" FROM "wa_optouts" x
      WHERE x."legal_entity_id" = entity
      GROUP BY x."phone"
      HAVING max(x."recorded_at") < now() - interval '3 years'
        AND NOT EXISTS (
          SELECT 1 FROM "wa_optouts" y
          WHERE y."phone" = x."phone" AND NOT y."granted"
            AND y."seq" = (SELECT max(z."seq") FROM "wa_optouts" z WHERE z."phone" = y."phone" AND z."purpose" = y."purpose")
        )
    );
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  DELETE FROM "wa_inbound_events" WHERE "received_at" < now() - interval '30 days';
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  DELETE FROM "wa_cost_counters"
  WHERE "month_key" < to_char((now() AT TIME ZONE 'Asia/Jakarta') - interval '24 months', 'YYYY-MM');
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN total;
END $wa$;
DO $wa$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "wa_purge_expired"(uuid) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'wa_messages' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.wa_purge_expired(uuid) TO %I', r.grantee);
  END LOOP;
END $wa$;
