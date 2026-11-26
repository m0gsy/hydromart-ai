-- CreateEnum
CREATE TYPE "Seriousness" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'NOT_ASSESSED');

-- CreateEnum
CREATE TYPE "Responsiveness" AS ENUM ('FAST', 'SLOW', 'NONE', 'NOT_ASSESSED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "HistoryKind" ADD VALUE 'ASSESSMENT';
ALTER TYPE "HistoryKind" ADD VALUE 'DETAILS';

-- AlterTable
ALTER TABLE "prospects" ADD COLUMN     "responsiveness" "Responsiveness" NOT NULL DEFAULT 'NOT_ASSESSED',
ADD COLUMN     "seriousness" "Seriousness" NOT NULL DEFAULT 'NOT_ASSESSED';

-- AlterTable
ALTER TABLE "lead_score_settings" ADD COLUMN     "points" JSONB;

