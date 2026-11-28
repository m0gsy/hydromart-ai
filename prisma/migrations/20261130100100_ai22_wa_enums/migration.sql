-- SA-1: new enum values, in their own file: ALTER TYPE ... ADD VALUE cannot be used in the
-- transaction that adds it, and `migrate deploy` fails if it shares a file with code that does.
-- Only the SALES line ever holds a MARKETING cap row; number 2 has none and still sends no marketing.
ALTER TYPE "WaCategory" ADD VALUE IF NOT EXISTS 'MARKETING';
ALTER TYPE "WaMessageKind" ADD VALUE IF NOT EXISTS 'INTERACTIVE';
ALTER TYPE "WaOptSource" ADD VALUE IF NOT EXISTS 'BUTTON';
