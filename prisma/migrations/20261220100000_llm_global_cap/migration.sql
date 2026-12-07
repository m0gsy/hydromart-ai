-- Owner decision 7 Dec 2026: the whole AI web may spend Rp2.500.000 a month on LLM calls (spend_caps scope 'llm',
-- micro-rupiah), with the alarm at 80%. Without this row every LLM call is refused (NO_CAP), and nothing in the app
-- writes it, so production never had one. The narrower caps still apply underneath: the agent team (Rp1,5 jt), each
-- agent, and each role assistant. ON CONFLICT keeps a value that is already there.
-- Rollback: DELETE FROM spend_caps WHERE scope = 'llm'.
INSERT INTO "spend_caps" ("scope", "monthly_cap_micro_idr", "warn_at_percent", "changed_by")
  VALUES ('llm', 2500000000000, 80, '00000000-0000-4000-8000-000000000000')
ON CONFLICT ("scope") DO NOTHING;
