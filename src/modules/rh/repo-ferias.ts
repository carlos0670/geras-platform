import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export async function latestVacationPrevious(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  workDate: string,
): Promise<string | null> {
  const rows = await queryInTransaction<{ previous_code: string | null }>(
    tx,
    { facilityId },
    `SELECT previous_code
     FROM scale_revisions
     WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date AND reason = 'férias aprovadas'
     ORDER BY created_at DESC
     LIMIT 1`,
    [staffId, workDate],
  )
  return rows[0]?.previous_code ?? null
}

export type VacationRow = {
  id: string
  staff_id: string
  staff_name: string
  starts_on: string
  ends_on: string
  business_days: number
  deducted_prev: number
  deducted_curr: number
  status: string
  decision_note: string | null
}

export async function listVacationRows(facilityId: string): Promise<VacationRow[]> {
  return query<VacationRow>(
    { facilityId },
    `SELECT v.id, v.staff_id, s.full_name AS staff_name,
            to_char(v.starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(v.ends_on, 'YYYY-MM-DD') AS ends_on,
            v.business_days, v.deducted_prev, v.deducted_curr, v.status, v.decision_note
     FROM vacation_requests v
     JOIN staff s ON s.id = v.staff_id AND s.facility_id = v.facility_id
     WHERE v.facility_id = $1
     ORDER BY v.starts_on DESC, s.full_name`,
  )
}

export async function lockVacation(tx: Transaction, facilityId: string, requestId: string): Promise<VacationRow | null> {
  const rows = await queryInTransaction<VacationRow>(
    tx,
    { facilityId },
    `SELECT v.id, v.staff_id, s.full_name AS staff_name,
            to_char(v.starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(v.ends_on, 'YYYY-MM-DD') AS ends_on,
            v.business_days, v.deducted_prev, v.deducted_curr, v.status, v.decision_note
     FROM vacation_requests v
     JOIN staff s ON s.id = v.staff_id AND s.facility_id = v.facility_id
     WHERE v.facility_id = $1 AND v.id = $2
     FOR UPDATE OF v`,
    [requestId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function insertVacation(
  tx: Transaction,
  facilityId: string,
  input: { staffId: string; startsOn: string; endsOn: string; businessDays: number },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO vacation_requests (facility_id, staff_id, starts_on, ends_on, business_days)
     VALUES ($1, $2, $3::date, $4::date, $5)
     RETURNING id`,
    [input.staffId, input.startsOn, input.endsOn, input.businessDays],
  )
  return rows[0]!.id
}

export async function updateVacation(
  tx: Transaction,
  facilityId: string,
  requestId: string,
  input: {
    startsOn: string
    endsOn: string
    businessDays: number
    deductedPrev: number
    deductedCurr: number
    status: string
    decidedBy: string | null
    note: string | null
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE vacation_requests
     SET starts_on = $3::date,
         ends_on = $4::date,
         business_days = $5,
         deducted_prev = $6,
         deducted_curr = $7,
         status = $8,
         decided_by = $9,
         decided_at = CASE WHEN $9::uuid IS NULL THEN decided_at ELSE now() END,
         decision_note = $10,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [
      requestId,
      input.startsOn,
      input.endsOn,
      input.businessDays,
      input.deductedPrev,
      input.deductedCurr,
      input.status,
      input.decidedBy,
      input.note,
    ],
  )
  return rows.length === 1
}

export async function hasApprovedOverlap(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  startsOn: string,
  endsOn: string,
  exceptId: string | null,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT id
     FROM vacation_requests
     WHERE facility_id = $1 AND staff_id = $2 AND status = 'aprovado'
       AND starts_on <= $4::date AND ends_on >= $3::date
       AND ($5::uuid IS NULL OR id <> $5)
     LIMIT 1`,
    [staffId, startsOn, endsOn, exceptId],
  )
  return rows.length === 1
}
