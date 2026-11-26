-- AI-13d: a calon mitra becomes ONBOARDING when hydromart tells the AI web that HQ activated the
-- depot (event depot.onboarded). The event names the prospect and the depot, never the legal
-- entity, and no role may bypass row level security, so the one write is this function: it runs
-- as the owner (SECURITY DEFINER), finds the prospect by walking the legal entities in
-- crm_legal_entities with only that entity declared to the policy (as crm_purge_expired does), and
-- changes nothing but a prospect that is WON. It is idempotent: a second delivery finds the
-- prospect already ONBOARDING and does nothing.
-- Returns: 'marked', 'already' (ONBOARDING), 'not_won' (any other stage) or 'unknown' (no such prospect).
CREATE FUNCTION "crm_mark_onboarded"(p_prospect uuid, p_depot uuid, p_code text, p_at timestamptz) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  found_stage "ProspectStage";
  result text := 'unknown';
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  IF p_code IS NULL OR char_length(p_code) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'a depot code is 1 to 40 characters' USING ERRCODE = '22023';
  END IF;
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" ORDER BY "legal_entity_id" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    SELECT "stage" INTO found_stage FROM "prospects" WHERE "id" = p_prospect FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF found_stage = 'ONBOARDING' THEN
      result := 'already';
    ELSIF found_stage <> 'WON' THEN
      result := 'not_won';
    ELSE
      UPDATE "prospects" SET "stage" = 'ONBOARDING', "onboarded_depot_id" = p_depot, "onboarded_depot_code" = p_code,
        "onboarded_at" = p_at, "depot_draft_status" = 'ACTIVATED', "updated_at" = now()
      WHERE "id" = p_prospect;
      INSERT INTO "prospect_history" ("id", "prospect_id", "legal_entity_id", "kind", "from_value", "to_value", "note", "by_account_id", "at")
      VALUES (gen_random_uuid(), p_prospect, e, 'ONBOARDED', 'WON', 'ONBOARDING', p_code, NULL, p_at);
      result := 'marked';
    END IF;
    EXIT;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN result;
END $$;

-- Only the roles that hold grants on prospects may call it, like the purge: the app role must
-- exist before `migrate deploy` (README, "What HD-9 has to give the database").
DO $$
DECLARE r record;
BEGIN
  REVOKE ALL ON FUNCTION "crm_mark_onboarded"(uuid, uuid, text, timestamptz) FROM PUBLIC;
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'prospects' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.crm_mark_onboarded(uuid, uuid, text, timestamptz) TO %I', r.grantee);
  END LOOP;
END $$;
