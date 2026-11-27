-- AI-12a: the quality-hold state of a depot, kept from depot.quality_hold_changed.
-- Rollback (nothing else refers to it): DROP TABLE "depot_hold_states"; DROP TYPE "HoldStatus";

-- CreateEnum
CREATE TYPE "HoldStatus" AS ENUM ('ACTIVE', 'ENDED');

-- CreateTable
CREATE TABLE "depot_hold_states" (
    "depot_id" UUID NOT NULL,
    "status" "HoldStatus" NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "depot_hold_states_pkey" PRIMARY KEY ("depot_id")
);
