-- AI-21: the role assistants (Supervisor, Keuangan, SDM). Aggregates only; they read as the person.

-- AlterTable: which assistant answered, and the fixed intent key. Never the question.
ALTER TABLE "answer_trail" ADD COLUMN "assistant" TEXT,
ADD COLUMN "intent" TEXT;

-- CreateTable
CREATE TABLE "assistant_spend_caps" (
    "assistant_id" TEXT NOT NULL,
    "monthly_cap_micro_idr" BIGINT NOT NULL,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_spend_caps_pkey" PRIMARY KEY ("assistant_id")
);

-- CreateIndex
CREATE INDEX "answer_trail_assistant_created_at_idx" ON "answer_trail"("assistant", "created_at");

-- The same shape the app checks (src/lib/answer-trail.ts): a key, never a sentence.
-- answer_trail_lists (AI-4) constrains only the two lists, so it stays as it is.
ALTER TABLE "answer_trail" ADD CONSTRAINT "answer_trail_assistant_shape" CHECK (
  ("assistant" IS NULL OR "assistant" ~ '^[a-z][a-z0-9-]{0,39}$')
  AND ("intent" IS NULL OR "intent" ~ '^[a-z][a-z0-9-]{0,39}$')
);
ALTER TABLE "assistant_spend_caps" ADD CONSTRAINT "assistant_spend_caps_positive" CHECK ("monthly_cap_micro_idr" > 0);

-- Network-wide, like agent_spend_caps: no legal entity owns a cap, so no row level security.
-- Rp300.000 a month each (micro-rupiah), with the same seed user as agent_spend_caps.
INSERT INTO "assistant_spend_caps" ("assistant_id", "monthly_cap_micro_idr", "changed_by") VALUES
  ('supervisor', 300000000000, '00000000-0000-4000-8000-000000000000'),
  ('keuangan', 300000000000, '00000000-0000-4000-8000-000000000000'),
  ('sdm', 300000000000, '00000000-0000-4000-8000-000000000000');
