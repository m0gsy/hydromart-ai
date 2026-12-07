-- HD depot codes are free text of up to 30 characters, and live ones hold spaces ("BKS-Puri Gading"): on
-- 8 Dec 2026, 5 of 22 active depots could not be uploaded as a serving depot or given their own assumptions.
-- Both shapes take src/lib/area/depot-code.ts now: letters, digits, _ and -, with spaces inside but not at either
-- end, 1 to 30 characters. Only the depot part of each CHECK changes; every row that passed before still passes.

ALTER TABLE "market_rows" DROP CONSTRAINT "market_rows_shape";
ALTER TABLE "market_rows" ADD CONSTRAINT "market_rows_shape" CHECK (
  "businesses" >= 0
  AND "with_phone" BETWEEN 0 AND "businesses"
  AND "pct_with_phone" BETWEEN 0 AND 1
  AND "category" ~ '^[a-z_]{2,30}$'
  AND (
    ("level" = 'KECAMATAN' AND "code" ~ '^\d{7}$')
    OR ("level" = 'KELURAHAN' AND "code" ~ '^\d{10}$')
    OR ("level" = 'CELL1KM' AND "code" ~ '^-?\d{1,5}:-?\d{1,5}$')
  )
  AND "served_by_depot" ~ '^([A-Za-z0-9]([A-Za-z0-9 _-]{0,28}[A-Za-z0-9_-])?)?$'
);

ALTER TABLE "assumption_values" DROP CONSTRAINT "assumption_values_shape";
ALTER TABLE "assumption_values" ADD CONSTRAINT "assumption_values_shape" CHECK (
  (("num" IS NOT NULL)::int + ("text" IS NOT NULL)::int) = 1
  AND "scope" ~ '^(all|cat:[a-z_]{2,30}|seg:[A-Z]{3,10}|ramp:[1-6]|prov:\d{2}|kec:\d{7}|depot:[A-Za-z0-9]([A-Za-z0-9 _-]{0,28}[A-Za-z0-9_-])?)$'
);
