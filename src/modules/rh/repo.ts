import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type ActivePinRow = {
  id: string
  full_name: string
  badge_code: string
  pin_defined: boolean
  locked_until: Date | null
}

export type PinSecretRow = {
  id: string
  active: boolean
  pda_pin_hash: string | null
  pda_pin_salt: string | null
  pda_pin_fails: number
  pda_pin_locked_until: Date | null
}

export type StaffRow = {
  id: string
  role_id: string
  badge_code: string
  full_name: string
  tax_id: string | null
  social_security_id: string | null
  phone: string | null
  email: string | null
  job_title: string | null
  contract_type: string | null
  hired_on: string
  terminated_on: string | null
  termination_reason: string | null
  active: boolean
  default_shift: string | null
  daily_shift_minutes: number
  vacation_left: number
  vacation_previous: number
  base_salary_cents: string | null
  username: string | null
  active_sessions: number
}

export type StaffWrite = {
  roleId: string
  badgeCode: string
  fullName: string
  taxId: string | null
  socialSecurityId: string | null
  phone: string | null
  email: string | null
  jobTitle: string | null
  contractType: string | null
  hiredOn: string
  defaultShift: string | null
  dailyShiftMinutes: number
  vacationLeft: number
  vacationPrevious: number
  baseSalaryCents: number | null
}

const staffSelect = `
  s.id, s.role_id, s.badge_code, s.full_name, s.tax_id, s.social_security_id,
  s.phone, s.email, s.job_title, s.contract_type,
  to_char(s.hired_on, 'YYYY-MM-DD') AS hired_on,
  to_char(s.terminated_on, 'YYYY-MM-DD') AS terminated_on,
  s.termination_reason, s.active, s.default_shift, s.daily_shift_minutes, s.vacation_left, s.vacation_previous,
  s.base_salary_cents::text AS base_salary_cents,
  l.username,
  COALESCE(sess.active_sessions, 0)::int AS active_sessions
`

const staffFrom = `
  FROM staff s
  LEFT JOIN staff_logins l ON l.staff_id = s.id AND l.facility_id = s.facility_id
  LEFT JOIN (
    SELECT staff_id, count(*)::int AS active_sessions
    FROM staff_sessions
    WHERE facility_id = $1 AND revoked_at IS NULL AND expires_at > now()
    GROUP BY staff_id
  ) sess ON sess.staff_id = s.id
`

export async function listStaffRows(facilityId: string): Promise<StaffRow[]> {
  return query<StaffRow>(
    { facilityId },
    `SELECT ${staffSelect}
     ${staffFrom}
     WHERE s.facility_id = $1
     ORDER BY s.active DESC, s.full_name`,
  )
}

export async function lockStaff(tx: Transaction, facilityId: string, staffId: string): Promise<StaffRow | null> {
  const rows = await queryInTransaction<StaffRow>(
    tx,
    { facilityId },
    `SELECT s.id, s.role_id, s.badge_code, s.full_name, s.tax_id, s.social_security_id,
            s.phone, s.email, s.job_title, s.contract_type,
            to_char(s.hired_on, 'YYYY-MM-DD') AS hired_on,
            to_char(s.terminated_on, 'YYYY-MM-DD') AS terminated_on,
            s.termination_reason, s.active, s.default_shift, s.daily_shift_minutes, s.vacation_left, s.vacation_previous,
            s.base_salary_cents::text AS base_salary_cents,
            NULL::text AS username,
            0::int AS active_sessions
     FROM staff s
     WHERE s.facility_id = $1 AND s.id = $2
     FOR UPDATE`,
    [staffId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function countActiveWithRoles(tx: Transaction, facilityId: string, roleIds: readonly string[]): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM staff
     WHERE facility_id = $1 AND active = TRUE AND role_id = ANY($2::uuid[])`,
    [roleIds],
  )
  return rows[0]?.n ?? 0
}

export async function insertStaff(tx: Transaction, facilityId: string, input: StaffWrite): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO staff (
       facility_id, role_id, badge_code, full_name, tax_id, social_security_id, phone, email,
       job_title, contract_type, hired_on, default_shift, daily_shift_minutes, vacation_left, vacation_previous, base_salary_cents
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $13, $14, $15, $16
     )
     RETURNING id`,
    [
      input.roleId,
      input.badgeCode,
      input.fullName,
      input.taxId,
      input.socialSecurityId,
      input.phone,
      input.email,
      input.jobTitle,
      input.contractType,
      input.hiredOn,
      input.defaultShift,
      input.dailyShiftMinutes,
      input.vacationLeft,
      input.vacationPrevious,
      input.baseSalaryCents,
    ],
  )
  return rows[0]!.id
}

export async function updateStaff(tx: Transaction, facilityId: string, staffId: string, input: StaffWrite): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET role_id = $3,
         badge_code = $4,
         full_name = $5,
         tax_id = $6,
         social_security_id = $7,
         phone = $8,
         email = $9,
         job_title = $10,
         contract_type = $11,
         hired_on = $12::date,
         default_shift = $13,
         daily_shift_minutes = $14,
         vacation_left = $15,
         vacation_previous = $16,
         base_salary_cents = $17,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [
      staffId,
      input.roleId,
      input.badgeCode,
      input.fullName,
      input.taxId,
      input.socialSecurityId,
      input.phone,
      input.email,
      input.jobTitle,
      input.contractType,
      input.hiredOn,
      input.defaultShift,
      input.dailyShiftMinutes,
      input.vacationLeft,
      input.vacationPrevious,
      input.baseSalaryCents,
    ],
  )
  return rows.length === 1
}

export async function updateVacationBalance(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  previous: number,
  current: number,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET vacation_previous = $3, vacation_left = $4, updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [staffId, previous, current],
  )
  return rows.length === 1
}

export async function deactivateStaffRow(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  terminatedOn: string,
  reason: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET active = FALSE, terminated_on = $3::date, termination_reason = $4, updated_at = now()
     WHERE facility_id = $1 AND id = $2 AND active = TRUE
     RETURNING id`,
    [staffId, terminatedOn, reason],
  )
  return rows.length === 1
}

export async function revokeActiveSessions(tx: Transaction, facilityId: string, staffId: string): Promise<number> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff_sessions
     SET revoked_at = now()
     WHERE facility_id = $1 AND staff_id = $2 AND revoked_at IS NULL
     RETURNING id`,
    [staffId],
  )
  return rows.length
}

export async function lockLogin(
  tx: Transaction,
  facilityId: string,
  staffId: string,
): Promise<{ username: string } | null> {
  const rows = await queryInTransaction<{ username: string }>(
    tx,
    { facilityId },
    `SELECT username FROM staff_logins WHERE facility_id = $1 AND staff_id = $2 FOR UPDATE`,
    [staffId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function insertLogin(tx: Transaction, facilityId: string, staffId: string, username: string): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO staff_logins (staff_id, facility_id, username, work_access, personal_access)
     VALUES ($2, $1, $3, TRUE, TRUE)`,
    [staffId, username],
  )
}

export async function updateLoginUsername(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  username: string,
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE staff_logins SET username = $3, updated_at = now() WHERE facility_id = $1 AND staff_id = $2`,
    [staffId, username],
  )
}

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

export async function listActivePinRows(facilityId: string): Promise<ActivePinRow[]> {
  return query<ActivePinRow>(
    { facilityId },
    `SELECT id, full_name, badge_code,
            (pda_pin_hash IS NOT NULL) AS pin_defined,
            pda_pin_locked_until AS locked_until
     FROM staff
     WHERE facility_id = $1 AND active = TRUE
     ORDER BY full_name, badge_code`,
  )
}

export async function readPinDefined(facilityId: string, staffId: string): Promise<boolean> {
  const rows = await query<{ defined: boolean }>(
    { facilityId },
    `SELECT (pda_pin_hash IS NOT NULL) AS defined
     FROM staff
     WHERE facility_id = $1 AND id = $2`,
    [staffId],
  )
  return rows.length === 1 && rows[0]!.defined === true
}

export async function lockPin(tx: Transaction, facilityId: string, staffId: string): Promise<PinSecretRow | null> {
  const rows = await queryInTransaction<PinSecretRow>(
    tx,
    { facilityId },
    `SELECT id, active, pda_pin_hash, pda_pin_salt, pda_pin_fails, pda_pin_locked_until
     FROM staff
     WHERE facility_id = $1 AND id = $2
     FOR UPDATE`,
    [staffId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function writePinFailure(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  fails: number,
  lockedUntil: Date | null,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET pda_pin_fails = $3,
         pda_pin_locked_until = $4,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [staffId, fails, lockedUntil],
  )
  return rows.length === 1
}

export async function clearPinFailure(tx: Transaction, facilityId: string, staffId: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET pda_pin_fails = 0, pda_pin_locked_until = NULL, updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [staffId],
  )
  return rows.length === 1
}

export async function writePinSecret(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  pinHash: string,
  pinSalt: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET pda_pin_hash = $3,
         pda_pin_salt = $4,
         pda_pin_fails = 0,
         pda_pin_locked_until = NULL,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2 AND active = TRUE
     RETURNING id`,
    [staffId, pinHash, pinSalt],
  )
  return rows.length === 1
}

export type { CellRow, ScaleMonthRow, SwapRow } from './repo-escala.ts'
export { dateIsClosed, deleteFerCell, ensureScaleMonth, insertRevision, insertSwap, listCellsBetween, listClosedPeriods, listSwapsBetween, listSwapsForViewer, lockCell, lockSwap, publishScaleMonth, readScaleMonth, updateSwapStatus, upsertCell } from './repo-escala.ts'

export type { AbsenceRow, AdjustmentRow, AttendanceRow, ClosingLineRow, ClosingRow, OvertimeRow } from './repo-presencas.ts'
export { approveAttendanceRow, countOpenAttendance, countPendingAbsences, countPendingAttendanceApprovals, countPendingOvertime, countWorkWithoutAttendance, decideOvertimeRow, insertAbsence, insertAdjustment, insertAttendance, insertClosing, insertOvertime, listAbsencesBetween, listAdjustments, listAttendanceBetween, listClosingLines, listOvertimeBetween, lockAbsence, lockAttendance, lockClosedCovering, lockClosing, lockOpenAttendance, lockOvertime, lockOvertimeByAttendance, markClosingClosed, readClosing, replaceClosingLines, updateAbsence, updateAttendanceClocks, updateOvertimeDetected } from './repo-presencas.ts'
