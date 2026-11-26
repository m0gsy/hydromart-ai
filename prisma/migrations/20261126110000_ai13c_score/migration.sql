-- CreateEnum
CREATE TYPE "Seriousness" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'NOT_ASSESSED');

-- CreateEnum
CREATE TYPE "Responsiveness" AS ENUM ('FAST', 'SLOW', 'NONE', 'NOT_ASSESSED');

-- AlterTable
ALTER TABLE "prospects" ADD COLUMN     "responsiveness" "Responsiveness" NOT NULL DEFAULT 'NOT_ASSESSED',
ADD COLUMN     "seriousness" "Seriousness" NOT NULL DEFAULT 'NOT_ASSESSED';

-- AlterTable
ALTER TABLE "lead_score_settings" ADD COLUMN     "points" JSONB;

