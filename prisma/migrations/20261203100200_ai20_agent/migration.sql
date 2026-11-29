-- AI-20a: the Reputasi agent. NOT_BUILT until the review screens exist (AI-20c flips it). No spend cap row,
-- so no LLM spend: the reply templates work without one. Rollback: DELETE FROM agents WHERE id = 'reputasi'.
INSERT INTO "agents" ("id", "name", "boss_role", "build", "sort_order", "description") VALUES
  ('reputasi', 'Reputasi', 'MARKETING', 'NOT_BUILT', 13, 'Ulasan Google dan draf balasan untuk disetujui manusia.')
ON CONFLICT ("id") DO NOTHING;
