-- AI-18b (video render plan, 7 Dec 2026): the files of a video made in the app, and the bookkeeping around them.
-- This release fills video_clips (a phone clip per frame, uploaded in 8 MiB chunks). The other tables are filled by the next
-- releases of the same plan and stay empty until then: video_audio (the narration cache), video_renders (one MP4 per aspect
-- timeline) and tts_caps / tts_usage (the monthly narration cap). Expand only: the release before this one reads none of them,
-- and its frame reader ignores the new optional frame key `clipId`, so a rollback still reads every row.
-- No row level security: brand data, like content_items; ai_app gets rows through the owner's default privileges.
-- Rollback: DROP TRIGGER "video_clip_attester_not_approver" ON "content_items";
--           DROP TABLE "video_renders", "video_audio", "video_clips", "tts_usage", "tts_caps";
--           DROP FUNCTION "video_clip_attester_not_approver"(), "video_clips_frozen"();
--           DROP TYPE "VideoRenderStatus", "VideoClipStatus".

CREATE TYPE "VideoRenderStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');
CREATE TYPE "VideoClipStatus" AS ENUM ('UPLOADING', 'READY');

-- A clip on the volume at <content_id>/clips/<id>.<ext>. `bytes` is what is on disk so far; READY only once it is all there.
-- The person who uploaded it ticked that it was filmed at a Hydromart depot, with no customer face and with the staff's consent.
-- `source_modified_ms` is the file's own last-modified time as the browser read it, so an upload resumes only with that file.
CREATE TABLE "video_clips" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "content_id" UUID NOT NULL,
    "ext" TEXT NOT NULL,
    "status" "VideoClipStatus" NOT NULL DEFAULT 'UPLOADING',
    "declared_bytes" BIGINT NOT NULL,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "original_name" TEXT NOT NULL,
    "source_modified_ms" BIGINT,
    "attested_by" UUID NOT NULL,
    "attested_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "video_clips_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_clips_shape" CHECK (
      "ext" IN ('mp4', 'mov')
      AND "declared_bytes" BETWEEN 1 AND 209715200
      AND "bytes" BETWEEN 0 AND "declared_bytes"
      AND length("original_name") BETWEEN 1 AND 120
      AND ("source_modified_ms" IS NULL OR "source_modified_ms" >= 0)
      AND ("status" = 'UPLOADING' OR "bytes" = "declared_bytes"))
);
CREATE INDEX "video_clips_content_id_idx" ON "video_clips"("content_id");
ALTER TABLE "video_clips" ADD CONSTRAINT "video_clips_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The consent record and the file's identity never change: who ticked, when, for which post, which file. A clip starts as
-- an empty upload (READY only through its chunks); an upload only grows; a READY clip stays READY with its size; a purged
-- clip stays purged. Only status, bytes and purged_at move. A finished or purged clip stays on record: only an unfinished
-- upload is deleted (the app ends one), unless its post is gone (the cascade of a deleted post).
CREATE FUNCTION "video_clips_frozen"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'UPLOADING' OR NEW."bytes" <> 0 OR NEW."purged_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a clip starts as an empty upload';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF (OLD."status" = 'READY' OR OLD."purged_at" IS NOT NULL) AND EXISTS (SELECT 1 FROM "content_items" WHERE "id" = OLD."content_id") THEN
      RAISE EXCEPTION 'a finished or purged clip stays on record';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."content_id" IS DISTINCT FROM OLD."content_id" OR NEW."ext" IS DISTINCT FROM OLD."ext"
     OR NEW."declared_bytes" IS DISTINCT FROM OLD."declared_bytes" OR NEW."original_name" IS DISTINCT FROM OLD."original_name"
     OR NEW."source_modified_ms" IS DISTINCT FROM OLD."source_modified_ms" OR NEW."attested_by" IS DISTINCT FROM OLD."attested_by"
     OR NEW."attested_at" IS DISTINCT FROM OLD."attested_at" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'a clip keeps who vouched for it, when, and which file it is';
  END IF;
  IF OLD."status" = 'READY' AND (NEW."status" <> 'READY' OR NEW."bytes" <> OLD."bytes") THEN
    RAISE EXCEPTION 'a finished clip stays finished';
  END IF;
  IF NEW."bytes" < OLD."bytes" THEN
    RAISE EXCEPTION 'an upload only grows';
  END IF;
  IF OLD."purged_at" IS NOT NULL AND NEW."purged_at" IS DISTINCT FROM OLD."purged_at" THEN
    RAISE EXCEPTION 'a purged clip stays purged';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "video_clips_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "video_clips" FOR EACH ROW EXECUTE FUNCTION "video_clips_frozen"();

-- The narration of one text, model and voice: <content_id>/audio/<id>.mp3, with the vendor's character timings.
CREATE TABLE "video_audio" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "content_id" UUID NOT NULL,
    "text_hash" CHAR(64) NOT NULL,
    "model" TEXT NOT NULL,
    "voice_id" TEXT NOT NULL,
    "chars" INTEGER NOT NULL,
    "bytes" BIGINT NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "alignment" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "video_audio_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_audio_shape" CHECK (
      "text_hash" ~ '^[0-9a-f]{64}$' AND length("model") BETWEEN 1 AND 64 AND length("voice_id") BETWEEN 1 AND 64
      AND "chars" > 0 AND "bytes" > 0 AND "duration_ms" > 0)
);
CREATE UNIQUE INDEX "video_audio_content_id_text_hash_model_voice_id_key" ON "video_audio"("content_id", "text_hash", "model", "voice_id");
ALTER TABLE "video_audio" ADD CONSTRAINT "video_audio_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One MP4 of one aspect timeline: <content_id>/renders/<id>.mp4. `frames` is a snapshot of video_assets.frames taken in SQL
-- when the row is made, and `frames_md5` its md5 (frames::text) from the same statement: the render reads only the snapshot,
-- and "Ajukan" compares the md5 with the frames of the moment.
CREATE TABLE "video_renders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "content_id" UUID NOT NULL,
    "aspect" "VideoAspect" NOT NULL,
    "frames" JSONB NOT NULL,
    "frames_md5" CHAR(32) NOT NULL,
    "status" "VideoRenderStatus" NOT NULL DEFAULT 'QUEUED',
    "error_code" TEXT,
    "requested_by" UUID NOT NULL,
    "page_token_hash" BYTEA,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "bytes" BIGINT,
    "duration_ms" INTEGER,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "video_renders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "video_renders_shape" CHECK (
      jsonb_typeof("frames") = 'array' AND "frames_md5" ~ '^[0-9a-f]{32}$'
      AND ("error_code" IS NULL OR "error_code" ~ '^[A-Z_]{2,40}$')
      AND (("status" = 'FAILED') = ("error_code" IS NOT NULL))
      AND ("page_token_hash" IS NULL OR length("page_token_hash") = 32)
      AND ("status" <> 'DONE' OR ("bytes" > 0 AND "duration_ms" > 0 AND "finished_at" IS NOT NULL)))
);
CREATE INDEX "video_renders_content_id_aspect_idx" ON "video_renders"("content_id", "aspect");
-- One render on the box at a time, and at most one waiting or running render per aspect timeline of a post.
CREATE UNIQUE INDEX "video_renders_one_running" ON "video_renders" ((true)) WHERE "status" = 'RUNNING';
CREATE UNIQUE INDEX "video_renders_one_active_per_aspect" ON "video_renders"("content_id", "aspect") WHERE "status" IN ('QUEUED', 'RUNNING');
ALTER TABLE "video_renders" ADD CONSTRAINT "video_renders_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The narration cap: one row, characters a month. Without the row nothing is narrated (fail closed).
CREATE TABLE "tts_caps" (
    "id" SMALLINT NOT NULL,
    "monthly_chars" INTEGER NOT NULL,
    "warn_at_percent" INTEGER NOT NULL DEFAULT 80,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tts_caps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tts_caps_shape" CHECK ("id" = 1 AND "monthly_chars" BETWEEN 0 AND 1000000 AND "warn_at_percent" BETWEEN 1 AND 100)
);

-- What a WIB month used: characters reserved before a call and kept on success.
CREATE TABLE "tts_usage" (
    "month_key" CHAR(7) NOT NULL,
    "chars" INTEGER NOT NULL DEFAULT 0,
    "warned_at" TIMESTAMPTZ(3),
    "stopped_at" TIMESTAMPTZ(3),

    CONSTRAINT "tts_usage_pkey" PRIMARY KEY ("month_key"),
    CONSTRAINT "tts_usage_shape" CHECK ("month_key" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "chars" >= 0)
);

-- Owner decision (video render plan, 7 Dec 2026): 30,000 narration characters a month. changed_by as the assist-caps seed.
INSERT INTO "tts_caps" ("id", "monthly_chars", "changed_by") VALUES (1, 30000, '00000000-0000-4000-8000-000000000000')
ON CONFLICT ("id") DO NOTHING;

-- The second person of a video (content_items_second_person) is also not whoever uploaded a clip on its frames: that person
-- vouched for the footage (no customer face, the staff's consent), and the approval is the check on it.
CREATE FUNCTION "video_clip_attester_not_approver"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "video_assets" a
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a."frames") = 'array' THEN a."frames" ELSE '[]'::jsonb END) f
    JOIN "video_clips" c ON c."id"::text = f->>'clipId'
    WHERE a."content_id" = NEW."id" AND c."attested_by" = NEW."decided_by") THEN
    RAISE EXCEPTION 'a video is approved by someone other than who uploaded a clip on its frames';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "video_clip_attester_not_approver" BEFORE UPDATE ON "content_items" FOR EACH ROW
  WHEN (NEW."status" = 'APPROVED' AND OLD."status" IS DISTINCT FROM 'APPROVED')
  EXECUTE FUNCTION "video_clip_attester_not_approver"();
