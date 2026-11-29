-- AI-30c D2: the Iklan agent is built (it drafts ad variants and nothing else; a person submits and approves).
-- Rollback: UPDATE agents SET build = 'NOT_BUILT' WHERE id = 'iklan'.
UPDATE "agents" SET "build" = 'BUILT' WHERE "id" = 'iklan';
