-- AK-5b: the combined consult form's place text and the BPS kecamatan it matched. All nullable: older
-- prospects have none. The RLS policy of prospects is row-level (legal_entity_id), so it covers the new
-- columns as they are; the purge deletes whole rows, so locationText goes with its prospect.
ALTER TABLE "prospects" ADD COLUMN "location_text" TEXT, ADD COLUMN "district_code" CHAR(7), ADD COLUMN "district_name" TEXT;
