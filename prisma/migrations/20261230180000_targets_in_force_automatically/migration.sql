-- A weekly target is in force by itself (owner, 30 Dec 2026): proposals piled up undecided, so the ones still waiting
-- become in force now, with approved_by left NULL ("in force automatically"). Data only: no table or column changes.
-- Rollback: these rows cannot be told apart from later automatic ones except by "approved_by" IS NULL; rolling back means
-- UPDATE "weekly_targets" SET "approved_at" = NULL WHERE "approved_by" IS NULL.
UPDATE "weekly_targets" SET "approved_at" = now() WHERE "approved_at" IS NULL AND "rejected_at" IS NULL;
