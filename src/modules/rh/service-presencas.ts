import { writeAudit } from '../../core/audit/write-audit.ts'
import { verifySecondAuthorizer } from '../../core/auth/dual-authorization.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readOwnedDocumentUrl, readRhReference, type RhReference } from '../gestao/service.ts'
import { loadHome } from './service-escala.ts'
import {
  approveAttendanceRow,
  countActiveWithRoles,
  countOpenAttendance,
  countPendingAttendanceApprovals,
  countPendingOvertime,
  countPendingAbsences,
  countWorkWithoutAttendance,
  dateIsClosed,
  decideOvertimeRow,
  insertAbsence,
  insertAdjustment,
  insertAttendance,
  insertClosing,
  insertOvertime,
  listAbsencesBetween,
  listAdjustments,
  listAttendanceBetween,
  listCellsBetween,
  listClosingLines,
  listOvertimeBetween,
  listStaffRows,
  listVacationRows,
  lockAbsence,
  lockAttendance,
  lockCell,
  lockClosedCovering,
  lockClosing,
  lockOpenAttendance,
  lockOvertime,
  lockOvertimeByAttendance,
  lockStaff,
  markClosingClosed,
  markClosingReopened,
  readClosing,
  replaceClosingLines,
  updateAbsence,
  updateAttendanceClocks,
  updateOvertimeDetected,
  upsertCell,
  type AbsenceRow,
  type AttendanceRow,
  type CellRow,
  type ClosingLineRow,
  type ClosingRow,
  type OvertimeRow,
  type StaffRow,
  type VacationRow,
} from './repo.ts'
import {
  absenceDeductionCents,
  addIsoDays,
  blankToNull,
  centsFromDb,
  classifyWorkedMinutes,
  computePayrollWindow,
  detectOvertime,
  eachDate,
  estimateCostCents,
  lisbonWallToUtc,
  overlapDays,
  payrollRefForDate,
  plannedMinutes,
  todayLisbon,
  weekdayIndex,
} from './rules.ts'
import {
  absenceKindSchema,
  adjustmentSchema,
  approveAttendanceSchema,
  attendanceApprovalStatusSchema,
  attendanceSourceSchema,
  cellCodeSchema,
  closeTimesheetSchema,
  confirmMissedBulkSchema,
  reopenTimesheetSchema,
  decideOvertimeSchema,
  manualAttendanceSchema,
  overtimeStatusSchema,
  confirmMissedSchema,
  recordAbsenceSchema,
  reviewAbsenceSchema,
  rectifyAttendanceSchema,
  staffAttendanceSheetLookupSchema,
  attendanceLookupSchema,
  tenantAttendanceSchema,
  type AbsenceView,
  type AttendanceBoard,
  type AttendanceView,
  type ClosingStatus,
  type ClosingLineView,
  type ClosingView,
  type DivergenceView,
  type OvertimeView,
  type StaffAttendanceSheet,
  type StaffAttendanceSheetDay,
  type TenantAttendanceResult,
} from './schemas.ts'
import { WORK_CODES, allowed, authorize, authorizeAny, enumValue, holidayDates, parseInput, rethrow, roleName } from './service-comum.ts'

function instant(value: Date | string | null): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function toAttendance(row: AttendanceRow): AttendanceView {
  const source = enumValue(attendanceSourceSchema, row.source)
  if (!source) throw new HttpError(400, 'dados inválidos')
  const clockIn = instant(row.clock_in)
  if (!clockIn) throw new HttpError(400, 'dados inválidos')
  const approvalStatus = enumValue(attendanceApprovalStatusSchema, row.approval_status) ?? 'aprovado'
  return {
    id: row.id,
    staffId: row.staff_id,
    staffName: row.staff_name,
    workDate: row.work_date,
    clockIn,
    clockOut: instant(row.clock_out),
    breakMinutes: Number(row.break_minutes),
    source,
    editReason: row.edit_reason,
    rectified: row.original_clock_in !== null || row.original_clock_out !== null,
    originalClockIn: instant(row.original_clock_in),
    originalClockOut: instant(row.original_clock_out),
    approvalStatus,
    reviewedAt: instant(row.reviewed_at),
  }
}

function toOvertime(row: OvertimeRow): OvertimeView {
  const status = enumValue(overtimeStatusSchema, row.status)
  if (!status) throw new HttpError(400, 'dados inválidos')
  const destination = row.destination === 'hour_bank' ? 'hour_bank' : 'payment'
  return {
    id: row.id,
    staffId: row.staff_id,
    staffName: row.staff_name,
    workDate: row.work_date,
    detectedMinutes: Number(row.detected_minutes),
    approvedMinutes: row.approved_minutes === null ? null : Number(row.approved_minutes),
    status,
    destination,
  }
}

function toAbsence(row: AbsenceRow, attachmentUrl: string | null = null): AbsenceView {
  const kind = enumValue(absenceKindSchema, row.kind)
  const status = row.status === 'pendente' || row.status === 'aprovada' || row.status === 'recusada' ? row.status : 'aprovada'
  if (!kind) throw new HttpError(400, 'dados inválidos')
  return {
    id: row.id,
    staffId: row.staff_id,
    staffName: row.staff_name,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    kind,
    status,
    notes: row.notes,
    attachmentUrl,
  }
}

function absenceCovers(absences: AbsenceRow[], staffId: string, workDate: string): AbsenceRow | undefined {
  return absences.find(
    (row) => row.status === 'aprovada' && row.staff_id === staffId && row.starts_on <= workDate && row.ends_on >= workDate,
  )
}

function confirmedLabel(kind: string): string {
  if (kind === 'baixa_medica') return 'Baixa médica'
  if (kind === 'falta_justificada') return 'Falta justificada'
  if (kind === 'licenca') return 'Licença'
  return 'Falta confirmada'
}

function businessInPeriod(start: string, end: string, periodStart: string, periodEnd: string, holidays: readonly string[]): string[] {
  return overlapDays(start, end, periodStart, periodEnd).filter((day) => {
    const dow = weekdayIndex(day)
    return dow !== 0 && dow !== 6 && !holidays.includes(day)
  })
}

function offScheduleLabel(cellCode: string | null): string {
  if (cellCode === null) return 'Entrada fora da escala (Sem escala)'
  if (cellCode === 'DSR' || cellCode === 'DSC') return 'Entrada fora da escala (Folga)'
  if (cellCode === 'FER') return 'Entrada fora da escala (Férias)'
  if (cellCode === 'AUS') return 'Entrada fora da escala (Ausência)'
  return 'Entrada fora da escala'
}

function divergencesOf(
  attendance: AttendanceRow[],
  overtime: OvertimeRow[],
  cells: CellRow[],
  absences: AbsenceRow[],
  today: string,
): DivergenceView[] {
  const found: DivergenceView[] = []
  const cellByStaffDate = new Map(cells.map((cell) => [`${cell.staff_id}:${cell.work_date}`, cell.cell_code]))
  const offScheduleSeen = new Set<string>()
  for (const row of attendance) {
    const key = `${row.staff_id}:${row.work_date}`
    const code = cellByStaffDate.get(key) ?? null
    if (!code || !WORK_CODES.has(code)) {
      if (!offScheduleSeen.has(key)) {
        offScheduleSeen.add(key)
        found.push({
          staffId: row.staff_id,
          staffName: row.staff_name,
          workDate: row.work_date,
          detail: offScheduleLabel(code),
        })
      }
    }
  }
  for (const row of attendance) {
    if (!row.clock_out) found.push({ staffId: row.staff_id, staffName: row.staff_name, workDate: row.work_date, detail: 'Presença em aberto' })
    if (row.approval_status === 'pendente_rh') {
      found.push({ staffId: row.staff_id, staffName: row.staff_name, workDate: row.work_date, detail: 'Hora manual por aprovar pelo RH' })
    }
  }
  for (const row of overtime) {
    if (row.status === 'pendente_aprovacao') {
      found.push({ staffId: row.staff_id, staffName: row.staff_name, workDate: row.work_date, detail: 'Hora extra por aprovar' })
    }
  }
  for (const cell of cells) {
    if (!WORK_CODES.has(cell.cell_code)) continue
    if (cell.work_date >= today) continue
    const covered = attendance.some((row) => row.staff_id === cell.staff_id && row.work_date === cell.work_date && row.clock_out)
    if (covered) continue
    const approved = absenceCovers(absences, cell.staff_id, cell.work_date)
    found.push({
      staffId: cell.staff_id,
      staffName: cell.staff_name,
      workDate: cell.work_date,
      detail: approved ? confirmedLabel(approved.kind) : 'Sem pica (divergência)',
    })
  }
  return found
}

function toClosing(row: ClosingRow, lines: ClosingLineRow[], salaryVisible: boolean): ClosingView {
  const status = enumValue<ClosingStatus>({ safeParse: (value) => (value === 'aberto' || value === 'em_revisao' || value === 'fechado' ? { success: true, data: value } : { success: false }) }, row.status)
  return {
    refYear: Number(row.ref_year),
    refMonth: Number(row.ref_month),
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: status ?? 'aberto',
    closedByName: row.closed_by_name,
    closedAt: instant(row.closed_at),
    reopenedCount: Number(row.reopened_count ?? 0),
    lastReopenedByName: row.last_reopened_by_name,
    lastReopenedAt: instant(row.last_reopened_at),
    lastReopenReason: row.last_reopen_reason,
    lines: lines.map((line) => ({
      staffId: line.staff_id,
      staffName: line.staff_name,
      daysWorked: Number(line.days_worked),
      normalMinutes: Number(line.normal_minutes),
      nightMinutes: Number(line.night_minutes),
      sundayHolidayMinutes: Number(line.sunday_holiday_minutes),
      approvedOvertimeMin: Number(line.approved_overtime_min),
      vacationDays: Number(line.vacation_days),
      justifiedAbsenceDays: Number(line.justified_absence_days),
      unjustifiedAbsenceDays: Number(line.unjustified_absence_days),
      absenceDeductionCents: salaryVisible ? centsFromDb(line.absence_deduction_cents) : null,
      estimatedCostCents: salaryVisible ? centsFromDb(line.estimated_cost_cents) : null,
    })),
  }
}

type ClosingBuildLine = ClosingLineView & { absenceDeductionCents: number | null; estimatedCostCents: number | null }

function buildClosingPreview(input: {
  staff: StaffRow[]
  records: AttendanceRow[]
  overtime: OvertimeRow[]
  absences: AbsenceRow[]
  vacations: VacationRow[]
  cells: CellRow[]
  adjustments: Array<{ staff_id: string; delta_minutes: number; kind: string }>
  reference: RhReference
  periodStart: string
  periodEnd: string
  salaryVisible: boolean
}): { lines: ClosingBuildLine[]; plannedMinutes: number } {
  const people = new Map<string, MinuteBucket>()
  const salaries = new Map<string, number | null>()
  const durationByStaff = new Map(input.staff.map((row) => [row.id, Number(row.daily_shift_minutes)]))
  const cellByDay = new Map(input.cells.map((row) => [`${row.staff_id}|${row.work_date}`, row.cell_code]))
  let plannedTotal = 0
  for (const row of input.staff) {
    salaries.set(row.id, centsFromDb(row.base_salary_cents))
    if (row.active === true) bucketFor(people, row.id)
  }
  for (const row of input.records) {
    if (!row.clock_out) continue
    plannedTotal += plannedMinutes(
      cellByDay.get(`${row.staff_id}|${row.work_date}`) ?? null,
      durationByStaff.get(row.staff_id) ?? 480,
    )
    const worked = classifyWorkedMinutes({
      clockIn: row.clock_in,
      clockOut: row.clock_out,
      breakMinutes: Number(row.break_minutes),
      nightStart: input.reference.nightShiftStart,
      nightEnd: input.reference.nightShiftEnd,
      holidays: holidayDates(input.reference),
    })
    const item = bucketFor(people, row.staff_id)
    item.days.add(row.work_date)
    item.normal += worked.normal
    item.night += worked.night
    item.sunday += worked.sundayHoliday
  }
  for (const row of input.overtime) {
    if (row.status !== 'aprovada' && row.status !== 'aprovada_parcial') continue
    bucketFor(people, row.staff_id).approvedOt += Number(row.approved_minutes ?? 0)
  }
  for (const row of input.vacations) {
    if (row.status !== 'aprovado') continue
    const days = businessInPeriod(row.starts_on, row.ends_on, input.periodStart, input.periodEnd, holidayDates(input.reference))
    if (days.length > 0) bucketFor(people, row.staff_id).vacation += days.length
  }
  for (const row of input.absences) {
    if (row.status !== 'aprovada') continue
    const days = businessInPeriod(row.starts_on, row.ends_on, input.periodStart, input.periodEnd, holidayDates(input.reference))
    const item = bucketFor(people, row.staff_id)
    if (row.kind === 'falta_injustificada') item.unjustified += days.length
    else item.justified += days.length
  }
  for (const row of input.adjustments) {
    const item = bucketFor(people, row.staff_id)
    const delta = Number(row.delta_minutes)
    if (row.kind === 'falta') item.unjustified += 1
    if (row.kind === 'normal') item.normal = Math.max(0, item.normal + delta)
    if (row.kind === 'noturno') item.night = Math.max(0, item.night + delta)
    if (row.kind === 'extra') item.approvedOt = Math.max(0, item.approvedOt + delta)
    if (row.kind === 'feriado') item.sunday = Math.max(0, item.sunday + delta)
  }
  const nameByStaff = new Map(input.staff.map((row) => [row.id, row.full_name]))
  const lines = [...people.values()]
    .map((item) => {
      const paid = item.normal + item.night + item.sunday + (input.reference.overtimeDestination === 'payment' ? item.approvedOt : 0)
      const salary = salaries.get(item.staffId) ?? null
      return {
        staffId: item.staffId,
        staffName: nameByStaff.get(item.staffId) ?? 'Colaborador',
        daysWorked: item.days.size,
        normalMinutes: item.normal,
        nightMinutes: item.night,
        sundayHolidayMinutes: item.sunday,
        approvedOvertimeMin: item.approvedOt,
        vacationDays: item.vacation,
        justifiedAbsenceDays: item.justified,
        unjustifiedAbsenceDays: item.unjustified,
        absenceDeductionCents: input.salaryVisible
          ? absenceDeductionCents(salary, item.unjustified, durationByStaff.get(item.staffId) ?? 480)
          : null,
        estimatedCostCents: input.salaryVisible ? estimateCostCents(salary, paid) : null,
      }
    })
    .sort((a, b) => a.staffName.localeCompare(b.staffName, 'pt-PT'))
  return { lines, plannedMinutes: plannedTotal }
}

function closingBlockersOf(input: {
  records: AttendanceRow[]
  overtime: OvertimeRow[]
  absences: AbsenceRow[]
  divergences: DivergenceView[]
}): string[] {
  const blockers: string[] = []
  const pendingOvertime = input.overtime.filter((row) => row.status === 'pendente_aprovacao').length
  const open = input.records.filter((row) => !row.clock_out).length
  const pendingApprovals = input.records.filter((row) => row.approval_status === 'pendente_rh').length
  const pendingAbsences = input.absences.filter((row) => row.status === 'pendente').length
  const missing = input.divergences.filter((row) => row.detail === 'Sem pica (divergência)').length
  if (pendingOvertime > 0) blockers.push(`${pendingOvertime} hora(s) extra por aprovar`)
  if (open > 0) blockers.push(`${open} presença(s) em aberto`)
  if (pendingApprovals > 0) blockers.push(`${pendingApprovals} registo(s) de presença por aprovar pelo RH`)
  if (pendingAbsences > 0) blockers.push(`${pendingAbsences} baixa(s) ou justificação(ões) por aprovar`)
  if (missing > 0) blockers.push(`${missing} turno(s) sem presença por confirmar`)
  return blockers
}


async function loadAttendance(
  token: string | null,
  facilityId: string,
  refYear: number,
  refMonth: number,
  salaryVisible: boolean,
): Promise<AttendanceBoard> {
  const reference = await readRhReference({ facilityId })
  const window = computePayrollWindow(refYear, refMonth, reference.payrollCutoffDay)
  const [staff, records, overtime, absences, cells, closing, home, vacations] = await Promise.all([
    listStaffRows(facilityId),
    listAttendanceBetween(facilityId, window.periodStart, window.periodEnd),
    listOvertimeBetween(facilityId, window.periodStart, window.periodEnd),
    listAbsencesBetween(facilityId, window.periodStart, window.periodEnd),
    listCellsBetween(facilityId, window.periodStart, window.periodEnd),
    readClosing(facilityId, refYear, refMonth),
    loadHome(token),
    listVacationRows(facilityId),
  ])
  const lines = closing ? await listClosingLines(facilityId, closing.id) : []
  const adjustments = closing ? await listAdjustments(facilityId, closing.id) : []
  const divergences = closing?.status === 'fechado' ? [] : divergencesOf(records, overtime, cells, absences, todayLisbon())
  const preview = closing?.status === 'fechado'
    ? toClosing(closing, lines, salaryVisible).lines
    : buildClosingPreview({
        staff, records, overtime, absences, vacations, cells, adjustments, reference,
        periodStart: window.periodStart, periodEnd: window.periodEnd, salaryVisible,
      }).lines
  return {
    refYear,
    refMonth,
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
    cutoffDay: reference.payrollCutoffDay,
    toleranceMin: reference.attendanceToleranceMin,
    records: records.map(toAttendance),
    overtime: overtime.map(toOvertime),
    absences: await Promise.all(absences.map(async (row) => toAbsence(
      row,
      row.attachment_id ? await readOwnedDocumentUrl({ facilityId }, row.attachment_id) : null,
    ))),
    closing: closing ? toClosing(closing, lines, salaryVisible) : null,
    closingPreview: preview,
    closingBlockers: closing?.status === 'fechado' ? [] : closingBlockersOf({ records, overtime, absences, divergences }),
    divergences,
    staff: staff.filter((row) => row.active === true).map((row) => ({ id: row.id, fullName: row.full_name, active: true })),
    salaryVisible,
    home,
  }
}

export async function readAttendance(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorizeAny(token, ['rh.attendance.manage', 'rh.timesheet.close', 'rh.overtime.approve'])
  const data = parseInput(attendanceLookupSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const today = payrollRefForDate(todayLisbon(), reference.payrollCutoffDay)
  const refYear = data.refYear ?? today.refYear
  const refMonth = data.refMonth ?? today.refMonth
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  return loadAttendance(token, principal.facilityId, refYear, refMonth, salaryVisible)
}

function clocksFrom(workDate: string, clockInTime: string, clockOutTime: string | null, endsNextDay: boolean): { clockIn: Date; clockOut: Date | null } {
  const clockIn = lisbonWallToUtc(workDate, clockInTime)
  if (!clockOutTime) return { clockIn, clockOut: null }
  const clockOut = lisbonWallToUtc(endsNextDay ? addIsoDays(workDate, 1) : workDate, clockOutTime)
  if (clockOut.getTime() <= clockIn.getTime()) throw new HttpError(400, 'a saída tem de ser depois da entrada')
  return { clockIn, clockOut }
}

async function syncOvertime(
  tx: Transaction,
  facilityId: string,
  actorId: string,
  reference: RhReference,
  attendance: { id: string; staffId: string; workDate: string; clockIn: Date; clockOut: Date | null; breakMinutes: number },
): Promise<number> {
  if (!attendance.clockOut) return 0
  const cell = await lockCell(tx, facilityId, attendance.staffId, attendance.workDate)
  const person = await lockStaff(tx, facilityId, attendance.staffId)
  const worked = classifyWorkedMinutes({
    clockIn: attendance.clockIn,
    clockOut: attendance.clockOut,
    breakMinutes: attendance.breakMinutes,
    nightStart: reference.nightShiftStart,
    nightEnd: reference.nightShiftEnd,
    holidays: holidayDates(reference),
  })
  const detected = detectOvertime({
    plannedMinutes: plannedMinutes(cell?.cell_code ?? null, Number(person?.daily_shift_minutes ?? 480)),
    workedMinutes: worked.worked,
    toleranceMin: reference.attendanceToleranceMin,
  })
  const existing = await lockOvertimeByAttendance(tx, facilityId, attendance.id)
  if (detected <= 0) {
    if (existing?.status === 'pendente_aprovacao') {
      await decideOvertimeRow(tx, facilityId, existing.id, {
        status: 'rejeitada',
        approvedMinutes: null,
        decidedBy: actorId,
        reason: 'dentro da tolerância após retificação',
      })
    }
    return 0
  }
  if (!existing) {
    await insertOvertime(tx, facilityId, {
      staffId: attendance.staffId,
      attendanceId: attendance.id,
      workDate: attendance.workDate,
      detectedMinutes: detected,
      destination: reference.overtimeDestination,
    })
    return detected
  }
  if (existing.status === 'pendente_aprovacao') await updateOvertimeDetected(tx, facilityId, existing.id, detected)
  return detected
}

export async function recordManualAttendance(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(manualAttendanceSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const clocks = clocksFrom(data.workDate, data.clockInTime, data.clockOutTime, data.endsNextDay)
  try {
    await withTransaction(async (tx) => {
      if (await dateIsClosed(tx, principal.facilityId, data.workDate)) {
        throw new HttpError(400, 'a folha deste dia já está fechada')
      }
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      const id = await insertAttendance(tx, principal.facilityId, {
        staffId: data.staffId,
        workDate: data.workDate,
        clockIn: clocks.clockIn,
        clockOut: clocks.clockOut,
        breakMinutes: data.breakMinutes,
        source: data.source ?? 'manual',
        editReason: data.reason.trim(),
        editedBy: principal.staffId,
      })
      await syncOvertime(tx, principal.facilityId, principal.staffId, reference, {
        id,
        staffId: data.staffId,
        workDate: data.workDate,
        clockIn: clocks.clockIn,
        clockOut: clocks.clockOut,
        breakMinutes: data.breakMinutes,
      })
      // ADR-0007: o ponto manual guarda o motivo e a hora extra fica pendente.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'attendance.manual',
        entityType: 'attendance_record',
        entityId: id,
        reason: data.reason.trim(),
        after: { staffId: data.staffId, workDate: data.workDate, source: data.source ?? 'manual' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(data.workDate, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function rectifyAttendance(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(rectifyAttendanceSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const current = await lockAttendance(tx, principal.facilityId, data.attendanceId)
      if (!current) throw new HttpError(400, 'registo de presença não encontrado')
      workDate = current.work_date
      if (await dateIsClosed(tx, principal.facilityId, current.work_date)) {
        throw new HttpError(400, 'a folha deste dia já está fechada')
      }
      const clocks = clocksFrom(current.work_date, data.clockInTime, data.clockOutTime, data.endsNextDay)
      const saved = await updateAttendanceClocks(tx, principal.facilityId, current.id, {
        clockIn: clocks.clockIn,
        clockOut: clocks.clockOut,
        breakMinutes: data.breakMinutes,
        originalClockIn: current.original_clock_in ?? current.clock_in,
        originalClockOut: current.original_clock_out ?? current.clock_out,
        editReason: data.reason.trim(),
        editedBy: principal.staffId,
        source: 'manual',
        approvalStatus: 'aprovado',
        reviewedBy: principal.staffId,
        setReviewedAt: true,
      })
      if (!saved) throw new HttpError(400, 'registo de presença não encontrado')
      await syncOvertime(tx, principal.facilityId, principal.staffId, reference, {
        id: current.id,
        staffId: current.staff_id,
        workDate: current.work_date,
        clockIn: clocks.clockIn,
        clockOut: clocks.clockOut,
        breakMinutes: data.breakMinutes,
      })
      // ADR-0007: a retificação preserva a hora original.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'attendance.rectify',
        entityType: 'attendance_record',
        entityId: current.id,
        reason: data.reason.trim(),
        before: { clockIn: instant(current.clock_in), clockOut: instant(current.clock_out) },
        after: { clockIn: clocks.clockIn.toISOString(), clockOut: clocks.clockOut?.toISOString() ?? null },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(workDate, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function recordAbsence(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(recordAbsenceSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const days = eachDate(data.startsOn, data.endsOn)
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      for (const day of days) {
        if (await dateIsClosed(tx, principal.facilityId, day)) throw new HttpError(400, 'a folha deste dia já está fechada')
      }
      const id = await insertAbsence(tx, principal.facilityId, {
        staffId: data.staffId,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        kind: data.kind,
        notes: blankToNull(data.notes),
        recordedBy: principal.staffId,
        status: 'aprovada',
        attachmentId: null,
      })
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'absence.record',
        entityType: 'staff_absence',
        entityId: id,
        after: { staffId: data.staffId, startsOn: data.startsOn, endsOn: data.endsOn, kind: data.kind },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(data.startsOn, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function decideOvertime(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.overtime.approve')
  const data = parseInput(decideOvertimeSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const request = await lockOvertime(tx, principal.facilityId, data.overtimeId)
      if (!request || request.status !== 'pendente_aprovacao') throw new HttpError(400, 'hora extra não encontrada')
      workDate = request.work_date
      if (request.staff_id === principal.staffId) {
        const actor = await lockStaff(tx, principal.facilityId, principal.staffId)
        const adminIds = reference.roles.filter((role) => role.admin).map((role) => role.id)
        const admins = await countActiveWithRoles(tx, principal.facilityId, adminIds)
        const lastAdmin = actor !== null && adminIds.includes(actor.role_id) && admins <= 1
        if (!lastAdmin) throw new HttpError(400, 'não pode aprovar as próprias horas extra')
      }
      let approved: number | null = null
      if (data.decision === 'aprovada') approved = Number(request.detected_minutes)
      if (data.decision === 'aprovada_parcial') {
        if (data.approvedMinutes === null || data.approvedMinutes <= 0 || data.approvedMinutes >= Number(request.detected_minutes)) {
          throw new HttpError(400, 'minutos aprovados inválidos')
        }
        approved = data.approvedMinutes
      }
      if (data.decision === 'rejeitada' && !data.reason.trim()) throw new HttpError(400, 'indique o motivo')
      const person = await lockStaff(tx, principal.facilityId, request.staff_id)
      const shiftCell = await lockCell(tx, principal.facilityId, request.staff_id, request.work_date)
      const planned = plannedMinutes(shiftCell?.cell_code ?? null, Number(person?.daily_shift_minutes ?? 480))
      const saved = await decideOvertimeRow(tx, principal.facilityId, request.id, {
        status: data.decision,
        approvedMinutes: approved,
        decidedBy: principal.staffId,
        reason: blankToNull(data.reason),
      })
      if (!saved) throw new HttpError(400, 'hora extra não encontrada')
      // ADR-0007: a hora extra só entra na folha depois de decisão explícita.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'overtime.decide',
        entityType: 'overtime_request',
        entityId: request.id,
        reason: blankToNull(data.reason),
        before: { status: 'pendente_aprovacao', detectedMinutes: Number(request.detected_minutes) },
        after: { status: data.decision, approvedMinutes: approved, plannedMinutes: planned },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(workDate, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

type MinuteBucket = {
  staffId: string
  days: Set<string>
  normal: number
  night: number
  sunday: number
  approvedOt: number
  vacation: number
  justified: number
  unjustified: number
}

function bucketFor(map: Map<string, MinuteBucket>, staffId: string): MinuteBucket {
  const found = map.get(staffId)
  if (found) return found
  const created: MinuteBucket = {
    staffId,
    days: new Set(),
    normal: 0,
    night: 0,
    sunday: 0,
    approvedOt: 0,
    vacation: 0,
    justified: 0,
    unjustified: 0,
  }
  map.set(staffId, created)
  return created
}

export async function closeTimesheet(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.timesheet.close')
  const data = parseInput(closeTimesheetSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const window = computePayrollWindow(data.refYear, data.refMonth, reference.payrollCutoffDay)
  const [staff, records, overtime, absences, vacations, scaleCells] = await Promise.all([
    listStaffRows(principal.facilityId),
    listAttendanceBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listOvertimeBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listAbsencesBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listVacationRows(principal.facilityId),
    listCellsBetween(principal.facilityId, window.periodStart, window.periodEnd),
  ])
  try {
    await withTransaction(async (tx) => {
      const pending = await countPendingOvertime(tx, principal.facilityId, window.periodStart, window.periodEnd)
      const open = await countOpenAttendance(tx, principal.facilityId, window.periodStart, window.periodEnd)
      const pendingApprovals = await countPendingAttendanceApprovals(tx, principal.facilityId, window.periodStart, window.periodEnd)
      const missing = await countWorkWithoutAttendance(tx, principal.facilityId, window.periodStart, window.periodEnd)
      const pendingAbsences = await countPendingAbsences(tx, principal.facilityId, window.periodStart, window.periodEnd)
      const blockers = [
        pending > 0 ? `${pending} hora(s) extra por aprovar` : null,
        open > 0 ? `${open} presença(s) em aberto` : null,
        pendingApprovals > 0 ? `${pendingApprovals} registo(s) de presença por aprovar pelo RH` : null,
        pendingAbsences > 0 ? `${pendingAbsences} baixa(s) ou justificação(ões) por aprovar` : null,
        missing > 0 ? `${missing} turno(s) sem presença por confirmar` : null,
      ].filter((item): item is string => item !== null)
      if (blockers.length > 0) throw new HttpError(400, `Não é possível fechar: ${blockers.join('; ')}`)
      let closing = await lockClosing(tx, principal.facilityId, data.refYear, data.refMonth)
      if (closing?.status === 'fechado') throw new HttpError(400, 'a folha já está fechada')
      if (closing && (closing.period_start !== window.periodStart || closing.period_end !== window.periodEnd)) {
        throw new HttpError(400, 'o período da folha não coincide')
      }
      if (!closing) {
        closing = await insertClosing(tx, principal.facilityId, {
          refYear: data.refYear,
          refMonth: data.refMonth,
          periodStart: window.periodStart,
          periodEnd: window.periodEnd,
          status: 'aberto',
        })
      }
      const adjustments = await listAdjustments(principal.facilityId, closing.id)
      const built = buildClosingPreview({
        staff, records, overtime, absences, vacations, cells: scaleCells, adjustments, reference,
        periodStart: window.periodStart, periodEnd: window.periodEnd, salaryVisible: true,
      })
      const lines = built.lines
      const plannedTotal = built.plannedMinutes
      await replaceClosingLines(tx, principal.facilityId, closing.id, lines)
      const closed = await markClosingClosed(tx, principal.facilityId, closing.id, principal.staffId)
      if (!closed) throw new HttpError(400, 'a folha já está fechada')
      // ADR-0007: o fecho grava o período e o snapshot imutável.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'timesheet.close',
        entityType: 'timesheet_closing',
        entityId: closing.id,
        after: {
          refYear: data.refYear,
          refMonth: data.refMonth,
          periodStart: window.periodStart,
          periodEnd: window.periodEnd,
          lines: lines.length,
          plannedMinutes: plannedTotal,
          absenceDeductionCents: lines.reduce((sum, line) => sum + (line.absenceDeductionCents ?? 0), 0),
          estimatedCostCents: lines.reduce((sum, line) => sum + (line.estimatedCostCents ?? 0), 0),
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadAttendance(token, principal.facilityId, data.refYear, data.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function addTimesheetAdjustment(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(adjustmentSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const closedRef = payrollRefForDate(data.originalDate, reference.payrollCutoffDay)
  try {
    await withTransaction(async (tx) => {
      const covered = await lockClosedCovering(tx, principal.facilityId, data.originalDate)
      if (!covered) throw new HttpError(400, 'o dia não pertence a uma folha fechada')
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff) throw new HttpError(400, 'colaborador não encontrado')
      const nextRef = payrollRefForDate(addIsoDays(covered.period_end, 1), reference.payrollCutoffDay)
      const nextWindow = computePayrollWindow(nextRef.refYear, nextRef.refMonth, reference.payrollCutoffDay)
      let target = await lockClosing(tx, principal.facilityId, nextRef.refYear, nextRef.refMonth)
      if (target?.status === 'fechado') throw new HttpError(400, 'o ciclo seguinte já está fechado')
      if (!target) {
        target = await insertClosing(tx, principal.facilityId, {
          refYear: nextRef.refYear,
          refMonth: nextRef.refMonth,
          periodStart: nextWindow.periodStart,
          periodEnd: nextWindow.periodEnd,
          status: 'aberto',
        })
      }
      const id = await insertAdjustment(tx, principal.facilityId, {
        targetClosingId: target.id,
        staffId: data.staffId,
        originalDate: data.originalDate,
        deltaMinutes: data.deltaMinutes,
        kind: data.kind,
        reason: data.reason.trim(),
        createdBy: principal.staffId,
      })
      // ADR-0004: o período fechado não se edita; o acerto entra no ciclo seguinte.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'timesheet.adjust',
        entityType: 'timesheet_adjustment',
        entityId: id,
        reason: data.reason.trim(),
        after: { originalDate: data.originalDate, deltaMinutes: data.deltaMinutes, kind: data.kind },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadAttendance(token, principal.facilityId, closedRef.refYear, closedRef.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function recordAttendanceForTenant(
  ctx: TenantContext & { actorStaffId: string },
  input: unknown,
): Promise<TenantAttendanceResult> {
  // ADR-0001 §2/§3: a receção valida a permissão de portaria antes de chamar esta função.
  const facilityId = requireFacilityId(ctx)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.actorStaffId)) {
    throw new HttpError(400, 'dados inválidos')
  }
  const data = parseInput(tenantAttendanceSchema, input)
  if (!data.clockIn && !data.clockOut) throw new HttpError(400, 'indique a entrada ou a saída')
  const clockIn = data.clockIn ? new Date(data.clockIn) : null
  const clockOut = data.clockOut ? new Date(data.clockOut) : null
  const originalClockIn = data.originalClockIn ? new Date(data.originalClockIn) : null
  const originalClockOut = data.originalClockOut ? new Date(data.originalClockOut) : null
  if (
    (clockIn && Number.isNaN(clockIn.getTime())) ||
    (clockOut && Number.isNaN(clockOut.getTime())) ||
    (originalClockIn && Number.isNaN(originalClockIn.getTime())) ||
    (originalClockOut && Number.isNaN(originalClockOut.getTime()))
  ) {
    throw new HttpError(400, 'hora inválida')
  }
  if (clockIn && clockOut && clockOut.getTime() <= clockIn.getTime()) {
    throw new HttpError(400, 'a saída tem de ser depois da entrada')
  }
  const hasManual = Boolean(originalClockIn || originalClockOut)
  const manualReason = data.manualReason?.trim() ?? ''
  if (hasManual && !manualReason) {
    throw new HttpError(400, 'indique a justificação para a hora manual')
  }
  const reference = await readRhReference({ facilityId })
  try {
    return await withTransaction(async (tx) => {
      const actor = await lockStaff(tx, facilityId, ctx.actorStaffId)
      if (!actor?.active) throw new HttpError(400, 'colaborador não encontrado')
      const staff = await lockStaff(tx, facilityId, data.staffId)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      if (await dateIsClosed(tx, facilityId, data.workDate)) throw new HttpError(400, 'a folha deste dia já está fechada')
      let attendanceId = ''
      let finalIn = clockIn
      let finalOut = clockOut
      let finalApprovalStatus = hasManual ? 'pendente_rh' : 'aprovado'
      if (clockIn && clockOut) {
        attendanceId = await insertAttendance(tx, facilityId, {
          staffId: data.staffId,
          workDate: data.workDate,
          clockIn,
          clockOut,
          breakMinutes: data.breakMinutes,
          source: data.source,
          editReason: hasManual ? manualReason : null,
          editedBy: hasManual ? ctx.actorStaffId : null,
          originalClockIn,
          originalClockOut,
          approvalStatus: finalApprovalStatus,
        })
      } else if (clockOut && !clockIn) {
        const open = await lockOpenAttendance(tx, facilityId, data.staffId, data.workDate, data.source)
        if (!open) throw new HttpError(400, 'não há entrada em aberto')
        if (clockOut.getTime() <= open.clock_in.getTime()) {
          throw new HttpError(400, 'a saída tem de ser depois da entrada')
        }
        finalApprovalStatus = hasManual || open.approval_status === 'pendente_rh' ? 'pendente_rh' : 'aprovado'
        const mergedReason = hasManual
          ? (open.edit_reason?.trim() ? `${open.edit_reason.trim()} · Saída: ${manualReason}` : manualReason)
          : (open.edit_reason ?? '')
        const saved = await updateAttendanceClocks(tx, facilityId, open.id, {
          clockIn: open.clock_in,
          clockOut,
          breakMinutes: data.breakMinutes,
          originalClockIn: open.original_clock_in,
          originalClockOut: originalClockOut ?? open.original_clock_out,
          editReason: mergedReason,
          editedBy: hasManual ? ctx.actorStaffId : (open.edited_by ?? ctx.actorStaffId),
          source: data.source,
          approvalStatus: finalApprovalStatus,
        })
        if (!saved) throw new HttpError(400, 'registo de presença não encontrado')
        attendanceId = open.id
        finalIn = open.clock_in
      } else if (clockIn) {
        const open = await lockOpenAttendance(tx, facilityId, data.staffId, data.workDate, data.source)
        if (open) throw new HttpError(400, 'já existe uma entrada em aberto')
        attendanceId = await insertAttendance(tx, facilityId, {
          staffId: data.staffId,
          workDate: data.workDate,
          clockIn,
          clockOut: null,
          breakMinutes: data.breakMinutes,
          source: data.source,
          editReason: hasManual ? manualReason : null,
          editedBy: hasManual ? ctx.actorStaffId : null,
          originalClockIn,
          originalClockOut: null,
          approvalStatus: finalApprovalStatus,
        })
      }
      const cell = await lockCell(tx, facilityId, data.staffId, data.workDate)
      const scheduledCode = enumValue(cellCodeSchema, cell?.cell_code ?? null)
      const offSchedule = !scheduledCode || !WORK_CODES.has(scheduledCode)
      const overtimeMinutes = finalIn
        ? await syncOvertime(tx, facilityId, ctx.actorStaffId, reference, {
            id: attendanceId,
            staffId: data.staffId,
            workDate: data.workDate,
            clockIn: finalIn,
            clockOut: finalOut,
            breakMinutes: data.breakMinutes,
          })
        : 0
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.actorStaffId,
        action: 'attendance.external',
        entityType: 'attendance_record',
        entityId: attendanceId,
        reason: hasManual ? manualReason : null,
        after: {
          staffId: data.staffId,
          workDate: data.workDate,
          source: data.source,
          overtimeMinutes,
          scheduledCode,
          offSchedule,
          approvalStatus: finalApprovalStatus,
          manualReason: hasManual ? manualReason : null,
          originalClockIn: originalClockIn?.toISOString() ?? null,
          originalClockOut: originalClockOut?.toISOString() ?? null,
        },
      })
      if (clockIn && offSchedule) {
        await writeAudit(tx, {
          facilityId,
          actorStaffId: ctx.actorStaffId,
          action: 'attendance.off_schedule',
          entityType: 'attendance_record',
          entityId: attendanceId,
          reason: offScheduleLabel(scheduledCode),
          after: {
            staffId: data.staffId,
            staffName: staff.full_name,
            workDate: data.workDate,
            source: data.source,
            scheduledCode,
          },
        })
      }
      return {
        attendanceId,
        overtimeMinutes,
        scheduledCode,
        offSchedule,
        pendingApproval: finalApprovalStatus === 'pendente_rh',
      }
    })
  } catch (error) {
    rethrow(error)
  }
}

export async function reviewAbsence(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(reviewAbsenceSchema, input)
  if (data.decision === 'recusada' && !data.decisionNote.trim()) throw new HttpError(400, 'indique o motivo')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  try {
    await withTransaction(async (tx) => {
      const current = await lockAbsence(tx, principal.facilityId, data.absenceId)
      if (!current || current.status !== 'pendente') throw new HttpError(400, 'baixa não encontrada')
      // ADR-0008: o colaborador não aprova a própria baixa.
      if (current.staff_id === principal.staffId) throw new HttpError(403, 'não pode aprovar a própria baixa')
      const saved = await updateAbsence(tx, principal.facilityId, current.id, {
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        kind: data.kind,
        notes: blankToNull(data.notes),
        status: data.decision,
        decidedBy: principal.staffId,
        decisionNote: blankToNull(data.decisionNote),
      })
      if (!saved) throw new HttpError(400, 'baixa não encontrada')
      if (data.decision === 'aprovada') {
        await markOpenAbsence(tx, principal.facilityId, current.staff_id, principal.staffId, eachDate(data.startsOn, data.endsOn))
      }
      // ADR-0008: a decisão, a correção e a escala gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'absence.review',
        entityType: 'staff_absence',
        entityId: current.id,
        reason: blankToNull(data.decisionNote),
        before: { startsOn: current.starts_on, endsOn: current.ends_on, kind: current.kind, status: current.status },
        after: { startsOn: data.startsOn, endsOn: data.endsOn, kind: data.kind, status: data.decision },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(data.startsOn, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function confirmMissedShift(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(confirmMissedSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      if (await dateIsClosed(tx, principal.facilityId, data.workDate)) throw new HttpError(400, 'a folha deste dia já está fechada')
      const id = await insertAbsence(tx, principal.facilityId, {
        staffId: data.staffId,
        startsOn: data.workDate,
        endsOn: data.workDate,
        kind: 'falta_injustificada',
        notes: 'Falta confirmada no registo de presença',
        recordedBy: principal.staffId,
        status: 'aprovada',
        attachmentId: null,
      })
      await markOpenAbsence(tx, principal.facilityId, data.staffId, principal.staffId, [data.workDate])
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'absence.confirm',
        entityType: 'staff_absence',
        entityId: id,
        after: { staffId: data.staffId, workDate: data.workDate, status: 'aprovada' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(data.workDate, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function confirmMissedShiftsBulk(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(confirmMissedBulkSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const items = [...new Map(data.items.map((item) => [`${item.staffId}:${item.workDate}`, item])).values()]
  try {
    await withTransaction(async (tx) => {
      for (const item of items) {
        const staff = await lockStaff(tx, principal.facilityId, item.staffId)
        if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
        if (await dateIsClosed(tx, principal.facilityId, item.workDate)) {
          throw new HttpError(400, 'a folha de um dos dias já está fechada')
        }
        const id = await insertAbsence(tx, principal.facilityId, {
          staffId: item.staffId,
          startsOn: item.workDate,
          endsOn: item.workDate,
          kind: 'falta_injustificada',
          notes: 'Falta confirmada em massa no registo de presença',
          recordedBy: principal.staffId,
          status: 'aprovada',
          attachmentId: null,
        })
        await markOpenAbsence(tx, principal.facilityId, item.staffId, principal.staffId, [item.workDate])
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'absence.confirm_bulk',
          entityType: 'staff_absence',
          entityId: id,
          after: { staffId: item.staffId, workDate: item.workDate, status: 'aprovada', bulkSize: items.length },
        })
      }
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(items[0]!.workDate, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function reopenTimesheet(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.timesheet.close')
  const data = parseInput(reopenTimesheetSchema, input)
  const authorizer = await verifySecondAuthorizer({
    facilityId: principal.facilityId,
    actorStaffId: principal.staffId,
    authorizerStaffId: data.authorizerStaffId,
    password: data.authorizerPassword,
    permission: 'rh.timesheet.close',
  })
  try {
    await withTransaction(async (tx) => {
      const closing = await lockClosing(tx, principal.facilityId, data.refYear, data.refMonth)
      if (!closing || closing.status !== 'fechado') throw new HttpError(400, 'a folha não está fechada')
      const reopened = await markClosingReopened(tx, principal.facilityId, closing.id, principal.staffId, data.reason)
      if (!reopened) throw new HttpError(400, 'a folha não está fechada')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'timesheet.reopen',
        entityType: 'timesheet_closing',
        entityId: closing.id,
        reason: data.reason,
        before: { status: 'fechado', closedByName: closing.closed_by_name, closedAt: instant(closing.closed_at) },
        after: {
          status: 'em_revisao',
          requestedByStaffId: principal.staffId,
          authorizedByStaffId: authorizer.staffId,
          authorizedByName: authorizer.fullName,
          reopenedCount: Number(closing.reopened_count ?? 0) + 1,
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadAttendance(token, principal.facilityId, data.refYear, data.refMonth, await allowed(token, 'rh.staff.salary_view'))
}


const WEEKDAY_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const

export async function approveAttendance(token: string | null, input: unknown): Promise<AttendanceBoard> {
  const principal = await authorize(token, 'rh.attendance.manage')
  const data = parseInput(approveAttendanceSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const current = await lockAttendance(tx, principal.facilityId, data.attendanceId)
      if (!current) throw new HttpError(400, 'registo de presença não encontrado')
      if (current.approval_status !== 'pendente_rh') throw new HttpError(400, 'o registo não está pendente de aprovação')
      workDate = current.work_date
      if (await dateIsClosed(tx, principal.facilityId, current.work_date)) {
        throw new HttpError(400, 'a folha deste dia já está fechada')
      }
      const saved = await approveAttendanceRow(tx, principal.facilityId, current.id, {
        reviewedBy: principal.staffId,
      })
      if (!saved) throw new HttpError(400, 'o registo não está pendente de aprovação')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'attendance.approve',
        entityType: 'attendance_record',
        entityId: current.id,
        reason: blankToNull(data.note ?? ''),
        before: { approvalStatus: 'pendente_rh' },
        after: { approvalStatus: 'aprovado' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const ref = payrollRefForDate(workDate, reference.payrollCutoffDay)
  return loadAttendance(token, principal.facilityId, ref.refYear, ref.refMonth, await allowed(token, 'rh.staff.salary_view'))
}

export async function readStaffAttendanceSheet(token: string | null, input: unknown): Promise<StaffAttendanceSheet> {
  const principal = await authorizeAny(token, ['rh.staff.view', 'rh.attendance.manage', 'rh.timesheet.close'])
  const data = parseInput(staffAttendanceSheetLookupSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const currentRef = payrollRefForDate(todayLisbon(), reference.payrollCutoffDay)
  const refYear = data.refYear ?? currentRef.refYear
  const refMonth = data.refMonth ?? currentRef.refMonth
  const window = computePayrollWindow(refYear, refMonth, reference.payrollCutoffDay)
  const [staffRows, cells, records, overtime, absences, vacations, closing, home] = await Promise.all([
    listStaffRows(principal.facilityId),
    listCellsBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listAttendanceBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listOvertimeBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listAbsencesBetween(principal.facilityId, window.periodStart, window.periodEnd),
    listVacationRows(principal.facilityId),
    readClosing(principal.facilityId, refYear, refMonth),
    loadHome(token),
  ])
  const staff = staffRows.find((row) => row.id === data.staffId)
  if (!staff) throw new HttpError(400, 'colaborador não encontrado')
  const roleName = reference.roles.find((role) => role.id === staff.role_id)?.name ?? 'Perfil'
  const holidays = holidayDates(reference)
  const cellByDay = new Map(
    cells.filter((cell) => cell.staff_id === staff.id).map((cell) => [cell.work_date, cell.cell_code]),
  )
  const recordsByDay = new Map<string, AttendanceRow[]>()
  for (const row of records) {
    if (row.staff_id !== staff.id) continue
    const list = recordsByDay.get(row.work_date) ?? []
    list.push(row)
    recordsByDay.set(row.work_date, list)
  }
  const overtimeByDay = new Map<string, number>()
  for (const row of overtime) {
    if (row.staff_id !== staff.id) continue
    if (row.status !== 'aprovada' && row.status !== 'aprovada_parcial') continue
    overtimeByDay.set(row.work_date, (overtimeByDay.get(row.work_date) ?? 0) + Number(row.approved_minutes ?? 0))
  }
  const staffVacations = vacations.filter((row) => row.staff_id === staff.id && row.status === 'aprovado')
  const staffAbsences = absences.filter((row) => row.staff_id === staff.id && row.status !== 'recusada')

  let daysWorked = 0
  let totalWorkedMinutes = 0
  let totalApprovedOvertimeMinutes = 0
  let vacationDays = 0
  let justifiedAbsenceDays = 0
  let unjustifiedAbsenceDays = 0

  const days: StaffAttendanceSheetDay[] = eachDate(window.periodStart, window.periodEnd).map((workDate) => {
    const dow = weekdayIndex(workDate)
    const isBusiness = dow !== 0 && dow !== 6 && !holidays.includes(workDate)
    const plannedRaw = cellByDay.get(workDate) ?? null
    const plannedCell = plannedRaw ? enumValue(cellCodeSchema, plannedRaw) : null
    const dayRecords = recordsByDay.get(workDate) ?? []
    const primary = dayRecords[0] ?? null
    const last = dayRecords.length > 0 ? dayRecords[dayRecords.length - 1]! : null
    let workedMinutes = 0
    let breakMinutes = 0
    for (const rec of dayRecords) {
      breakMinutes += Number(rec.break_minutes)
      if (!rec.clock_out) continue
      const classified = classifyWorkedMinutes({
        clockIn: rec.clock_in,
        clockOut: rec.clock_out,
        breakMinutes: Number(rec.break_minutes),
        nightStart: reference.nightShiftStart,
        nightEnd: reference.nightShiftEnd,
        holidays,
      })
      workedMinutes += classified.worked
    }
    if (dayRecords.some((rec) => rec.clock_out !== null)) daysWorked += 1
    totalWorkedMinutes += workedMinutes
    const approvedOvertimeMinutes = overtimeByDay.get(workDate) ?? 0
    totalApprovedOvertimeMinutes += approvedOvertimeMinutes

    const notes: string[] = []
    const onVacation = staffVacations.some((vac) => vac.starts_on <= workDate && vac.ends_on >= workDate)
    if (onVacation) {
      notes.push('Férias')
      if (isBusiness) vacationDays += 1
    }
    const dayAbsence = staffAbsences.find((ab) => ab.starts_on <= workDate && ab.ends_on >= workDate)
    if (dayAbsence) {
      const label = confirmedLabel(dayAbsence.kind)
      const statusSuffix = dayAbsence.status === 'pendente' ? ' (pendente)' : ''
      notes.push(dayAbsence.notes?.trim() ? `${label}${statusSuffix}: ${dayAbsence.notes.trim()}` : `${label}${statusSuffix}`)
      if (isBusiness && dayAbsence.status === 'aprovada') {
        if (dayAbsence.kind === 'falta_injustificada') unjustifiedAbsenceDays += 1
        else justifiedAbsenceDays += 1
      }
    }
    for (const rec of dayRecords) {
      if (rec.edit_reason?.trim()) notes.push(rec.edit_reason.trim())
      if (rec.approval_status === 'pendente_rh') notes.push('Pendente aprovação RH')
    }
    const approvalStatus = dayRecords.some((rec) => rec.approval_status === 'pendente_rh')
      ? 'pendente_rh'
      : primary
        ? (enumValue(attendanceApprovalStatusSchema, primary.approval_status) ?? 'aprovado')
        : null

    return {
      workDate,
      weekdayLabel: WEEKDAY_PT[dow] ?? '',
      plannedCell,
      clockIn: primary ? instant(primary.clock_in) : null,
      clockOut: last ? instant(last.clock_out) : null,
      originalClockIn: primary ? instant(primary.original_clock_in) : null,
      originalClockOut: last ? instant(last.original_clock_out) : null,
      breakMinutes,
      workedMinutes,
      approvedOvertimeMinutes,
      approvalStatus,
      observations: notes.length > 0 ? [...new Set(notes)].join(' · ') : null,
    }
  })

  const closingStatus = closing
    ? enumValue<ClosingStatus>(
        {
          safeParse: (value) =>
            value === 'aberto' || value === 'em_revisao' || value === 'fechado'
              ? { success: true, data: value }
              : { success: false },
        },
        closing.status,
      )
    : null

  return {
    home,
    staff: {
      id: staff.id,
      fullName: staff.full_name,
      badgeCode: staff.badge_code,
      roleName,
      jobTitle: staff.job_title,
      dailyShiftMinutes: Number(staff.daily_shift_minutes),
    },
    refYear,
    refMonth,
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
    cutoffDay: reference.payrollCutoffDay,
    closingStatus,
    days,
    totals: {
      daysWorked,
      totalWorkedMinutes,
      totalApprovedOvertimeMinutes,
      vacationDays,
      justifiedAbsenceDays,
      unjustifiedAbsenceDays,
    },
  }
}

export async function markOpenAbsence(tx: Transaction, facilityId: string, staffId: string, actorId: string, days: string[]): Promise<void> {
  for (const day of days) {
    if (await dateIsClosed(tx, facilityId, day)) continue
    const current = await lockCell(tx, facilityId, staffId, day)
    if (current?.cell_code === 'FER') continue
    await upsertCell(tx, facilityId, { staffId, workDate: day, cellCode: 'AUS', rectified: false, updatedBy: actorId })
  }
}
