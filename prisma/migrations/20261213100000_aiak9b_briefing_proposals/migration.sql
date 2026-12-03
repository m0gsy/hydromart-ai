-- AI-AK9b: the stored morning briefing, the Kepala Tim's cap proposals, a playbook draft that switches its agent on when approved, and
-- what a person did with an agent's own suggestion.
-- Rollback, in this order: first CREATE OR REPLACE FUNCTION playbook_version_immutable() as in 20261126160000_ai29_agent_team (without
-- the three new columns); then ALTER TABLE playbook_versions DROP CONSTRAINT playbook_versions_proposal, DROP COLUMN activate_on_approval,
-- DROP COLUMN proposed_rule, DROP COLUMN proposed_by; then DROP TABLE agent_suggestion_decisions; DROP TABLE cap_proposals;
-- DROP TABLE team_briefings; DROP FUNCTION cap_proposal_guard().

CREATE TABLE "team_briefings" (
    "date" CHAR(10) NOT NULL,
    "body" JSONB NOT NULL,
    "composed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "team_briefings_pkey" PRIMARY KEY ("date")
);
ALTER TABLE "team_briefings" ADD CONSTRAINT "team_briefings_shape" CHECK (
  "date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND jsonb_typeof("body") = 'object');

CREATE TABLE "cap_proposals" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "month" CHAR(7) NOT NULL,
    "cap_micro_idr" BIGINT NOT NULL,
    "previous_cap_micro_idr" BIGINT NOT NULL,
    "spent_micro_idr" BIGINT NOT NULL,
    "week_micro_idr" BIGINT NOT NULL,
    "projected_micro_idr" BIGINT NOT NULL,
    "proposed_by" TEXT NOT NULL,
    "proposed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "approved" BOOLEAN,
    "reverted_at" TIMESTAMPTZ(3),
    CONSTRAINT "cap_proposals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "cap_proposals_agent_id_proposed_at_idx" ON "cap_proposals"("agent_id", "proposed_at");
-- One open proposal per agent: two runs at once propose once (createMany skipDuplicates is ON CONFLICT DO NOTHING).
CREATE UNIQUE INDEX "cap_proposals_one_open" ON "cap_proposals" ("agent_id") WHERE "decided_at" IS NULL;
ALTER TABLE "cap_proposals" ADD CONSTRAINT "cap_proposals_shape" CHECK (
  "month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  AND "cap_micro_idr" > "previous_cap_micro_idr" AND "previous_cap_micro_idr" > 0
  AND "spent_micro_idr" >= 0 AND "week_micro_idr" >= 0 AND "projected_micro_idr" >= 0
  AND ("decided_at" IS NULL) = ("decided_by" IS NULL) AND ("decided_at" IS NULL) = ("approved" IS NULL)
  AND ("reverted_at" IS NULL OR "approved" IS TRUE));

CREATE TABLE "agent_suggestion_decisions" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "rule_code" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "note" TEXT,
    "decided_by" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_suggestion_decisions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "agent_suggestion_decisions_agent_id_rule_code_decided_at_idx" ON "agent_suggestion_decisions"("agent_id", "rule_code", "decided_at");
ALTER TABLE "agent_suggestion_decisions" ADD CONSTRAINT "agent_suggestion_decisions_shape" CHECK (
  "decision" IN ('ACCEPTED', 'IGNORED') AND ("decision" = 'ACCEPTED' OR ("note" IS NOT NULL AND char_length("note") BETWEEN 1 AND 300)));

-- A playbook draft the Kepala Tim proposed carries the rule it answers and who proposed it; both come together with the switch-on mark.
ALTER TABLE "playbook_versions" ADD COLUMN "activate_on_approval" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "proposed_rule" TEXT, ADD COLUMN "proposed_by" TEXT;
ALTER TABLE "playbook_versions" ADD CONSTRAINT "playbook_versions_proposal" CHECK ("activate_on_approval" = false OR ("proposed_rule" IS NOT NULL AND "proposed_by" IS NOT NULL));

-- The three new columns are as immutable as the body (only the first approval may be written).
CREATE OR REPLACE FUNCTION "playbook_version_immutable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a playbook version is never deleted'; END IF;
  IF OLD."approved_at" IS NOT NULL
     OR NEW."agent_id" IS DISTINCT FROM OLD."agent_id" OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."body" IS DISTINCT FROM OLD."body" OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
     OR NEW."activate_on_approval" IS DISTINCT FROM OLD."activate_on_approval"
     OR NEW."proposed_rule" IS DISTINCT FROM OLD."proposed_rule" OR NEW."proposed_by" IS DISTINCT FROM OLD."proposed_by" THEN
    RAISE EXCEPTION 'a playbook version is immutable; only its first approval may be written';
  END IF;
  RETURN NEW;
END $$;

-- A decision is a record: a cap proposal changes only by its first decision (who, when, approved) and, once, by being put back;
-- the rest of it never. Nothing is deleted.
CREATE FUNCTION "cap_proposal_guard"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a cap proposal is never deleted'; END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."agent_id" IS DISTINCT FROM OLD."agent_id" OR NEW."month" IS DISTINCT FROM OLD."month"
     OR NEW."cap_micro_idr" IS DISTINCT FROM OLD."cap_micro_idr" OR NEW."previous_cap_micro_idr" IS DISTINCT FROM OLD."previous_cap_micro_idr"
     OR NEW."spent_micro_idr" IS DISTINCT FROM OLD."spent_micro_idr" OR NEW."week_micro_idr" IS DISTINCT FROM OLD."week_micro_idr"
     OR NEW."projected_micro_idr" IS DISTINCT FROM OLD."projected_micro_idr" OR NEW."proposed_by" IS DISTINCT FROM OLD."proposed_by"
     OR NEW."proposed_at" IS DISTINCT FROM OLD."proposed_at" THEN
    RAISE EXCEPTION 'a cap proposal is never rewritten; only its decision and its putting back may be written';
  END IF;
  IF OLD."decided_at" IS NOT NULL AND (NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decided_by" IS DISTINCT FROM OLD."decided_by" OR NEW."approved" IS DISTINCT FROM OLD."approved") THEN
    RAISE EXCEPTION 'a cap proposal is decided once';
  END IF;
  IF OLD."reverted_at" IS NOT NULL AND NEW."reverted_at" IS DISTINCT FROM OLD."reverted_at" THEN
    RAISE EXCEPTION 'a cap proposal is put back once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "cap_proposals_guard" BEFORE UPDATE OR DELETE ON "cap_proposals" FOR EACH ROW EXECUTE FUNCTION "cap_proposal_guard"();

-- What a person did with a suggestion is append only, for every role (the pattern of agent_spend_cap_events and agent_work_logs).
CREATE TRIGGER "agent_suggestion_decisions_append_only" BEFORE UPDATE OR DELETE ON "agent_suggestion_decisions" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "agent_suggestion_decisions_no_truncate" BEFORE TRUNCATE ON "agent_suggestion_decisions" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'agent_suggestion_decisions' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.agent_suggestion_decisions FROM %I', r.grantee);
  END LOOP;
END $$;
