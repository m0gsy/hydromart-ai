-- AI-20a: a content item may be a Google Business Profile post. Alone in its file: a new enum value cannot be
-- used in the transaction that adds it. Rollback: none needed (an unused enum value is harmless).
ALTER TYPE "ContentChannel" ADD VALUE 'GOOGLE_BUSINESS';
