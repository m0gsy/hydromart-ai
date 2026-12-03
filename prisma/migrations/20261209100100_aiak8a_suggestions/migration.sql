-- AI-AK8a: the AI's suggestions on a calon mitra, and the person's decision on each.
-- Rollback: DROP TABLE "prospect_suggestions"; DROP TYPE "SuggestionStatus", "SuggestionKind";
CREATE TYPE "SuggestionKind" AS ENUM ('ASSIGN_PIC', 'SEND_AGREEMENT');
CREATE TYPE "SuggestionStatus" AS ENUM ('BARU', 'DITERIMA', 'DIABAIKAN');

CREATE TABLE "prospect_suggestions" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "kind" "SuggestionKind" NOT NULL,
    "text" TEXT NOT NULL,
    "basis" TEXT NOT NULL,
    "pic_account_id" UUID,
    "status" "SuggestionStatus" NOT NULL DEFAULT 'BARU',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "follow_up_id" UUID,

    CONSTRAINT "prospect_suggestions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "prospect_suggestions_prospect_id_kind_idx" ON "prospect_suggestions"("prospect_id", "kind");
CREATE INDEX "prospect_suggestions_legal_entity_id_status_idx" ON "prospect_suggestions"("legal_entity_id", "status");

-- At most one open (BARU) suggestion of a kind per prospect.
CREATE UNIQUE INDEX "prospect_suggestions_one_baru" ON "prospect_suggestions"("prospect_id", "kind") WHERE "status" = 'BARU';

ALTER TABLE "prospect_suggestions" ADD CONSTRAINT "prospect_suggestions_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "prospect_suggestions" ADD CONSTRAINT "prospect_suggestions_shape" CHECK (
  char_length("text") BETWEEN 1 AND 200
  AND char_length("basis") BETWEEN 1 AND 300
  AND ("note" IS NULL OR char_length("note") BETWEEN 1 AND 280)
  -- A decision has a time; an open suggestion has none.
  AND (("status" = 'BARU') = ("decided_at" IS NULL))
  -- A person's decision names them; only a withdrawal by the system leaves the person empty.
  AND ("status" <> 'DITERIMA' OR "decided_by" IS NOT NULL)
);

-- Isolation per legal entity: the policy of every CRM table (see 20261126100000_ai13a_crm).
ALTER TABLE "prospect_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "prospect_suggestions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "prospect_suggestions_by_legal_entity" ON "prospect_suggestions"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
