-- AI-AK7b: a video's frames as structured data: [{ n, name, startSec, endSec, subtitle, motion[], aspect }], validated in
-- the app (src/lib/video/frames.ts); the database only holds the shape (an array of 1 to 60) and locks it with the script
-- once the post is submitted. Old rows stay NULL: every reader falls back to the shot list and the on-screen text.
-- Rollback: restore video_assets_locked from 20261202120100_ai18_video; ALTER TABLE video_assets DROP CONSTRAINT video_assets_frames_shape, DROP COLUMN frames.

ALTER TABLE "video_assets" ADD COLUMN "frames" JSONB;
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_frames_shape" CHECK (
  "frames" IS NULL OR (jsonb_typeof("frames") = 'array' AND jsonb_array_length("frames") BETWEEN 1 AND 60));

-- As before, plus the frames: a submitted post keeps them as it keeps its words.
CREATE OR REPLACE FUNCTION "video_assets_locked"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "ContentStatus";
BEGIN
  SELECT "status" INTO s FROM "content_items" WHERE "id" = COALESCE(NEW."content_id", OLD."content_id");
  IF FOUND AND s NOT IN ('DRAFT', 'REJECTED') THEN
    IF TG_OP = 'UPDATE' AND NEW."shot_list" = OLD."shot_list" AND NEW."on_screen_text" = OLD."on_screen_text"
       AND NEW."duration_sec" = OLD."duration_sec" AND NEW."aspect" = OLD."aspect" AND NEW."tracking_code" = OLD."tracking_code"
       AND NEW."frames" IS NOT DISTINCT FROM OLD."frames" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'the video details of a submitted post cannot change';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
