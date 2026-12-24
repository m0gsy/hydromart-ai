-- UU PDP: a CS manager erases one number of number 2 on its owner's request (src/lib/wa/cs.ts eraseNumber).
-- Expand only: one audit action; older code never writes or reads it. wa_audit stays append-only.
-- Rollback: none needed (an unused enum value is harmless; Postgres cannot drop one in place).
ALTER TYPE "WaAuditAction" ADD VALUE 'ERASE';
