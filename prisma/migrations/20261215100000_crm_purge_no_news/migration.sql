-- Retention: a calon mitra with no news is purged 12 months after their last contact, consent or not.
-- Rollback: restore crm_purge_expired() from 20261201130000_ai25_invoices (CREATE OR REPLACE with that body; no data change here).
--   A rollback restores the function only: rows a run has already deleted are gone.
-- A read-only count on 4 Dec 2026 found nothing the new branch would delete in production (1 prospect, created 2026-11-06) or staging (0).
-- Owner decision of 4 Dec 2026, now the privacy policy's "12 bulan setelah kabar terakhir". Until now a prospect still in process
-- with an active consented phone was kept forever. The two old branches and the invoice exclusion are unchanged; a third branch
-- takes any prospect that is not WON / ONBOARDING (LOST has its own branch) whose last contact FROM THE PERSON is over 12 months ago.
-- That contact is the latest of: prospects.created_at; an inbound WhatsApp (wa_contacts.last_inbound_at, or a wa_messages row with
-- direction IN) on any line, matched by number (wa_contacts.phone is the E.164 digits without the plus, prospect_phones.e164 has it);
-- a Meta lead row (meta_leads.created_at); a repeat form / Meta / chat submission (the system history row "... dikirim lagi" or
-- "chat WhatsApp nomor 3", by_account_id NULL); a booking the person made through their link (sales_bookings, channel LINK); a quote the person accepted (quotes.accepted_at, set by
-- the public link after the last-4-digits phone check).
-- Not counted: a quote link that was only opened (first_opened_at / last_opened_at: staff, link previews and bots open links too),
-- outbound messages, staff edits, updated_at, notes, follow-ups, stage changes, consent_at (a staff action stamps it
-- when they record consent), so Sales writing to someone who never answers does not keep their data.
-- Every table read here has FORCE row level security on the same app.legal_entity_ids setting this function sets per entity.
CREATE OR REPLACE FUNCTION "crm_purge_expired"() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e uuid;
  n integer;
  total integer := 0;
  previous text := coalesce(current_setting('app.legal_entity_ids', true), '');
BEGIN
  FOR e IN SELECT "legal_entity_id" FROM "crm_legal_entities" LOOP
    PERFORM set_config('app.legal_entity_ids', e::text, true);
    -- The rows are locked first, in id order: the order rescoreEntity (src/lib/crm/scoring.ts) locks
    -- in, so a purge and a rescoring of one entity cannot deadlock.
    DELETE FROM "prospects" WHERE "id" IN (
      SELECT p."id" FROM "prospects" p
      WHERE p."legal_entity_id" = e
        AND NOT EXISTS (SELECT 1 FROM "invoices" i WHERE i."prospect_id" = p."id")
        AND (
          (p."stage" = 'LOST' AND coalesce(p."lost_at", p."updated_at") < now() - interval '12 months')
          OR (
            p."stage" NOT IN ('WON', 'ONBOARDING')
            AND p."created_at" < now() - interval '12 months'
            AND NOT EXISTS (
              SELECT 1 FROM "prospect_phones" ph
              WHERE ph."prospect_id" = p."id" AND ph."consent" AND ph."withdrawn_at" IS NULL
            )
          )
          OR (
            p."stage" NOT IN ('WON', 'ONBOARDING', 'LOST')
            AND p."created_at" < now() - interval '12 months'
            AND NOT EXISTS (
              SELECT 1 FROM "prospect_phones" ph JOIN "wa_contacts" wc
                ON wc."legal_entity_id" = ph."legal_entity_id" AND wc."phone" = substr(ph."e164", 2)
              WHERE ph."prospect_id" = p."id" AND wc."last_inbound_at" >= now() - interval '12 months'
            )
            AND NOT EXISTS (
              SELECT 1 FROM "prospect_phones" ph
                JOIN "wa_contacts" wc ON wc."legal_entity_id" = ph."legal_entity_id" AND wc."phone" = substr(ph."e164", 2)
                JOIN "wa_conversations" wv ON wv."contact_id" = wc."id" AND wv."legal_entity_id" = wc."legal_entity_id"
                JOIN "wa_messages" wm ON wm."conversation_id" = wv."id" AND wm."legal_entity_id" = wv."legal_entity_id"
              WHERE ph."prospect_id" = p."id" AND wm."direction" = 'IN' AND wm."created_at" >= now() - interval '12 months'
            )
            AND NOT EXISTS (
              SELECT 1 FROM "meta_leads" ml WHERE ml."prospect_id" = p."id" AND ml."created_at" >= now() - interval '12 months'
            )
            AND NOT EXISTS (
              SELECT 1 FROM "prospect_history" h
              WHERE h."prospect_id" = p."id" AND h."kind" = 'DETAILS' AND h."by_account_id" IS NULL
                AND h."note" IN ('formulir dikirim lagi', 'iklan Meta dikirim lagi', 'chat WhatsApp nomor 3')
                AND h."at" >= now() - interval '12 months'
            )
            AND NOT EXISTS (
              SELECT 1 FROM "quotes" q WHERE q."prospect_id" = p."id" AND q."accepted_at" >= now() - interval '12 months'
            )
            AND NOT EXISTS (
              SELECT 1 FROM "sales_bookings" b
              WHERE b."prospect_id" = p."id" AND b."channel" = 'LINK' AND b."created_at" >= now() - interval '12 months'
            )
          )
        )
      ORDER BY p."id" FOR UPDATE
    );
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
  END LOOP;
  PERFORM set_config('app.legal_entity_ids', previous, true);
  RETURN total;
END $$;
-- Grants: CREATE OR REPLACE keeps the function's existing ACL (the roles 20261126100000_ai13a_crm granted); nothing is widened.
