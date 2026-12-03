-- CreateEnum
CREATE TYPE "ChartNoteKind" AS ENUM ('ACARA', 'GANGGUAN', 'PROMO', 'LAINNYA');

-- CreateTable
CREATE TABLE "chart_notes" (
    "id" UUID NOT NULL,
    "date" CHAR(10) NOT NULL,
    "depot_id" UUID,
    "kind" "ChartNoteKind" NOT NULL,
    "text" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chart_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chart_notes_date_idx" ON "chart_notes"("date");

-- Shapes the app also checks, held here as well so no writer can break them.
ALTER TABLE "chart_notes" ADD CONSTRAINT "chart_notes_shape" CHECK (
  "date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND char_length("text") BETWEEN 1 AND 140);
