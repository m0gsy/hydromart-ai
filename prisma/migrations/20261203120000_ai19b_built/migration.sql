-- AI-19 PR-B: the two assist agents are built (they draft; a person edits and sends), and the retention of their drafts.
-- Both stay off until ASSIST_ENABLED + ASSIST_NOTICE_OK + exact LLM_ROUTES + LLM_PERSONAL_DATA_VENDORS. No cap row is added: no cap = no spend.
-- Rollback: UPDATE "agents" SET "build" = 'NOT_BUILT' WHERE "id" IN ('cs-faq', 'sales-asisten'); DROP FUNCTION "assist_purge_expired"(uuid).
UPDATE "agents" SET "build" = 'BUILT' WHERE "id" IN ('cs-faq', 'sales-asisten');

-- Retention (spec 4.5), one entity at a time like wa_purge_expired (no role may bypass row level security; the clock is the database's):
--  * a discarded draft goes at once;
--  * FAQ / REPLY / QUALIFY: 24 hours after creation if unused, 7 days after use;
--  * SUMMARY: with the conversation's messages, i.e. when wa_purge_expired empties them (closed over 90 days ago). A conversation that is deleted takes its drafts by the cascade.
-- PROPOSAL (AI-27 PR-C) goes with its quote and is not touched here. Returns the number of rows deleted.
CREATE FUNCTION "assist_purge_expired"(entity uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $ap$
DECLARE
  n integer;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  PERFORM set_config('app.legal_entity_ids', entity::text, true);
  DELETE FROM "assist_drafts" d
  WHERE d."legal_entity_id" = entity AND (
    d."discarded_at" IS NOT NULL
    OR (d."kind" IN ('FAQ', 'REPLY', 'QUALIFY') AND (
         (d."used_at" IS NULL AND d."created_at" < now() - interval '24 hours')
      OR (d."used_at" IS NOT NULL AND d."used_at" < now() - interval '7 days')))
    OR (d."kind" = 'SUMMARY' AND EXISTS (
         SELECT 1 FROM "wa_conversations" c
         WHERE c."id" = d."conversation_id" AND c."state" = 'CLOSED' AND c."closed_at" < now() - interval '90 days'))
  );
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN n;
END $ap$;
DO $ap$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "assist_purge_expired"(uuid) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'assist_drafts' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.assist_purge_expired(uuid) TO %I', r.grantee);
  END LOOP;
END $ap$;
