-- AI-18 (video): the two new enum values, alone in their file because ALTER TYPE ... ADD VALUE cannot share a
-- transaction with the statements that use the value (the next migration).
ALTER TYPE "ContentFormat" ADD VALUE IF NOT EXISTS 'VIDEO';
ALTER TYPE "ContentChannel" ADD VALUE IF NOT EXISTS 'YOUTUBE';
