-- CreateEnum
CREATE TYPE "AgentBuild" AS ENUM ('BUILT', 'NOT_BUILT');

-- CreateEnum
CREATE TYPE "FinanceRule" AS ENUM ('REPEATED_SHORTFALL', 'LARGE_SHORTFALL', 'PAYMENT_AGE_8_PLUS', 'AGENT_SPEND_PACE');

-- CreateEnum
CREATE TYPE "FlagStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'DISMISSED');

-- CreateTable
CREATE TABLE "agents" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "boss_role" TEXT NOT NULL,
    "build" "AgentBuild" NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_spend_caps" (
    "agent_id" TEXT NOT NULL,
    "monthly_cap_micro_idr" BIGINT NOT NULL,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_spend_caps_pkey" PRIMARY KEY ("agent_id")
);

-- CreateTable
CREATE TABLE "agent_spend_cap_events" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "monthly_cap_micro_idr" BIGINT NOT NULL,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_spend_cap_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_locks" (
    "agent_id" TEXT NOT NULL,
    "locked_by_role" TEXT NOT NULL,
    "locked_by" UUID NOT NULL,
    "locked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_locks_pkey" PRIMARY KEY ("agent_id")
);

-- CreateTable
CREATE TABLE "playbook_versions" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),

    CONSTRAINT "playbook_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_work_logs" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "cost_micro_idr" BIGINT NOT NULL DEFAULT 0,
    "outcome" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_work_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weekly_targets" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "week_start" CHAR(10) NOT NULL,
    "proposal" JSONB NOT NULL,
    "proposed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),

    CONSTRAINT "weekly_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_flags" (
    "id" UUID NOT NULL,
    "depot_id" UUID,
    "agent_id" TEXT,
    "rule" "FinanceRule" NOT NULL,
    "period" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "status" "FlagStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acted_by" UUID,
    "acted_at" TIMESTAMPTZ(3),

    CONSTRAINT "finance_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "window_days" INTEGER NOT NULL DEFAULT 14,
    "repeat_days" INTEGER NOT NULL DEFAULT 3,
    "single_shortfall_idr" INTEGER NOT NULL DEFAULT 50000,
    "bucket8_limit_idr" INTEGER NOT NULL DEFAULT 1000000,
    "pace_factor_percent" INTEGER NOT NULL DEFAULT 125,
    "changed_by" UUID,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_spend_cap_events_agent_id_changed_at_idx" ON "agent_spend_cap_events"("agent_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "playbook_versions_agent_id_version_key" ON "playbook_versions"("agent_id", "version");

-- CreateIndex
CREATE INDEX "agent_work_logs_agent_id_at_idx" ON "agent_work_logs"("agent_id", "at");

-- CreateIndex
CREATE UNIQUE INDEX "weekly_targets_agent_id_week_start_key" ON "weekly_targets"("agent_id", "week_start");

-- CreateIndex
CREATE INDEX "finance_flags_status_created_at_idx" ON "finance_flags"("status", "created_at");


-- These tables are the whole team's, network-wide: none holds data of one legal entity (a flag names a
-- depot by id, nothing more), so there is no row level security on them on purpose.

-- One flag per rule, depot, agent and period, NULLs counted as equal (Prisma cannot say that, so it is
-- here): two scans at once raise one flag (ON CONFLICT DO NOTHING in the app).
CREATE UNIQUE INDEX "finance_flags_once" ON "finance_flags" ("rule", coalesce("depot_id", '00000000-0000-0000-0000-000000000000'::uuid), coalesce("agent_id", ''), "period");

-- Shapes the app also checks, held here as well so no writer can break them.
ALTER TABLE "agent_spend_caps" ADD CONSTRAINT "agent_spend_caps_positive" CHECK ("monthly_cap_micro_idr" > 0);
ALTER TABLE "agent_spend_cap_events" ADD CONSTRAINT "agent_spend_cap_events_positive" CHECK ("monthly_cap_micro_idr" > 0);
ALTER TABLE "playbook_versions" ADD CONSTRAINT "playbook_versions_shape" CHECK ("version" >= 1 AND length("body") BETWEEN 1 AND 20000);
ALTER TABLE "agent_work_logs" ADD CONSTRAINT "agent_work_logs_shape" CHECK (
  "cost_micro_idr" >= 0 AND "summary" ~ '^[A-Za-z0-9:._ ,#=/-]{0,200}$' AND "kind" ~ '^[A-Z][A-Z_]{1,39}$');
ALTER TABLE "weekly_targets" ADD CONSTRAINT "weekly_targets_monday" CHECK (
  "week_start" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND extract(isodow FROM "week_start"::date) = 1);
ALTER TABLE "finance_flags" ADD CONSTRAINT "finance_flags_shape" CHECK ("severity" IN ('HIGH', 'MEDIUM'));
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_one_row" CHECK (
  "id" = 1 AND "window_days" BETWEEN 1 AND 31 AND "repeat_days" BETWEEN 1 AND "window_days"
  AND "single_shortfall_idr" >= 0 AND "bucket8_limit_idr" >= 0 AND "pace_factor_percent" BETWEEN 100 AND 1000);

-- A playbook version is never rewritten or deleted: the one allowed change is its approval, once.
CREATE FUNCTION "playbook_version_immutable"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a playbook version is never deleted'; END IF;
  IF OLD."approved_at" IS NOT NULL
     OR NEW."agent_id" IS DISTINCT FROM OLD."agent_id" OR NEW."version" IS DISTINCT FROM OLD."version"
     OR NEW."body" IS DISTINCT FROM OLD."body" OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'a playbook version is immutable; only its first approval may be written';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "playbook_version_immutable" BEFORE UPDATE OR DELETE ON "playbook_versions"
  FOR EACH ROW EXECUTE FUNCTION "playbook_version_immutable"();

-- The cap changes and the work log are append only for every role, the owner included (a REVOKE does
-- not bind the owner): a trigger refuses any rewrite, delete or truncate.
CREATE FUNCTION "append_only"() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER "agent_work_logs_append_only" BEFORE UPDATE OR DELETE ON "agent_work_logs" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "agent_work_logs_no_truncate" BEFORE TRUNCATE ON "agent_work_logs" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "agent_spend_cap_events_append_only" BEFORE UPDATE OR DELETE ON "agent_spend_cap_events" FOR EACH ROW EXECUTE FUNCTION "append_only"();
CREATE TRIGGER "agent_spend_cap_events_no_truncate" BEFORE TRUNCATE ON "agent_spend_cap_events" FOR EACH STATEMENT EXECUTE FUNCTION "append_only"();

-- Records stay records: whatever role the owner's default privileges hand rows to may add and
-- read the cap changes and the work log, never rewrite or delete them. Role-agnostic, as in AI-4.
DO $$
DECLARE r record; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_spend_cap_events', 'agent_work_logs'] LOOP
    FOR r IN
      SELECT DISTINCT grantee FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND table_name = t AND grantee NOT IN (current_user, 'PUBLIC')
    LOOP
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM %I', t, r.grantee);
    END LOOP;
  END LOOP;
END $$;

-- The twelve agents of the Plan. Only Kepala Tim and Keuangan are built in Tahap 2. Every boss role
-- is a role that holds aiTeamRead at hydromart-digital (DIREKTUR, HEAD_OFFICE, FINANCE, MARKETING),
-- or its notice would be refused with BOSS_ROLE_UNKNOWN (test/db/agents.db.test.ts holds the list).
INSERT INTO "agents" ("id", "name", "boss_role", "build", "sort_order", "description") VALUES
  ('kepala-tim', 'Kepala Tim', 'DIREKTUR', 'BUILT', 1, 'Briefing pagi untuk pemilik dan usulan target mingguan tiap agen.'),
  ('keuangan', 'Keuangan', 'FINANCE', 'BUILT', 2, 'Menandai kejanggalan kas dan biaya agen. Hanya membaca.'),
  ('riset-pasar', 'Riset Pasar', 'MARKETING', 'NOT_BUILT', 3, 'Pantauan pesaing dan pasar.'),
  ('konten', 'Konten', 'MARKETING', 'NOT_BUILT', 4, 'Draf konten untuk disetujui manusia.'),
  ('iklan', 'Iklan', 'MARKETING', 'NOT_BUILT', 5, 'Usulan dan pantauan iklan.'),
  ('penerima-lead', 'Penerima Lead', 'MARKETING', 'NOT_BUILT', 6, 'Menerima dan memilah calon mitra baru.'),
  ('tindak-lanjut', 'Tindak Lanjut', 'MARKETING', 'NOT_BUILT', 7, 'Pengingat dan draf tindak lanjut calon mitra.'),
  ('penjadwal', 'Penjadwal Konsultasi', 'MARKETING', 'NOT_BUILT', 8, 'Mengatur jadwal konsultasi.'),
  ('stok-depot', 'Stok Depot', 'FINANCE', 'NOT_BUILT', 9, 'Pantauan stok dan perawatan depot.'),
  ('sdm-ops', 'SDM dan Operasional', 'HEAD_OFFICE', 'NOT_BUILT', 10, 'Pantauan absensi dan beban kerja.'),
  ('layanan-pelanggan', 'Layanan Pelanggan', 'HEAD_OFFICE', 'NOT_BUILT', 11, 'Draf jawaban untuk pelanggan.'),
  ('kepatuhan', 'Kepatuhan', 'DIREKTUR', 'NOT_BUILT', 12, 'Pemeriksaan aturan dan izin.');

-- D14 / #31: Rp1,5 juta a month for the team, Rp375.000 each for the first four agents (micro-rupiah).
INSERT INTO "spend_caps" ("scope", "monthly_cap_micro_idr", "warn_at_percent", "changed_by")
  VALUES ('agent-team', 1500000000000, 80, '00000000-0000-4000-8000-000000000000');
INSERT INTO "agent_spend_caps" ("agent_id", "monthly_cap_micro_idr", "changed_by") VALUES
  ('kepala-tim', 375000000000, '00000000-0000-4000-8000-000000000000'),
  ('keuangan', 375000000000, '00000000-0000-4000-8000-000000000000'),
  ('riset-pasar', 375000000000, '00000000-0000-4000-8000-000000000000'),
  ('konten', 375000000000, '00000000-0000-4000-8000-000000000000');
INSERT INTO "finance_settings" ("id") VALUES (1);
