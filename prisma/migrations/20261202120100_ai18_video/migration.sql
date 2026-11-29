-- AI-18 (video): a VIDEO post of the content calendar carries a script (the body), a shot list and a
-- tracking code. Links only: no video file is stored here, the person records and publishes by hand and pastes
-- the public URL. Brand data, no row level security (like content_items).
-- Rollback: DROP TABLE video_assets; DROP TYPE "VideoAspect"; DROP FUNCTION video_needs_asset, video_tayang_cleared,
-- video_assets_locked (the enum values stay: PostgreSQL cannot drop them).

CREATE TYPE "VideoAspect" AS ENUM ('VERTICAL', 'WIDE', 'SQUARE');

CREATE TABLE "video_assets" (
    "content_id" UUID NOT NULL,
    "duration_sec" INTEGER NOT NULL,
    "aspect" "VideoAspect" NOT NULL,
    "shot_list" TEXT NOT NULL,
    "on_screen_text" TEXT NOT NULL DEFAULT '',
    -- 'v-' + 6 characters from the column's own random hex; PR A (attribution) reads it as the lead source of a video.
    "tracking_code" TEXT NOT NULL DEFAULT ('v-' || substr(md5(random()::text || clock_timestamp()::text), 1, 6)),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "video_assets_pkey" PRIMARY KEY ("content_id")
);
CREATE UNIQUE INDEX "video_assets_tracking_code_key" ON "video_assets"("tracking_code");
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_content_id_fkey" FOREIGN KEY ("content_id") REFERENCES "content_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_shape" CHECK (
  "duration_sec" BETWEEN 5 AND 600
  AND length("shot_list") BETWEEN 1 AND 1200 AND length("on_screen_text") <= 300
  AND "tracking_code" ~ '^v-[a-z0-9]{6}$'
  -- house rules: no web address, no handle, no run of 7 digits (a phone number)
  AND "shot_list" !~* 'http|@|[0-9]{7}' AND "on_screen_text" !~* 'http|@|[0-9]{7}');

-- A VIDEO post cannot be submitted without its asset, and a post's format is fixed once it is submitted.
CREATE FUNCTION "video_needs_asset"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."status" NOT IN ('DRAFT', 'REJECTED') AND NEW."format" IS DISTINCT FROM OLD."format" THEN
    RAISE EXCEPTION 'the format of a submitted post cannot change';
  END IF;
  IF NEW."format" = 'VIDEO' AND NEW."status" = 'PENDING' AND OLD."status" IS DISTINCT FROM 'PENDING'
     AND NOT EXISTS (SELECT 1 FROM "video_assets" WHERE "content_id" = NEW."id") THEN
    RAISE EXCEPTION 'a video post needs its video details before it is submitted';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "video_needs_asset" BEFORE UPDATE ON "content_items" FOR EACH ROW EXECUTE FUNCTION "video_needs_asset"();

-- The script details keep their words once the post is submitted (the promise content_transition makes for title and body).
CREATE FUNCTION "video_assets_locked"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s "ContentStatus";
BEGIN
  SELECT "status" INTO s FROM "content_items" WHERE "id" = COALESCE(NEW."content_id", OLD."content_id");
  IF FOUND AND s NOT IN ('DRAFT', 'REJECTED') THEN
    IF TG_OP = 'UPDATE' AND NEW."shot_list" = OLD."shot_list" AND NEW."on_screen_text" = OLD."on_screen_text"
       AND NEW."duration_sec" = OLD."duration_sec" AND NEW."aspect" = OLD."aspect" AND NEW."tracking_code" = OLD."tracking_code" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'the video details of a submitted post cannot change';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER "video_assets_locked" BEFORE INSERT OR UPDATE OR DELETE ON "video_assets" FOR EACH ROW EXECUTE FUNCTION "video_assets_locked"();

-- Going TAYANG: the video is public marketing like the site, so every cited claim that needs a legal opinion
-- (finance, partnership, any official figure) must be CLEARED on the day it went up, and the public URL is recorded
-- (https; the host allow-list is checked in the service). Preparing and approving the script is possible earlier.
CREATE FUNCTION "video_tayang_cleared"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE bad integer;
BEGIN
  IF NEW."format" <> 'VIDEO' OR NEW."status" <> 'TAYANG' OR OLD."status" = 'TAYANG' THEN RETURN NEW; END IF;
  IF NEW."tayang_url" IS NULL THEN RAISE EXCEPTION 'a video needs its public address to go live'; END IF;
  SELECT count(*) INTO bad FROM "content_claims" cc JOIN "claims" c ON c."id" = cc."claim_id"
    WHERE cc."content_id" = NEW."id" AND (c."category" IN ('KEUANGAN', 'KEMITRAAN') OR c."figure_key" IS NOT NULL)
      AND claim_legal_state(c."id", NEW."tayang_on") <> 'CLEARED';
  IF bad > 0 THEN RAISE EXCEPTION 'a video cites a claim without a legal clearance'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "video_tayang_cleared" BEFORE UPDATE ON "content_items" FOR EACH ROW EXECUTE FUNCTION "video_tayang_cleared"();
