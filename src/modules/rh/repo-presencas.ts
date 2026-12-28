import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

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
  closed_by_name: string | null
  closed_at: Date | string | null
  reopened_count: number
  last_reopened_by_name: string | null
  last_reopened_at: Date | string | null
  last_reopen_reason: string | null
}

const closingSelect = `
  c.id, c.ref_year, c.ref_month,
  to_char(c.period_start, 'YYYY-MM-DD') AS period_start,
  to_char(c.period_end, 'YYYY-MM-DD') AS period_end,
  c.status, closer.full_name AS closed_by_name, c.closed_at,
  c.reopened_count, reopener.full_name AS last_reopened_by_name,
  c.last_reopened_at, c.last_reopen_reason
`
const closingFrom = `
  FROM timesheet_closings c
  LEFT JOIN staff closer ON closer.id = c.closed_by AND closer.facility_id = c.facility_id
  LEFT JOIN staff reopener ON reopener.id = c.last_reopened_by AND reopener.facility_id = c.facility_id
`

export async function readClosing(facilityId: string, refYear: number, refMonth: number): Promise<ClosingRow | null> {
  const rows = await query<ClosingRow>(
    { facilityId },
    `SELECT ${closingSelect}
     ${closingFrom}
     WHERE c.facility_id = $1 AND c.ref_year = $2 AND c.ref_month = $3`,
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
    `SELECT ${closingSelect}
     ${closingFrom}
     WHERE c.facility_id = $1 AND c.ref_year = $2 AND c.ref_month = $3
     FOR UPDATE OF c`,
    [refYear, refMonth],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockClosedCovering(tx: Transaction, facilityId: string, workDate: string): Promise<ClosingRow | null> {
  const rows = await queryInTransaction<ClosingRow>(
    tx,
    { facilityId },
    `SELECT ${closingSelect}
     ${closingFrom}
     WHERE c.facility_id = $1 AND c.status = 'fechado'
       AND c.period_start <= $2::date AND c.period_end >= $2::date
     LIMIT 1
     FOR UPDATE OF c`,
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
               status, NULL AS closed_by_name, NULL AS closed_at,
               reopened_count, NULL AS last_reopened_by_name,
               last_reopened_at, last_reopen_reason`,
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

export async function markClosingReopened(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  reopenedBy: string,
  reason: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE timesheet_closings
     SET status = 'em_revisao', closed_by = NULL, closed_at = NULL,
         reopened_count = reopened_count + 1,
         last_reopened_by = $3, last_reopened_at = now(), last_reopen_reason = $4
     WHERE facility_id = $1 AND id = $2 AND status = 'fechado'
     RETURNING id`,
    [closingId, reopenedBy, reason],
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
  absence_deduction_cents: string | null
  estimated_cost_cents: string | null
}

export async function listClosingLines(facilityId: string, closingId: string): Promise<ClosingLineRow[]> {
  return query<ClosingLineRow>(
    { facilityId },
    `SELECT l.staff_id, s.full_name AS staff_name, l.days_worked, l.normal_minutes, l.night_minutes,
            l.sunday_holiday_minutes, l.approved_overtime_min, l.vacation_days,
            l.justified_absence_days, l.unjustified_absence_days,
            l.absence_deduction_cents::text AS absence_deduction_cents,
            l.estimated_cost_cents::text AS estimated_cost_cents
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
    absenceDeductionCents: number | null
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
         justified_absence_days, unjustified_absence_days, absence_deduction_cents, estimated_cost_cents
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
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
        line.absenceDeductionCents,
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
