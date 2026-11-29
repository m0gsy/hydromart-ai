-- AI-20a: Google Business Profile (posts, reviews, replies). Brand data, network-wide: no calon mitra or customer
-- data, no reviewer identity (name and photo are never read), so no row level security (like claims and content).
-- Everything is OFF: gbp_state.paused starts TRUE, a location starts inactive, and no code calls Google until
-- GBP_ENABLED and the keys are set on the box.
-- Rollback (nothing else refers to it): DROP TABLE gbp_replies, gbp_reviews, gbp_publications, gbp_locations,
-- gbp_state; DROP FUNCTION gbp_reply_decided_locked; DROP TYPE "GbpPublicationStatus", "GbpReplyStatus".

CREATE TYPE "GbpPublicationStatus" AS ENUM ('QUEUED', 'POSTED', 'FAILED', 'CANCELLED');
CREATE TYPE "GbpReplyStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'POSTED', 'FAILED');

CREATE TABLE "gbp_locations" (
    "id" UUID NOT NULL,
    "google_name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gbp_locations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gbp_locations_shape" CHECK (length("google_name") BETWEEN 1 AND 200 AND length("title") BETWEEN 1 AND 200),
    -- Nothing posts to a location that is not verified.
    CONSTRAINT "gbp_locations_active_verified" CHECK (NOT "active" OR "verified")
);
CREATE UNIQUE INDEX "gbp_locations_google_name_key" ON "gbp_locations"("google_name");

CREATE TABLE "gbp_publications" (
    "id" UUID NOT NULL,
    "content_item_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "status" "GbpPublicationStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "google_post_name" TEXT,
    "search_url" TEXT,
    "error_code" TEXT,
    "posted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gbp_publications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gbp_publications_shape" CHECK (
      "attempts" BETWEEN 0 AND 20 AND ("error_code" IS NULL OR "error_code" ~ '^[A-Z0-9_]{1,40}$')
      AND ("search_url" IS NULL OR ("search_url" ~ '^https://' AND length("search_url") <= 500))),
    CONSTRAINT "gbp_publications_posted" CHECK (("status" = 'POSTED') = ("google_post_name" IS NOT NULL AND "posted_at" IS NOT NULL))
);
-- A double run cannot post the same item to the same place twice.
CREATE UNIQUE INDEX "gbp_publications_item_location_key" ON "gbp_publications"("content_item_id", "location_id");
CREATE INDEX "gbp_publications_status_idx" ON "gbp_publications"("status");
ALTER TABLE "gbp_publications" ADD CONSTRAINT "gbp_publications_content_item_id_fkey" FOREIGN KEY ("content_item_id") REFERENCES "content_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "gbp_publications" ADD CONSTRAINT "gbp_publications_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "gbp_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "gbp_reviews" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "google_name" TEXT NOT NULL,
    "rating" SMALLINT NOT NULL,
    -- Nulled by the retention job after 12 months, the row deleted after 24.
    "comment" TEXT,
    "created_on" TIMESTAMPTZ(3) NOT NULL,
    "google_updated_at" TIMESTAMPTZ(3) NOT NULL,
    "replied_externally" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gbp_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gbp_reviews_rating" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "gbp_reviews_comment" CHECK ("comment" IS NULL OR length("comment") <= 5000)
);
CREATE UNIQUE INDEX "gbp_reviews_google_name_key" ON "gbp_reviews"("google_name");
CREATE INDEX "gbp_reviews_location_id_created_on_idx" ON "gbp_reviews"("location_id", "created_on");
ALTER TABLE "gbp_reviews" ADD CONSTRAINT "gbp_reviews_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "gbp_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "gbp_replies" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "author" "ContentAuthor" NOT NULL,
    "model" TEXT,
    "status" "GbpReplyStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_by" UUID,
    "last_edited_by" UUID,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    -- sha256 of the review text and its googleUpdatedAt as the approver saw them.
    "review_version" CHAR(64),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "posted_at" TIMESTAMPTZ(3),

    CONSTRAINT "gbp_replies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gbp_replies_shape" CHECK (
      length("body") BETWEEN 1 AND 1000 AND "attempts" BETWEEN 0 AND 20
      AND ("model" IS NULL OR "model" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$')
      AND ("review_version" IS NULL OR "review_version" ~ '^[0-9a-f]{64}$')
      AND ("author" = 'AGENT_LLM') = ("model" IS NOT NULL)),
    CONSTRAINT "gbp_replies_status_consistent" CHECK (
      CASE "status"
        WHEN 'DRAFT' THEN "decided_by" IS NULL AND "decided_at" IS NULL AND "posted_at" IS NULL
        WHEN 'PENDING' THEN "submitted_by" IS NOT NULL AND "review_version" IS NOT NULL AND "decided_by" IS NULL AND "decided_at" IS NULL AND "posted_at" IS NULL
        WHEN 'POSTED' THEN "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "posted_at" IS NOT NULL
        ELSE "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "posted_at" IS NULL
      END),
    -- The approval is a second person's: never who submitted the reply nor who last edited it.
    CONSTRAINT "gbp_replies_second_person" CHECK ("decided_by" IS NULL OR ("decided_by" IS DISTINCT FROM "submitted_by" AND "decided_by" IS DISTINCT FROM "last_edited_by"))
);
CREATE UNIQUE INDEX "gbp_replies_review_id_key" ON "gbp_replies"("review_id");
CREATE INDEX "gbp_replies_status_idx" ON "gbp_replies"("status");
ALTER TABLE "gbp_replies" ADD CONSTRAINT "gbp_replies_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "gbp_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Once decided, who submitted and who last edited are frozen, so the second-person CHECK cannot be sidestepped by
-- rewriting them after the approval. Going back to DRAFT clears decided_by in the same update, which is allowed.
CREATE FUNCTION "gbp_reply_decided_locked"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD."decided_by" IS NOT NULL AND NEW."decided_by" IS NOT NULL
     AND (NEW."submitted_by" IS DISTINCT FROM OLD."submitted_by" OR NEW."last_edited_by" IS DISTINCT FROM OLD."last_edited_by"
          OR NEW."decided_by" IS DISTINCT FROM OLD."decided_by") THEN
    RAISE EXCEPTION 'a decided reply keeps its submitter, editor and approver';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "gbp_reply_decided_locked" BEFORE UPDATE ON "gbp_replies" FOR EACH ROW EXECUTE FUNCTION "gbp_reply_decided_locked"();
-- A new reply is always a draft: the checks above hold every later step (function from AI-30).
CREATE TRIGGER "gbp_replies_new_is_draft" BEFORE INSERT ON "gbp_replies" FOR EACH ROW EXECUTE FUNCTION "new_row_is_draft"();

-- One row. paused starts TRUE: nothing posts and no reply goes out until a person releases it.
CREATE TABLE "gbp_state" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "paused" BOOLEAN NOT NULL DEFAULT true,
    "last_sync_ok_at" TIMESTAMPTZ(3),
    "last_error" TEXT,

    CONSTRAINT "gbp_state_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gbp_state_single" CHECK ("id" = 1),
    CONSTRAINT "gbp_state_error" CHECK ("last_error" IS NULL OR "last_error" ~ '^[A-Z0-9_]{1,40}$')
);
INSERT INTO "gbp_state" ("id") VALUES (1);
