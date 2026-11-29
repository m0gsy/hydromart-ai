-- AI-19 PR-B review: the draft limits count every ATTEMPT (failed ones too), so a failing call cannot be repeated without bound.
-- Ids, kind, time and an outcome code only; no text. Rollback: DROP TABLE "assist_attempts"; and re-create assist_purge_expired from 20261203120000_ai19b_built.
CREATE TABLE "assist_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "outcome" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assist_attempts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "assist_attempts_requested_by_created_at_idx" ON "assist_attempts"("requested_by", "created_at");
CREATE INDEX "assist_attempts_conversation_id_created_at_idx" ON "assist_attempts"("conversation_id", "created_at");

ALTER TABLE "assist_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "assist_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "assist_attempts_by_legal_entity" ON "assist_attempts"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));

-- Retention: an attempt is kept 24 hours (the limits look back one hour). Same function, one more DELETE.
CREATE OR REPLACE FUNCTION "assist_purge_expired"(entity uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $ap$
DECLARE
  n integer;
  total integer := 0;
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
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  DELETE FROM "assist_attempts" WHERE "legal_entity_id" = entity AND "created_at" < now() - interval '24 hours';
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN total;
END $ap$;
