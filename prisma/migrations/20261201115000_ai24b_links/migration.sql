-- AI-24b: public links for quotes and the receipt. Needs 20261201110000_ai24_quotes.
-- Rollback: DROP FUNCTION quote_entity(uuid), quotes_purge_expired(); then restore quote_guard() from 20261201110000_ai24_quotes.

-- Once a quote is accepted, the receipt and who made and sent it never change (a later WITHDRAWN keeps them too).
CREATE OR REPLACE FUNCTION "quote_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
  IF OLD."accepted_at" IS NOT NULL AND (
       NEW."accepted_at" IS DISTINCT FROM OLD."accepted_at" OR NEW."accepted_name" IS DISTINCT FROM OLD."accepted_name"
    OR NEW."sent_via" IS DISTINCT FROM OLD."sent_via" OR NEW."created_by" IS DISTINCT FROM OLD."created_by") THEN
    RAISE EXCEPTION 'an accepted quote keeps its receipt';
  END IF;
  RETURN NEW;
END $$;

-- The public link carries only the quote id, not its legal entity, and quotes are FORCE RLS per entity. This function, as the
-- owner, finds the entity of one id and returns it (an id only, nothing else); the caller then reads the row inside
-- withLegalEntities. Who may call it follows crm_report_entities: every role that holds a grant on prospects.
CREATE FUNCTION "quote_entity"("qid" uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  found uuid := NULL;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    IF EXISTS (SELECT 1 FROM "quotes" WHERE "id" = "qid") THEN
      found := e;
      EXIT;
    END IF;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN found;
END $$;

-- Retention (spec 2.8): a quote and its receipt are kept 24 months after valid_until. Like crm_purge_expired, one entity at a
-- time declared to the policy; it deletes nothing else and returns how many quotes went.
CREATE FUNCTION "quotes_purge_expired"() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  n integer;
  total integer := 0;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    DELETE FROM "quotes" WHERE "legal_entity_id" = e AND "valid_until" < to_char(now() AT TIME ZONE 'Asia/Jakarta' - interval '24 months', 'YYYY-MM-DD');
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN total;
END $$;

DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "quote_entity"(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION "quotes_purge_expired"() FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'prospects' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.quote_entity(uuid) TO %I', r.grantee);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.quotes_purge_expired() TO %I', r.grantee);
  END LOOP;
END $$;
