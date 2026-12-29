-- Every agent of the team runs (owner, 29 Dec 2026): the flags of the three agents that check the depots each morning
-- (Stok Depot, Kepatuhan, SDM dan Operasional), and the eight agents whose work exists marked BUILT, each with a
-- description of what it really does. Expand only: a new table and data, nothing older code reads differently.
-- Rollback: DROP TABLE "ops_flags"; UPDATE "agents" SET "build" = 'NOT_BUILT' WHERE "id" IN ('penerima-lead', 'tindak-lanjut',
-- 'penjadwal', 'stok-depot', 'sdm-ops', 'layanan-pelanggan', 'kepatuhan', 'reputasi');
CREATE TABLE "ops_flags" (
    "id" UUID NOT NULL,
    "agent_id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "depot_id" UUID,
    "depots" INTEGER,
    "period" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" "FlagStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acted_by" UUID,
    "acted_at" TIMESTAMPTZ(3),

    CONSTRAINT "ops_flags_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ops_flags_agent_id_created_at_idx" ON "ops_flags"("agent_id", "created_at");

-- The whole team's, like finance_flags: a depot id at most, no data of one legal entity, so no row level security on purpose.
-- One flag per rule, depot and period, NULLs counted as equal (Prisma cannot say that): a scan that runs twice raises it once.
CREATE UNIQUE INDEX "ops_flags_once" ON "ops_flags" ("agent_id", "rule", coalesce("depot_id", '00000000-0000-0000-0000-000000000000'::uuid), "period");

-- Codes, ids, a day or month and a count: no sentence and no name fits in a row.
ALTER TABLE "ops_flags" ADD CONSTRAINT "ops_flags_shape" CHECK (
  "agent_id" IN ('stok-depot', 'kepatuhan', 'sdm-ops') AND "rule" ~ '^[A-Z][A-Z_]{1,39}$' AND "severity" IN ('HIGH', 'MEDIUM')
  AND "period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?$' AND ("depots" IS NULL OR "depots" > 0));

UPDATE "agents" SET "build" = 'BUILT', "description" = 'Menerima calon mitra dari formulir web, iklan Meta dan WhatsApp, memberi skor, lalu mengabari Sales.' WHERE "id" = 'penerima-lead';
UPDATE "agents" SET "build" = 'BUILT', "description" = 'Mengirim pesan tindak lanjut WhatsApp yang teksnya sudah disetujui kepada calon mitra.' WHERE "id" = 'tindak-lanjut';
UPDATE "agents" SET "build" = 'BUILT', "description" = 'Menawarkan jadwal konsultasi kepada calon mitra dan mengirim pengingatnya.' WHERE "id" = 'penjadwal';
UPDATE "agents" SET "build" = 'BUILT', "description" = 'Memeriksa stok semua depot tiap pagi dan menandai yang habis atau di bawah batas minimum. Hanya membaca.' WHERE "id" = 'stok-depot';
UPDATE "agents" SET "build" = 'BUILT', "description" = 'Memeriksa tindak lanjut temuan, kunjungan supervisor dan persentase kehadiran tiap pagi, tanpa nama orang. Hanya membaca.' WHERE "id" = 'sdm-ops';
UPDATE "agents" SET "build" = 'BUILT', "description" = 'Menjawab pelanggan di WhatsApp dengan jawaban tetap, menerima pesanan, dan meneruskan ke CS.' WHERE "id" = 'layanan-pelanggan';
UPDATE "agents" SET "build" = 'BUILT', "description" = 'Memeriksa uji air, hold mutu dan masa berlaku izin semua depot tiap pagi. Hanya membaca.' WHERE "id" = 'kepatuhan';
UPDATE "agents" SET "build" = 'BUILT' WHERE "id" = 'reputasi';
