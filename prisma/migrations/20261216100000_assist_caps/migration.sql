-- Owner decision 4 Dec 2026: the two WhatsApp assistants (cs-faq, sales-asisten) get a monthly cap of Rp300.000 each
-- (micro-rupiah, like every agent_spend_caps row). Without a row an agent had no cap = no spend, so this opens nothing by itself.
-- The team cap (spend_caps scope 'agent-team') still applies on top. The other layers stay closed: ASSIST_ENABLED and
-- ASSIST_NOTICE_OK blank, LLM_ROUTES must name the purposes, LLM_PERSONAL_DATA_VENDORS blank.
-- Rollback: DELETE FROM agent_spend_caps WHERE agent_id IN ('cs-faq', 'sales-asisten').
INSERT INTO "agent_spend_caps" ("agent_id", "monthly_cap_micro_idr", "changed_by") VALUES
  ('cs-faq', 300000000000, '00000000-0000-4000-8000-000000000000'),
  ('sales-asisten', 300000000000, '00000000-0000-4000-8000-000000000000')
ON CONFLICT ("agent_id") DO NOTHING;
