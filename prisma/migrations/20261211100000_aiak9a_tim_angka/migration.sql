-- AI-AK9a: the Tim AI numbers. Work log lines get their sources, a link target and a "sensitive" mark; a weekly target can be
-- rejected (and stays as history); one row per agent per day keeps the status for "Kemarin 8 dari 11".
-- Rollback: DROP TABLE agent_status_daily; ALTER TABLE weekly_targets DROP CONSTRAINT weekly_targets_decision, DROP COLUMN rejected_at,
-- rejected_by, rejected_note; ALTER TABLE agent_work_logs DROP CONSTRAINT agent_work_logs_extra, DROP COLUMN sources, ref_type, ref_id,
-- sensitive; DROP FUNCTION agent_work_sources_ok(jsonb). (agent_work_logs is append only: the trigger refuses rewrites, not column changes.)

-- A list of at most 10 `{label, ref}` objects, nothing else: ids and short names, never free text.
CREATE FUNCTION "agent_work_sources_ok"(s jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT s IS NULL OR (
    jsonb_typeof(s) = 'array' AND jsonb_array_length(s) <= 10 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(s) e
      WHERE jsonb_typeof(e) <> 'object'
         OR (SELECT count(*) FROM jsonb_object_keys(e)) <> 2
         OR jsonb_typeof(e -> 'label') IS DISTINCT FROM 'string' OR jsonb_typeof(e -> 'ref') IS DISTINCT FROM 'string'
         OR (e ->> 'label') !~ '^[A-Za-z0-9:._ ,#=/()-]{1,80}$' OR (e ->> 'ref') !~ '^[A-Za-z0-9:._#=/-]{1,120}$'));
$$;

ALTER TABLE "agent_work_logs" ADD COLUMN "sources" JSONB, ADD COLUMN "ref_type" TEXT, ADD COLUMN "ref_id" TEXT, ADD COLUMN "sensitive" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "agent_work_logs" ADD CONSTRAINT "agent_work_logs_extra" CHECK (
  "agent_work_sources_ok"("sources")
  AND ("ref_type" IS NULL) = ("ref_id" IS NULL)
  AND ("ref_type" IS NULL OR ("ref_type" ~ '^[A-Z][A-Z_]{1,39}$' AND "ref_id" ~ '^[A-Za-z0-9:._-]{1,64}$')));

ALTER TABLE "weekly_targets" ADD COLUMN "rejected_at" TIMESTAMPTZ(3), ADD COLUMN "rejected_by" UUID, ADD COLUMN "rejected_note" TEXT;
-- Approving and rejecting are exclusive; a rejection carries who, when and a note of 1 to 300 characters, all together.
ALTER TABLE "weekly_targets" ADD CONSTRAINT "weekly_targets_decision" CHECK (
  ("rejected_at" IS NULL) = ("rejected_by" IS NULL) AND ("rejected_at" IS NULL) = ("rejected_note" IS NULL)
  AND ("rejected_at" IS NULL OR ("approved_at" IS NULL AND "approved_by" IS NULL AND char_length("rejected_note") BETWEEN 1 AND 300)));

CREATE TABLE "agent_status_daily" (
    "date" CHAR(10) NOT NULL,
    "agent_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "cost_micro_idr" BIGINT NOT NULL DEFAULT 0,
    "approved" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "agent_status_daily_pkey" PRIMARY KEY ("date", "agent_id")
);
ALTER TABLE "agent_status_daily" ADD CONSTRAINT "agent_status_daily_shape" CHECK (
  "date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
  AND "status" IN ('BERJALAN', 'DIJEDA', 'MATI', 'PLAFON', 'BELUM_AKTIF', 'BELUM_DIBANGUN', 'GAGAL')
  AND "cost_micro_idr" >= 0 AND "approved" >= 0 AND "rejected" >= 0);
