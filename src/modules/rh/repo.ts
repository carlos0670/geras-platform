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

export type ScaleMonthRow = {
  year: number
  month: number
  status: string
}

export async function readScaleMonth(
  facilityId: string,
  year: number,
  month: number,
): Promise<ScaleMonthRow | null> {
  const rows = await query<ScaleMonthRow>(
    { facilityId },
    `SELECT year, month, status FROM scale_months WHERE facility_id = $1 AND year = $2 AND month = $3`,
    [year, month],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function ensureScaleMonth(
  tx: Transaction,
  facilityId: string,
  year: number,
  month: number,
): Promise<ScaleMonthRow> {
  const rows = await queryInTransaction<ScaleMonthRow>(
    tx,
    { facilityId },
    `INSERT INTO scale_months (facility_id, year, month, status)
     VALUES ($1, $2, $3, 'rascunho')
     ON CONFLICT (facility_id, year, month) DO UPDATE SET status = scale_months.status
     RETURNING year, month, status`,
    [year, month],
  )
  return rows[0]!
}

export async function publishScaleMonth(
  tx: Transaction,
  facilityId: string,
  year: number,
  month: number,
  staffId: string,
): Promise<ScaleMonthRow | null> {
  const rows = await queryInTransaction<ScaleMonthRow>(
    tx,
    { facilityId },
    `UPDATE scale_months
     SET status = 'publicado', published_by = $4, published_at = now()
     WHERE facility_id = $1 AND year = $2 AND month = $3
     RETURNING year, month, status`,
    [year, month, staffId],
  )
  return rows[0] ?? null
}

export type CellRow = {
  staff_id: string
  staff_name: string
  work_date: string
  cell_code: string
  is_rectified: boolean
}

export async function listCellsBetween(facilityId: string, start: string, end: string): Promise<CellRow[]> {
  return query<CellRow>(
    { facilityId },
    `SELECT c.staff_id, s.full_name AS staff_name, to_char(c.work_date, 'YYYY-MM-DD') AS work_date,
            c.cell_code, c.is_rectified
     FROM scale_cells c
     JOIN staff s ON s.id = c.staff_id AND s.facility_id = c.facility_id
     WHERE c.facility_id = $1 AND c.work_date BETWEEN $2::date AND $3::date
     ORDER BY c.work_date, s.full_name`,
    [start, end],
  )
}

export async function lockCell(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  workDate: string,
): Promise<{ cell_code: string } | null> {
  const rows = await queryInTransaction<{ cell_code: string }>(
    tx,
    { facilityId },
    `SELECT cell_code
     FROM scale_cells
     WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date
     FOR UPDATE`,
    [staffId, workDate],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function upsertCell(
  tx: Transaction,
  facilityId: string,
  input: { staffId: string; workDate: string; cellCode: string; rectified: boolean; updatedBy: string },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO scale_cells (facility_id, staff_id, work_date, cell_code, is_rectified, updated_by)
     VALUES ($1, $2, $3::date, $4, $5, $6)
     ON CONFLICT (facility_id, staff_id, work_date)
     DO UPDATE SET cell_code = EXCLUDED.cell_code,
                   is_rectified = EXCLUDED.is_rectified,
                   updated_by = EXCLUDED.updated_by,
                   updated_at = now()`,
    [input.staffId, input.workDate, input.cellCode, input.rectified, input.updatedBy],
  )
}

export async function deleteFerCell(tx: Transaction, facilityId: string, staffId: string, workDate: string): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM scale_cells
     WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date AND cell_code = 'FER'`,
    [staffId, workDate],
  )
}

export async function insertRevision(
  tx: Transaction,
  facilityId: string,
  input: { staffId: string; workDate: string; previousCode: string | null; newCode: string; reason: string; changedBy: string },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO scale_revisions (facility_id, staff_id, work_date, previous_code, new_code, reason, changed_by)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7)`,
    [input.staffId, input.workDate, input.previousCode, input.newCode, input.reason, input.changedBy],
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

export async function listClosedPeriods(
  facilityId: string,
  start: string,
  end: string,
): Promise<Array<{ period_start: string; period_end: string }>> {
  return query(
    { facilityId },
    `SELECT to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end
     FROM timesheet_closings
     WHERE facility_id = $1
       AND status = 'fechado'
       AND period_end >= $2::date
       AND period_start <= $3::date`,
    [start, end],
  )
}

export async function dateIsClosed(tx: Transaction, facilityId: string, workDate: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT id
     FROM timesheet_closings
     WHERE facility_id = $1 AND status = 'fechado'
       AND period_start <= $2::date AND period_end >= $2::date
     LIMIT 1`,
    [workDate],
  )
  return rows.length === 1
}

export type SwapRow = {
  id: string
  proposer_id: string
  proposer_name: string
  colleague_id: string
  colleague_name: string
  work_date: string
  status: string
}

export async function listSwapsBetween(
  facilityId: string,
  start: string,
  end: string,
  viewer: { staffId: string; viewAll: boolean },
): Promise<SwapRow[]> {
  return query<SwapRow>(
    { facilityId },
    `SELECT w.id, w.proposer_id, p.full_name AS proposer_name, w.colleague_id, c.full_name AS colleague_name,
            to_char(w.work_date, 'YYYY-MM-DD') AS work_date, w.status
     FROM shift_swaps w
     JOIN staff p ON p.id = w.proposer_id AND p.facility_id = w.facility_id
     JOIN staff c ON c.id = w.colleague_id AND c.facility_id = w.facility_id
     WHERE w.facility_id = $1
       AND w.work_date BETWEEN $2::date AND $3::date
       AND ($4::boolean = TRUE OR w.proposer_id = $5::uuid OR w.colleague_id = $5::uuid)
     ORDER BY w.work_date, w.created_at`,
    [start, end, viewer.viewAll, viewer.staffId],
  )
}

export async function listSwapsForViewer(
  facilityId: string,
  viewer: { staffId: string; viewAll: boolean },
): Promise<SwapRow[]> {
  return query<SwapRow>(
    { facilityId },
    `SELECT w.id, w.proposer_id, p.full_name AS proposer_name, w.colleague_id, c.full_name AS colleague_name,
            to_char(w.work_date, 'YYYY-MM-DD') AS work_date, w.status
     FROM shift_swaps w
     JOIN staff p ON p.id = w.proposer_id AND p.facility_id = w.facility_id
     JOIN staff c ON c.id = w.colleague_id AND c.facility_id = w.facility_id
     WHERE w.facility_id = $1
       AND ($2::boolean = TRUE OR w.proposer_id = $3::uuid OR w.colleague_id = $3::uuid)
     ORDER BY w.work_date DESC, w.created_at DESC`,
    [viewer.viewAll, viewer.staffId],
  )
}

export async function lockSwap(tx: Transaction, facilityId: string, swapId: string): Promise<SwapRow | null> {
  const rows = await queryInTransaction<SwapRow>(
    tx,
    { facilityId },
    `SELECT w.id, w.proposer_id, p.full_name AS proposer_name, w.colleague_id, c.full_name AS colleague_name,
            to_char(w.work_date, 'YYYY-MM-DD') AS work_date, w.status
     FROM shift_swaps w
     JOIN staff p ON p.id = w.proposer_id AND p.facility_id = w.facility_id
     JOIN staff c ON c.id = w.colleague_id AND c.facility_id = w.facility_id
     WHERE w.facility_id = $1 AND w.id = $2
     FOR UPDATE OF w`,
    [swapId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function insertSwap(
  tx: Transaction,
  facilityId: string,
  input: { proposerId: string; colleagueId: string; workDate: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO shift_swaps (facility_id, proposer_id, colleague_id, work_date)
     VALUES ($1, $2, $3, $4::date)
     RETURNING id`,
    [input.proposerId, input.colleagueId, input.workDate],
  )
  return rows[0]!.id
}

export async function updateSwapStatus(
  tx: Transaction,
  facilityId: string,
  swapId: string,
  status: string,
  confirmedBy: string | null,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE shift_swaps
     SET status = $3, confirmed_by = $4, updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [swapId, status, confirmedBy],
  )
  return rows.length === 1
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

export type AbsenceRow = {
  id: string
  staff_id: string
  staff_name: string
  starts_on: string
  ends_on: string
  kind: string
  status: string
  notes: string | null
  attachment_id: string | null
}

export async function listAbsencesBetween(facilityId: string, start: string, end: string): Promise<AbsenceRow[]> {
  return query<AbsenceRow>(
    { facilityId },
    `SELECT a.id, a.staff_id, s.full_name AS staff_name,
            to_char(a.starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(a.ends_on, 'YYYY-MM-DD') AS ends_on,
            a.kind, a.status, a.notes, a.attachment_id
     FROM staff_absences a
     JOIN staff s ON s.id = a.staff_id AND s.facility_id = a.facility_id
     WHERE a.facility_id = $1 AND a.starts_on <= $3::date AND a.ends_on >= $2::date
     ORDER BY a.starts_on, s.full_name`,
    [start, end],
  )
}

export async function insertAbsence(
  tx: Transaction,
  facilityId: string,
  input: {
    staffId: string
    startsOn: string
    endsOn: string
    kind: string
    notes: string | null
    recordedBy: string
    status: string
    attachmentId: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO staff_absences (
       facility_id, staff_id, starts_on, ends_on, kind, notes, recorded_by, status, attachment_id
     ) VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, $8, $9::uuid)
     RETURNING id`,
    [input.staffId, input.startsOn, input.endsOn, input.kind, input.notes, input.recordedBy, input.status, input.attachmentId],
  )
  return rows[0]!.id
}

export async function lockAbsence(tx: Transaction, facilityId: string, absenceId: string): Promise<AbsenceRow | null> {
  const rows = await queryInTransaction<AbsenceRow>(
    tx,
    { facilityId },
    `SELECT a.id, a.staff_id, s.full_name AS staff_name,
            to_char(a.starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(a.ends_on, 'YYYY-MM-DD') AS ends_on,
            a.kind, a.status, a.notes, a.attachment_id
     FROM staff_absences a
     JOIN staff s ON s.id = a.staff_id AND s.facility_id = a.facility_id
     WHERE a.facility_id = $1 AND a.id = $2::uuid
     FOR UPDATE OF a`,
    [absenceId],
  )
  return rows[0] ?? null
}

export async function updateAbsence(
  tx: Transaction,
  facilityId: string,
  absenceId: string,
  input: {
    startsOn: string
    endsOn: string
    kind: string
    notes: string | null
    status: string
    decidedBy: string
    decisionNote: string | null
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff_absences
     SET starts_on = $3::date, ends_on = $4::date, kind = $5, notes = $6, status = $7,
         decided_by = $8::uuid, decided_at = now(), decision_note = $9
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [absenceId, input.startsOn, input.endsOn, input.kind, input.notes, input.status, input.decidedBy, input.decisionNote],
  )
  return rows.length === 1
}

export async function countPendingAbsences(tx: Transaction, facilityId: string, start: string, end: string): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM staff_absences
     WHERE facility_id = $1 AND status = 'pendente' AND starts_on <= $3::date AND ends_on >= $2::date`,
    [start, end],
  )
  return rows[0]?.n ?? 0
}

export type AttendanceRow = {
  id: string
  staff_id: string
  staff_name: string
  work_date: string
  clock_in: Date
  clock_out: Date | null
  break_minutes: number
  source: string
  original_clock_in: Date | null
  original_clock_out: Date | null
  edit_reason: string | null
  edited_by: string | null
  approval_status: string
  reviewed_by: string | null
  reviewed_at: Date | null
}

export async function listAttendanceBetween(facilityId: string, start: string, end: string): Promise<AttendanceRow[]> {
  return query<AttendanceRow>(
    { facilityId },
    `SELECT a.id, a.staff_id, s.full_name AS staff_name, to_char(a.work_date, 'YYYY-MM-DD') AS work_date,
            a.clock_in, a.clock_out, a.break_minutes, a.source, a.original_clock_in, a.original_clock_out,
            a.edit_reason, a.edited_by, a.approval_status, a.reviewed_by, a.reviewed_at
     FROM attendance_records a
     JOIN staff s ON s.id = a.staff_id AND s.facility_id = a.facility_id
     WHERE a.facility_id = $1 AND a.work_date BETWEEN $2::date AND $3::date
     ORDER BY a.work_date, s.full_name, a.clock_in`,
    [start, end],
  )
}

export async function lockAttendance(tx: Transaction, facilityId: string, attendanceId: string): Promise<AttendanceRow | null> {
  const rows = await queryInTransaction<AttendanceRow>(
    tx,
    { facilityId },
    `SELECT a.id, a.staff_id, s.full_name AS staff_name, to_char(a.work_date, 'YYYY-MM-DD') AS work_date,
            a.clock_in, a.clock_out, a.break_minutes, a.source, a.original_clock_in, a.original_clock_out,
            a.edit_reason, a.edited_by, a.approval_status, a.reviewed_by, a.reviewed_at
     FROM attendance_records a
     JOIN staff s ON s.id = a.staff_id AND s.facility_id = a.facility_id
     WHERE a.facility_id = $1 AND a.id = $2
     FOR UPDATE OF a`,
    [attendanceId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockOpenAttendance(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  workDate: string,
  source: string,
): Promise<AttendanceRow | null> {
  const rows = await queryInTransaction<AttendanceRow>(
    tx,
    { facilityId },
    `SELECT a.id, a.staff_id, s.full_name AS staff_name, to_char(a.work_date, 'YYYY-MM-DD') AS work_date,
            a.clock_in, a.clock_out, a.break_minutes, a.source, a.original_clock_in, a.original_clock_out,
            a.edit_reason, a.edited_by, a.approval_status, a.reviewed_by, a.reviewed_at
     FROM attendance_records a
     JOIN staff s ON s.id = a.staff_id AND s.facility_id = a.facility_id
     WHERE a.facility_id = $1 AND a.staff_id = $2 AND a.work_date = $3::date
       AND a.source = $4 AND a.clock_out IS NULL
     ORDER BY a.clock_in DESC
     LIMIT 1
     FOR UPDATE OF a`,
    [staffId, workDate, source],
  )
  return rows[0] ?? null
}

export async function insertAttendance(
  tx: Transaction,
  facilityId: string,
  input: {
    staffId: string
    workDate: string
    clockIn: Date
    clockOut: Date | null
    breakMinutes: number
    source: string
    editReason: string | null
    editedBy: string | null
    originalClockIn?: Date | null
    originalClockOut?: Date | null
    approvalStatus?: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO attendance_records (
       facility_id, staff_id, work_date, clock_in, clock_out, break_minutes, source,
       edit_reason, edited_by, original_clock_in, original_clock_out, approval_status
     ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      input.staffId,
      input.workDate,
      input.clockIn,
      input.clockOut,
      input.breakMinutes,
      input.source,
      input.editReason,
      input.editedBy,
      input.originalClockIn ?? null,
      input.originalClockOut ?? null,
      input.approvalStatus ?? 'aprovado',
    ],
  )
  return rows[0]!.id
}

export async function updateAttendanceClocks(
  tx: Transaction,
  facilityId: string,
  attendanceId: string,
  input: {
    clockIn: Date
    clockOut: Date | null
    breakMinutes: number
    originalClockIn: Date | null
    originalClockOut: Date | null
    editReason: string
    editedBy: string
    source: string
    approvalStatus?: string
    reviewedBy?: string | null
    setReviewedAt?: boolean
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE attendance_records
     SET clock_in = $3,
         clock_out = $4,
         break_minutes = $5,
         original_clock_in = $6,
         original_clock_out = $7,
         edit_reason = $8,
         edited_by = $9,
         source = $10,
         approval_status = COALESCE($11, approval_status),
         reviewed_by = CASE WHEN $12::boolean THEN $13::uuid ELSE reviewed_by END,
         reviewed_at = CASE WHEN $12::boolean THEN now() ELSE reviewed_at END
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [
      attendanceId,
      input.clockIn,
      input.clockOut,
      input.breakMinutes,
      input.originalClockIn,
      input.originalClockOut,
      input.editReason,
      input.editedBy,
      input.source,
      input.approvalStatus ?? null,
      Boolean(input.setReviewedAt),
      input.reviewedBy ?? null,
    ],
  )
  return rows.length === 1
}

export async function approveAttendanceRow(
  tx: Transaction,
  facilityId: string,
  attendanceId: string,
  input: { reviewedBy: string },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE attendance_records
     SET approval_status = 'aprovado', reviewed_by = $3::uuid, reviewed_at = now()
     WHERE facility_id = $1 AND id = $2 AND approval_status = 'pendente_rh'
     RETURNING id`,
    [attendanceId, input.reviewedBy],
  )
  return rows.length === 1
}

export async function countPendingAttendanceApprovals(
  tx: Transaction,
  facilityId: string,
  start: string,
  end: string,
): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM attendance_records
     WHERE facility_id = $1 AND work_date BETWEEN $2::date AND $3::date AND approval_status = 'pendente_rh'`,
    [start, end],
  )
  return rows[0]?.n ?? 0
}

export type OvertimeRow = {
  id: string
  staff_id: string
  staff_name: string
  attendance_id: string | null
  work_date: string
  detected_minutes: number
  approved_minutes: number | null
  status: string
  destination: string
}

export async function listOvertimeBetween(facilityId: string, start: string, end: string): Promise<OvertimeRow[]> {
  return query<OvertimeRow>(
    { facilityId },
    `SELECT o.id, o.staff_id, s.full_name AS staff_name, o.attendance_id,
            to_char(o.work_date, 'YYYY-MM-DD') AS work_date,
            o.detected_minutes, o.approved_minutes, o.status, o.destination
     FROM overtime_requests o
     JOIN staff s ON s.id = o.staff_id AND s.facility_id = o.facility_id
     WHERE o.facility_id = $1 AND o.work_date BETWEEN $2::date AND $3::date
     ORDER BY o.work_date, s.full_name`,
    [start, end],
  )
}

export async function lockOvertime(tx: Transaction, facilityId: string, overtimeId: string): Promise<OvertimeRow | null> {
  const rows = await queryInTransaction<OvertimeRow>(
    tx,
    { facilityId },
    `SELECT o.id, o.staff_id, s.full_name AS staff_name, o.attendance_id,
            to_char(o.work_date, 'YYYY-MM-DD') AS work_date,
            o.detected_minutes, o.approved_minutes, o.status, o.destination
     FROM overtime_requests o
     JOIN staff s ON s.id = o.staff_id AND s.facility_id = o.facility_id
     WHERE o.facility_id = $1 AND o.id = $2
     FOR UPDATE OF o`,
    [overtimeId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockOvertimeByAttendance(
  tx: Transaction,
  facilityId: string,
  attendanceId: string,
): Promise<OvertimeRow | null> {
  const rows = await queryInTransaction<OvertimeRow>(
    tx,
    { facilityId },
    `SELECT o.id, o.staff_id, s.full_name AS staff_name, o.attendance_id,
            to_char(o.work_date, 'YYYY-MM-DD') AS work_date,
            o.detected_minutes, o.approved_minutes, o.status, o.destination
     FROM overtime_requests o
     JOIN staff s ON s.id = o.staff_id AND s.facility_id = o.facility_id
     WHERE o.facility_id = $1 AND o.attendance_id = $2
     ORDER BY o.created_at DESC
     LIMIT 1
     FOR UPDATE OF o`,
    [attendanceId],
  )
  return rows[0] ?? null
}

export async function insertOvertime(
  tx: Transaction,
  facilityId: string,
  input: { staffId: string; attendanceId: string; workDate: string; detectedMinutes: number; destination: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO overtime_requests (
       facility_id, staff_id, attendance_id, work_date, detected_minutes, destination
     ) VALUES ($1, $2, $3, $4::date, $5, $6)
     RETURNING id`,
    [input.staffId, input.attendanceId, input.workDate, input.detectedMinutes, input.destination],
  )
  return rows[0]!.id
}

export async function updateOvertimeDetected(
  tx: Transaction,
  facilityId: string,
  overtimeId: string,
  detectedMinutes: number,
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE overtime_requests SET detected_minutes = $3 WHERE facility_id = $1 AND id = $2 AND status = 'pendente_aprovacao'`,
    [overtimeId, detectedMinutes],
  )
}

export async function decideOvertimeRow(
  tx: Transaction,
  facilityId: string,
  overtimeId: string,
  input: { status: string; approvedMinutes: number | null; decidedBy: string; reason: string | null },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE overtime_requests
     SET status = $3, approved_minutes = $4, decided_by = $5, decided_at = now(), decision_reason = $6
     WHERE facility_id = $1 AND id = $2 AND status = 'pendente_aprovacao'
     RETURNING id`,
    [overtimeId, input.status, input.approvedMinutes, input.decidedBy, input.reason],
  )
  return rows.length === 1
}

export async function countOpenAttendance(tx: Transaction, facilityId: string, start: string, end: string): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM attendance_records
     WHERE facility_id = $1 AND work_date BETWEEN $2::date AND $3::date AND clock_out IS NULL`,
    [start, end],
  )
  return rows[0]?.n ?? 0
}

export async function countWorkWithoutAttendance(
  tx: Transaction,
  facilityId: string,
  start: string,
  end: string,
): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM scale_cells c
     WHERE c.facility_id = $1
       AND c.work_date BETWEEN $2::date AND $3::date
       AND c.cell_code IN ('M', 'T', 'N', 'D', 'G')
       AND NOT EXISTS (
         SELECT 1
         FROM attendance_records a
         WHERE a.facility_id = c.facility_id
           AND a.staff_id = c.staff_id
           AND a.work_date = c.work_date
           AND a.clock_out IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1
         FROM staff_absences ab
         WHERE ab.facility_id = c.facility_id
           AND ab.staff_id = c.staff_id
           AND ab.status = 'aprovada'
           AND c.work_date BETWEEN ab.starts_on AND ab.ends_on
       )`,
    [start, end],
  )
  return rows[0]?.n ?? 0
}

export async function countPendingOvertime(tx: Transaction, facilityId: string, start: string, end: string): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM overtime_requests
     WHERE facility_id = $1 AND status = 'pendente_aprovacao' AND work_date BETWEEN $2::date AND $3::date`,
    [start, end],
  )
  return rows[0]?.n ?? 0
}

export type ClosingRow = {
  id: string
  ref_year: number
  ref_month: number
  period_start: string
  period_end: string
  status: string
}

export async function readClosing(facilityId: string, refYear: number, refMonth: number): Promise<ClosingRow | null> {
  const rows = await query<ClosingRow>(
    { facilityId },
    `SELECT id, ref_year, ref_month,
            to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end,
            status
     FROM timesheet_closings
     WHERE facility_id = $1 AND ref_year = $2 AND ref_month = $3`,
    [refYear, refMonth],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockClosing(
  tx: Transaction,
  facilityId: string,
  refYear: number,
  refMonth: number,
): Promise<ClosingRow | null> {
  const rows = await queryInTransaction<ClosingRow>(
    tx,
    { facilityId },
    `SELECT id, ref_year, ref_month,
            to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end,
            status
     FROM timesheet_closings
     WHERE facility_id = $1 AND ref_year = $2 AND ref_month = $3
     FOR UPDATE`,
    [refYear, refMonth],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockClosedCovering(tx: Transaction, facilityId: string, workDate: string): Promise<ClosingRow | null> {
  const rows = await queryInTransaction<ClosingRow>(
    tx,
    { facilityId },
    `SELECT id, ref_year, ref_month,
            to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end,
            status
     FROM timesheet_closings
     WHERE facility_id = $1 AND status = 'fechado'
       AND period_start <= $2::date AND period_end >= $2::date
     LIMIT 1
     FOR UPDATE`,
    [workDate],
  )
  return rows[0] ?? null
}

export async function insertClosing(
  tx: Transaction,
  facilityId: string,
  input: { refYear: number; refMonth: number; periodStart: string; periodEnd: string; status: string },
): Promise<ClosingRow> {
  const rows = await queryInTransaction<ClosingRow>(
    tx,
    { facilityId },
    `INSERT INTO timesheet_closings (facility_id, ref_year, ref_month, period_start, period_end, status)
     VALUES ($1, $2, $3, $4::date, $5::date, $6)
     RETURNING id, ref_year, ref_month,
               to_char(period_start, 'YYYY-MM-DD') AS period_start,
               to_char(period_end, 'YYYY-MM-DD') AS period_end,
               status`,
    [input.refYear, input.refMonth, input.periodStart, input.periodEnd, input.status],
  )
  return rows[0]!
}

export async function markClosingClosed(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  closedBy: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE timesheet_closings
     SET status = 'fechado', closed_by = $3, closed_at = now()
     WHERE facility_id = $1 AND id = $2 AND status <> 'fechado'
     RETURNING id`,
    [closingId, closedBy],
  )
  return rows.length === 1
}

export type ClosingLineRow = {
  staff_id: string
  staff_name: string
  days_worked: number
  normal_minutes: number
  night_minutes: number
  sunday_holiday_minutes: number
  approved_overtime_min: number
  vacation_days: number
  justified_absence_days: number
  unjustified_absence_days: number
  estimated_cost_cents: string | null
}

export async function listClosingLines(facilityId: string, closingId: string): Promise<ClosingLineRow[]> {
  return query<ClosingLineRow>(
    { facilityId },
    `SELECT l.staff_id, s.full_name AS staff_name, l.days_worked, l.normal_minutes, l.night_minutes,
            l.sunday_holiday_minutes, l.approved_overtime_min, l.vacation_days,
            l.justified_absence_days, l.unjustified_absence_days, l.estimated_cost_cents::text AS estimated_cost_cents
     FROM timesheet_closing_lines l
     JOIN staff s ON s.id = l.staff_id AND s.facility_id = l.facility_id
     WHERE l.facility_id = $1 AND l.closing_id = $2
     ORDER BY s.full_name`,
    [closingId],
  )
}

export async function replaceClosingLines(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  lines: Array<{
    staffId: string
    daysWorked: number
    normalMinutes: number
    nightMinutes: number
    sundayHolidayMinutes: number
    approvedOvertimeMin: number
    vacationDays: number
    justifiedAbsenceDays: number
    unjustifiedAbsenceDays: number
    estimatedCostCents: number | null
  }>,
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM timesheet_closing_lines WHERE facility_id = $1 AND closing_id = $2`,
    [closingId],
  )
  for (const line of lines) {
    await queryInTransaction(
      tx,
      { facilityId },
      `INSERT INTO timesheet_closing_lines (
         facility_id, closing_id, staff_id, days_worked, normal_minutes, night_minutes,
         sunday_holiday_minutes, approved_overtime_min, vacation_days,
         justified_absence_days, unjustified_absence_days, estimated_cost_cents
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        closingId,
        line.staffId,
        line.daysWorked,
        line.normalMinutes,
        line.nightMinutes,
        line.sundayHolidayMinutes,
        line.approvedOvertimeMin,
        line.vacationDays,
        line.justifiedAbsenceDays,
        line.unjustifiedAbsenceDays,
        line.estimatedCostCents,
      ],
    )
  }
}

export type AdjustmentRow = {
  staff_id: string
  delta_minutes: number
  kind: string
}

export async function listAdjustments(facilityId: string, closingId: string): Promise<AdjustmentRow[]> {
  return query<AdjustmentRow>(
    { facilityId },
    `SELECT staff_id, delta_minutes, kind
     FROM timesheet_adjustments
     WHERE facility_id = $1 AND target_closing_id = $2`,
    [closingId],
  )
}

export async function insertAdjustment(
  tx: Transaction,
  facilityId: string,
  input: {
    targetClosingId: string
    staffId: string
    originalDate: string
    deltaMinutes: number
    kind: string
    reason: string
    createdBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO timesheet_adjustments (
       facility_id, target_closing_id, staff_id, original_date, delta_minutes, kind, reason, created_by
     ) VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8)
     RETURNING id`,
    [
      input.targetClosingId,
      input.staffId,
      input.originalDate,
      input.deltaMinutes,
      input.kind,
      input.reason,
      input.createdBy,
    ],
  )
  return rows[0]!.id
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
