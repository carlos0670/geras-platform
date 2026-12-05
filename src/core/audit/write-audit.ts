import { requireFacilityId } from '../db/query.ts'
import { isTransaction, type Transaction } from '../db/transaction.ts'

export type AuditWrite = {
  facilityId: string
  actorStaffId?: string | null
  action: string
  entityType: string
  entityId?: string | null
  reason?: string | null
  before?: unknown
  after?: unknown
}

function jsonOrNull(value: unknown): string | null {
  if (value === undefined || value === null) return null
  return JSON.stringify(value)
}

export async function writeAudit(tx: Transaction | unknown, input: AuditWrite): Promise<void> {
  if (!isTransaction(tx)) {
    throw new Error('writeAudit exige uma transação já aberta')
  }
  // ADR-0002: a auditoria não se grava sem facility_id do contexto.
  const facilityId = requireFacilityId({ facilityId: input.facilityId })
  await tx.query(
    `INSERT INTO audit_log (
       facility_id, actor_staff_id, action, entity_type, entity_id, reason, before_json, after_json
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
    [
      facilityId,
      input.actorStaffId ?? null,
      input.action,
      input.entityType,
      input.entityId ?? null,
      input.reason ?? null,
      jsonOrNull(input.before),
      jsonOrNull(input.after),
    ],
  )
}
