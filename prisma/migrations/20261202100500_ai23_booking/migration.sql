-- SA-6 (AI-23): a calon mitra books a 30-minute talk with Sales. Slots are Sales' own (no external calendar in v1).
-- Nothing reads or writes either table until SALES_BOOKING_ENABLED and SALES_BOOKING_SECRET are set.
-- A new table follows the owner's default privileges, so no GRANT is needed (no sequence, no identity column).
-- Rollback (nothing else refers to them): DROP TABLE "sales_bookings"; DROP TABLE "sales_slots"; DROP TYPE "SalesBookingChannel"; DROP TYPE "SalesBookingState"; DROP TYPE "SalesSlotState";

-- CreateEnum
CREATE TYPE "SalesSlotState" AS ENUM ('OPEN', 'BOOKED', 'CANCELLED');
CREATE TYPE "SalesBookingState" AS ENUM ('CONFIRMED', 'CANCELLED', 'DONE', 'NO_SHOW');
CREATE TYPE "SalesBookingChannel" AS ENUM ('WHATSAPP', 'LINK');

-- CreateTable
CREATE TABLE "sales_slots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "state" "SalesSlotState" NOT NULL DEFAULT 'OPEN',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_slots_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sales_bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "legal_entity_id" UUID NOT NULL,
    "slot_id" UUID NOT NULL,
    "prospect_id" UUID NOT NULL,
    "state" "SalesBookingState" NOT NULL DEFAULT 'CONFIRMED',
    "channel" "SalesBookingChannel" NOT NULL,
    "confirmed_msg_id" UUID,
    "remind_day_at" TIMESTAMPTZ(3),
    "remind_hour_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_by" TEXT,

    CONSTRAINT "sales_bookings_pkey" PRIMARY KEY ("id")
);

-- A slot is one person's one starting time; a booking child names (id, entity) of its slot and prospect, so it can never cross entities.
CREATE UNIQUE INDEX "sales_slots_account_id_starts_at_key" ON "sales_slots"("account_id", "starts_at");
CREATE UNIQUE INDEX "sales_slots_id_legal_entity_id_key" ON "sales_slots"("id", "legal_entity_id");
CREATE INDEX "sales_slots_open_idx" ON "sales_slots"("legal_entity_id", "starts_at") WHERE "state" = 'OPEN';
CREATE INDEX "sales_bookings_prospect_id_idx" ON "sales_bookings"("prospect_id");
ALTER TABLE "sales_slots" ADD CONSTRAINT "sales_slots_span_check" CHECK ("ends_at" > "starts_at");

-- A booking goes with its slot and with its prospect (the CRM purge deletes the prospect, so this covers it).
ALTER TABLE "sales_bookings" ADD CONSTRAINT "sales_bookings_slot_id_legal_entity_id_fkey" FOREIGN KEY ("slot_id", "legal_entity_id") REFERENCES "sales_slots"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_bookings" ADD CONSTRAINT "sales_bookings_prospect_id_legal_entity_id_fkey" FOREIGN KEY ("prospect_id", "legal_entity_id") REFERENCES "prospects"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What Prisma cannot say. One live booking per slot (a cancelled one keeps its row, so the slot can be booked again)
-- and one live booking per calon mitra (the database refuses a second, not a read).
CREATE UNIQUE INDEX "sales_bookings_one_per_slot" ON "sales_bookings"("slot_id") WHERE "state" = 'CONFIRMED';
CREATE UNIQUE INDEX "sales_bookings_one_per_prospect" ON "sales_bookings"("prospect_id") WHERE "state" = 'CONFIRMED';

-- Isolation per legal entity, the policy of every wa_* table (20261129110000_ai10_wa_core), FORCEd so that a query
-- outside withLegalEntities() sees and takes nothing.
ALTER TABLE "sales_slots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_slots" FORCE ROW LEVEL SECURITY;
CREATE POLICY "sales_slots_by_legal_entity" ON "sales_slots"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
ALTER TABLE "sales_bookings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_bookings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "sales_bookings_by_legal_entity" ON "sales_bookings"
  USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]))
  WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting('app.legal_entity_ids', true), ''), ',')::uuid[]));
