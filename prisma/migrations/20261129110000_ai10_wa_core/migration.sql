-- AI-10 (WhatsApp number 2), part 1: contacts, conversations, messages, the dedupe keys, menu
-- sessions and the audit. Nothing reads or writes them yet. Rollback (nothing else refers to them, run
-- parts 3 and 2 first): DROP TABLE "wa_audit", "wa_menu_sessions", "wa_inbound_events", "wa_messages",
-- "wa_conversations", "wa_contacts"; then DROP TYPE the Wa* enums created below.

-- CreateEnum
CREATE TYPE "WaConversationState" AS ENUM ('BOT', 'WAITING_CS', 'WITH_CS', 'CLOSED');


-- CreateEnum
CREATE TYPE "WaCloseReason" AS ENUM ('RESOLVED', 'CUSTOMER_GONE', 'DUPLICATE');


-- CreateEnum
CREATE TYPE "WaDirection" AS ENUM ('IN', 'OUT');


-- CreateEnum
CREATE TYPE "WaSender" AS ENUM ('CUSTOMER', 'BOT', 'CS', 'SYSTEM');


-- CreateEnum
CREATE TYPE "WaMessageKind" AS ENUM ('TEXT', 'TEMPLATE', 'UNSUPPORTED');


-- CreateEnum
CREATE TYPE "WaMessageStatus" AS ENUM ('RECEIVED', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'CANCELLED');


-- CreateEnum
CREATE TYPE "WaCategory" AS ENUM ('SERVICE', 'UTILITY');


-- CreateEnum
CREATE TYPE "WaAuditAction" AS ENUM ('OPEN', 'REPLY', 'TEMPLATE', 'CLAIM', 'RELEASE', 'ASSIGN', 'CLOSE', 'REOPEN', 'REVEAL_PHONE', 'CAP_EDIT', 'PAUSE', 'RESUME');


-- CreateTable
CREATE TABLE "wa_contacts" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "profile_name" VARCHAR(60),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_inbound_at" TIMESTAMPTZ(3),

    CONSTRAINT "wa_contacts_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "wa_conversations" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "state" "WaConversationState" NOT NULL DEFAULT 'BOT',
    "assigned_to" UUID,
    "assigned_name" VARCHAR(80),
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handoff_at" TIMESTAMPTZ(3),
    "first_response_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by" UUID,
    "close_reason" "WaCloseReason",
    "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unread" INTEGER NOT NULL DEFAULT 0,
    "window_until" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "wa_conversations_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "wa_messages" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "direction" "WaDirection" NOT NULL,
    "sender" "WaSender" NOT NULL,
    "sender_account" UUID,
    "kind" "WaMessageKind" NOT NULL,
    "body" TEXT,
    "meta_message_id" TEXT,
    "status" "WaMessageStatus" NOT NULL,
    "category" "WaCategory",
    "error_code" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimed_at" TIMESTAMPTZ(3),
    "processed_at" TIMESTAMPTZ(3),
    "month_key" CHAR(7) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "wa_messages_pkey" PRIMARY KEY ("id")
);


-- CreateTable
CREATE TABLE "wa_inbound_events" (
    "event_key" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,

    CONSTRAINT "wa_inbound_events_pkey" PRIMARY KEY ("event_key")
);


-- CreateTable
CREATE TABLE "wa_menu_sessions" (
    "conversation_id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "node" TEXT NOT NULL,
    "strikes" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_menu_sessions_pkey" PRIMARY KEY ("conversation_id")
);


-- CreateTable
CREATE TABLE "wa_audit" (
    "id" UUID NOT NULL,
    "legal_entity_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor" UUID NOT NULL,
    "action" "WaAuditAction" NOT NULL,
    "conversation_id" UUID,
    "detail" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "wa_audit_pkey" PRIMARY KEY ("id")
);


-- CreateIndex
CREATE INDEX "wa_contacts_legal_entity_id_last_inbound_at_idx" ON "wa_contacts"("legal_entity_id", "last_inbound_at");


-- CreateIndex
CREATE UNIQUE INDEX "wa_contacts_id_legal_entity_id_key" ON "wa_contacts"("id", "legal_entity_id");


-- CreateIndex
CREATE UNIQUE INDEX "wa_contacts_legal_entity_id_phone_key" ON "wa_contacts"("legal_entity_id", "phone");


-- CreateIndex
CREATE INDEX "wa_conversations_legal_entity_id_state_last_message_at_idx" ON "wa_conversations"("legal_entity_id", "state", "last_message_at");


-- CreateIndex
CREATE INDEX "wa_conversations_assigned_to_state_idx" ON "wa_conversations"("assigned_to", "state");


-- CreateIndex
CREATE UNIQUE INDEX "wa_conversations_id_legal_entity_id_key" ON "wa_conversations"("id", "legal_entity_id");


-- CreateIndex
CREATE INDEX "wa_messages_conversation_id_created_at_idx" ON "wa_messages"("conversation_id", "created_at");


-- CreateIndex
CREATE INDEX "wa_messages_status_created_at_idx" ON "wa_messages"("status", "created_at");


-- CreateIndex
CREATE INDEX "wa_inbound_events_received_at_idx" ON "wa_inbound_events"("received_at");


-- CreateIndex
CREATE UNIQUE INDEX "wa_menu_sessions_conversation_id_legal_entity_id_key" ON "wa_menu_sessions"("conversation_id", "legal_entity_id");


-- CreateIndex
CREATE INDEX "wa_audit_legal_entity_id_at_idx" ON "wa_audit"("legal_entity_id", "at");


-- AddForeignKey
ALTER TABLE "wa_conversations" ADD CONSTRAINT "wa_conversations_contact_id_legal_entity_id_fkey" FOREIGN KEY ("contact_id", "legal_entity_id") REFERENCES "wa_contacts"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_conversation_id_legal_entity_id_fkey" FOREIGN KEY ("conversation_id", "legal_entity_id") REFERENCES "wa_conversations"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "wa_menu_sessions" ADD CONSTRAINT "wa_menu_sessions_conversation_id_legal_entity_id_fkey" FOREIGN KEY ("conversation_id", "legal_entity_id") REFERENCES "wa_conversations"("id", "legal_entity_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- What Prisma cannot say.
-- One open conversation per contact; a CLOSED one is history.
CREATE UNIQUE INDEX "wa_conversations_one_open" ON "wa_conversations"("contact_id") WHERE "state" <> 'CLOSED';
-- Meta's id of a message is unique once we have it (inbound always, outbound after the send).
CREATE UNIQUE INDEX "wa_messages_meta_message_id_key" ON "wa_messages"("meta_message_id") WHERE "meta_message_id" IS NOT NULL;
-- The inbound backlog the sweep finishes after a crash.
CREATE INDEX "wa_messages_inbound_backlog" ON "wa_messages"("created_at") WHERE "direction" = 'IN' AND "processed_at" IS NULL;

-- Isolation per legal entity, the policy of every CRM table (20261126100000_ai13a_crm), FORCEd so
-- that a query outside withLegalEntities() sees and takes nothing. wa_inbound_events holds keys
-- only and is not scoped (like hd_events).
DO $wa$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_contacts', 'wa_conversations', 'wa_messages', 'wa_menu_sessions', 'wa_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ("legal_entity_id" = ANY (string_to_array(nullif(current_setting(''app.legal_entity_ids'', true), ''''), '','')::uuid[])) '
      || 'WITH CHECK ("legal_entity_id" = ANY (string_to_array(nullif(current_setting(''app.legal_entity_ids'', true), ''''), '','')::uuid[]))',
      t || '_by_legal_entity', t);
  END LOOP;
END $wa$;

-- The audit stays a record: whatever role the owner's default privileges hand rows to may add and
-- read it, never rewrite or delete it (the retention function below deletes it as the owner).
-- Role-agnostic, as in AI-4. NOTE: acts on the roles that hold grants when this runs.
DO $wa$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'wa_audit' AND grantee NOT IN (current_user, 'PUBLIC')
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', 'wa_audit', r.grantee);
  END LOOP;
END $wa$;
