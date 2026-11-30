-- Owner, 30 Nov 2026: the franchise is sold by the franchisor PT Indowater Air Minum, not by PT Hydromart Kelola Profesional (HKP, which
-- operates the depots). Calon mitra, number 3, quotes and calon mitra invoices belong to Indowater. In production the AI web filed its
-- only calon mitra (and one AI-26 weekly report run) under Kelola's legal entity id; the call at the bottom re-homes them to Indowater's.
-- Expand-only (no schema change). Elsewhere (staging, CI, laptops) those two ids do not exist, so the call moves nothing.

-- Moves every prospect of from_id to to_id, with its children, and the weekly report runs. Returns the number of prospects moved.
-- Runs inside the migration transaction: an exception rolls everything back, the trigger switch included.
-- Children follow through their composite (id, legal_entity_id) FKs, all ON UPDATE CASCADE: prospect_phones, prospect_history,
-- prospect_follow_ups, prospect_notes, prospect_checklist, prospect_simulations, lead_sla_marks, quotes, lead_attributions.
-- prospectus_handovers (trigger prospectus_handover_lock) and invoices (trigger invoice_guard) REFUSE the cascaded entity change, so
-- they are not moved: any row of them for from_id makes the call fail up front, as does a sales_bookings row.
-- A unique collision in the target entity (the same phone e164, the same sales_report_runs week_start) also fails the call and rolls
-- everything back; production's target entity has no rows.
-- ponytail: lead_score_settings, lead_source_costs, wa_*, sales_slots, assist_* and the other tables with a legal_entity_id that do not
-- reference prospects are out of scope; move them by hand if they ever matter. A sales_bookings row, or an assist_draft that has both a quote and
-- a conversation, would be dragged half way by the cascade (their other composite FK still names from_id), so those are refused by name.
CREATE FUNCTION crm_rehome_entity(from_id uuid, to_id uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE moved integer;
BEGIN
  IF from_id = to_id THEN RETURN 0; END IF;
  PERFORM set_config('app.legal_entity_ids', from_id::text || ',' || to_id::text, true);
  IF EXISTS (SELECT 1 FROM "prospectus_handovers" WHERE "legal_entity_id" = from_id) THEN
    RAISE EXCEPTION 'crm_rehome_entity: prospectus_handovers rows exist (the handover lock refuses an entity change)' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "invoices" WHERE "legal_entity_id" = from_id) THEN
    RAISE EXCEPTION 'crm_rehome_entity: invoices rows exist (an invoice keeps its entity)' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "sales_bookings" WHERE "legal_entity_id" = from_id)
     OR EXISTS (SELECT 1 FROM "assist_drafts" WHERE "legal_entity_id" = from_id AND "quote_id" IS NOT NULL AND "conversation_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'crm_rehome_entity: a booking or a quoted draft with a conversation exists; move it by hand first' USING ERRCODE = '23514';
  END IF;
  ALTER TABLE "prospects" DISABLE TRIGGER "prospect_entity_fixed";
  UPDATE "prospects" SET "legal_entity_id" = to_id WHERE "legal_entity_id" = from_id;
  GET DIAGNOSTICS moved = ROW_COUNT;
  ALTER TABLE "prospects" ENABLE TRIGGER "prospect_entity_fixed";
  UPDATE "sales_report_runs" SET "legal_entity_id" = to_id WHERE "legal_entity_id" = from_id;
  IF moved > 0 THEN
    INSERT INTO "crm_legal_entities" ("legal_entity_id") VALUES (to_id) ON CONFLICT DO NOTHING;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "prospects" WHERE "legal_entity_id" = from_id) THEN
    DELETE FROM "crm_legal_entities" WHERE "legal_entity_id" = from_id;
  END IF;
  RETURN moved;
END $$;
-- The app's role must never call it.
REVOKE ALL ON FUNCTION crm_rehome_entity(uuid, uuid) FROM PUBLIC;

-- Production: Kelola -> Indowater.
SELECT crm_rehome_entity('1ce6230a-d511-4312-b72a-c239bed58702', 'de1c8f0f-a9e4-408b-a6aa-b51541c35f2b');
