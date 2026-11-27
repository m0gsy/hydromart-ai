-- AI-12b: which overdue approvals were escalated, once each (kind + item id).
-- Rollback (nothing else refers to it): DROP TABLE "approval_escalations";

-- CreateTable
CREATE TABLE "approval_escalations" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "item_id" UUID NOT NULL,
    "escalated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "escalated_to" TEXT NOT NULL,

    CONSTRAINT "approval_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "approval_escalations_kind_item_id_key" ON "approval_escalations"("kind", "item_id");
