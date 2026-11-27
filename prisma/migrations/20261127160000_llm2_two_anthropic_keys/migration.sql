-- AI-LLM2: which Anthropic key serves first, and the record of each switch between the two.
-- Rollback (nothing else refers to them): DROP TABLE "llm_key_switches"; DROP TABLE "llm_key_settings"; DROP TYPE "LlmKeySlot";

-- CreateEnum
CREATE TYPE "LlmKeySlot" AS ENUM ('SUBSCRIPTION', 'PAYG');

-- CreateTable
CREATE TABLE "llm_key_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "primary" "LlmKeySlot" NOT NULL DEFAULT 'SUBSCRIPTION',
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_key_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "llm_key_settings_one_row" CHECK ("id" = 1)
);

-- CreateTable
CREATE TABLE "llm_key_switches" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "from" "LlmKeySlot" NOT NULL,
    "to" "LlmKeySlot" NOT NULL,
    "reason" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,

    CONSTRAINT "llm_key_switches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "llm_key_switches_shape" CHECK ("from" <> "to" AND "reason" = 'kredit habis' AND "purpose" ~ '^[a-z][a-z0-9:-]{0,63}$')
);

-- CreateIndex
CREATE INDEX "llm_key_switches_at_idx" ON "llm_key_switches"("at");

INSERT INTO "llm_key_settings" ("id") VALUES (1);
