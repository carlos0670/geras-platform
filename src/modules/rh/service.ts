import { writeAudit } from '../../core/audit/write-audit.ts'
import { assertLastAdminSurvives } from '../../core/auth/last-admin.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { readFacilityIdentity, readOwnedDocumentUrl, readRhReference, storeOwnedDocument, type RhReference } from '../gestao/service.ts'
import { hashPdaPin, verifyPdaPinSecret } from './pin.ts'
import {
  approveAttendanceRow,
  countActiveWithRoles,
  countOpenAttendance,
  countPendingAttendanceApprovals,
  countPendingOvertime,
  countPendingAbsences,
  countWorkWithoutAttendance,
  dateIsClosed,
  deactivateStaffRow,
  decideOvertimeRow,
  deleteFerCell,
  ensureScaleMonth,
  hasApprovedOverlap,
  insertAbsence,
  insertAdjustment,
  insertAttendance,
  insertClosing,
  insertLogin,
  insertOvertime,
  insertRevision,
  insertStaff,
  insertSwap,
  insertVacation,
  latestVacationPrevious,
  listClosedPeriods,
  clearPinFailure,
  listAbsencesBetween,
  listActivePinRows,
  listAdjustments,
  listAttendanceBetween,
  listCellsBetween,
  listClosingLines,
  listOvertimeBetween,
  listStaffRows,
  listSwapsBetween,
  listSwapsForViewer,
  listVacationRows,
  lockPin,
  lockAbsence,
  lockAttendance,
  lockCell,
  lockClosedCovering,
  lockClosing,
  lockLogin,
  lockOpenAttendance,
  lockOvertime,
  lockOvertimeByAttendance,
  lockStaff,
  lockSwap,
  lockVacation,
  markClosingClosed,
  publishScaleMonth,
  readClosing,
  readScaleMonth,
  replaceClosingLines,
  readPinDefined,
  revokeActiveSessions,
  updateAbsence,
  updateAttendanceClocks,
  updateLoginUsername,
  updateOvertimeDetected,
  updateStaff,
  updateSwapStatus,
  updateVacation,
  updateVacationBalance,
  upsertCell,
  writePinFailure,
  writePinSecret,
  type AbsenceRow,
  type AttendanceRow,
  type CellRow,
  type ClosingLineRow,
  type ClosingRow,
  type OvertimeRow,
  type StaffRow,
  type StaffWrite,
  type SwapRow,
  type VacationRow,
} from './repo.ts'
import {
  addIsoDays,
  assertEmail,
  assertFutureDays,
  assertIsoDate,
  assertUsername,
  blankToNull,
  businessDays,
  centsFromDb,
  classifyWorkedMinutes,
  computePayrollWindow,
  daysBetween,
  deductVacation,
  detectOvertime,
  eachDate,
  estimateCostCents,
  lisbonWallToUtc,
  assertManualCell,
  monthBounds,
  nextPdaPinLock,
  overlapDays,
  payrollRefForDate,
  plannedMinutes,
  restoreVacation,
  scaleEditLayer,
  todayLisbon,
  weekdayIndex,
  type ScaleLayer,
} from './rules.ts'
import {
  absenceKindSchema,
  adjustmentSchema,
  approveAttendanceSchema,
  attendanceApprovalStatusSchema,
  attendanceSourceSchema,
  cellCodeSchema,
  closeTimesheetSchema,
  contractTypeSchema,
  deactivateStaffSchema,
  decideOvertimeSchema,
  editScaleCellSchema,
  manualAttendanceSchema,
  overtimeStatusSchema,
  proposeSwapSchema,
  publishScaleSchema,
  confirmMissedSchema,
  recordAbsenceSchema,
  reviewAbsenceSchema,
  submitOwnAbsenceSchema,
  rectifyAttendanceSchema,
  requestVacationSchema,
  rescheduleVacationSchema,
  saveStaffSchema,
  scaleLookupSchema,
  shiftCodeSchema,
  staffAttendanceSheetLookupSchema,
  swapIdSchema,
  swapStatusSchema,
  attendanceLookupSchema,
  checkPinSchema,
  ownDeskSchema,
  ownPinSchema,
  ownProposeSwapSchema,
  ownVacationSchema,
  tenantAttendanceSchema,
  vacationDecisionSchema,
  vacationStatusSchema,
  type AbsenceKind,
  type AbsenceView,
  type AttendanceBoard,
  type AttendanceSource,
  type AttendanceView,
  type CellCode,
  type ClosingStatus,
  type ClosingView,
  type ContractType,
  type DayScaleEntry,
  type DivergenceView,
  type HomeHeading,
  type OwnDesk,
  type PdaCaregiver,
  type PinCheck,
  type OvertimeStatus,
  type OvertimeView,
  type ScaleBoard,
  type ScaleStatus,
  type ShiftCode,
  type ShiftSwapView,
  type StaffAttendanceSheet,
  type StaffAttendanceSheetDay,
  type StaffBoard,
  type StaffMember,
  type SwapStatus,
  type TenantAttendanceResult,
  type VacationBoard,
  type VacationStatus,
  type VacationView,
} from './schemas.ts'

const WORK_CODES = new Set(['M', 'T', 'N', 'D', 'G'])

function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

async function authorize(token: string | null, permission: Permission) {
  return requirePermission({ token, area: 'work', permission })
}

async function allowed(token: string | null, permission: Permission): Promise<boolean> {
  try {
    await authorize(token, permission)
    return true
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return false
    throw error
  }
}

function rethrow(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23505') throw new HttpError(400, 'já existe um registo igual')
    if (code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

function guardLastAdmin(input: { activeAdminCount: number; targetIsActiveAdmin: boolean; willRemainActiveAdmin: boolean }) {
  try {
    assertLastAdminSurvives(input)
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : 'o último admin ativo não pode ser desativado')
  }
}

function enumValue<T extends string>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: string | null): T | null {
  if (value === null) return null
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function roleName(reference: RhReference, roleId: string): string {
  return reference.roles.find((role) => role.id === roleId)?.name ?? 'Perfil'
}

function toMember(row: StaffRow, reference: RhReference, salaryVisible: boolean): StaffMember {
  return {
    id: row.id,
    badgeCode: row.badge_code,
    fullName: row.full_name,
    taxId: row.tax_id,
    socialSecurityId: row.social_security_id,
    phone: row.phone,
    email: row.email,
    jobTitle: row.job_title,
    contractType: enumValue(contractTypeSchema, row.contract_type),
    hiredOn: row.hired_on,
    terminatedOn: row.terminated_on,
    terminationReason: row.termination_reason,
    active: row.active === true,
    defaultShift: enumValue(shiftCodeSchema, row.default_shift),
    dailyShiftMinutes: Number(row.daily_shift_minutes),
    vacationLeft: Number(row.vacation_left),
    vacationPrevious: Number(row.vacation_previous),
    baseSalaryCents: salaryVisible ? centsFromDb(row.base_salary_cents) : null,
    roleId: row.role_id,
    roleName: roleName(reference, row.role_id),
    username: row.username,
    activeSessions: Number(row.active_sessions),
  }
}

function staffAudit(row: StaffRow) {
  return {
    badgeCode: row.badge_code,
    fullName: row.full_name,
    roleId: row.role_id,
    active: row.active === true,
    vacationLeft: Number(row.vacation_left),
    vacationPrevious: Number(row.vacation_previous),
    baseSalaryCents: centsFromDb(row.base_salary_cents),
    dailyShiftMinutes: Number(row.daily_shift_minutes),
  }
}

async function loadStaff(facilityId: string, salaryVisible: boolean): Promise<StaffBoard> {
  const [rows, reference] = await Promise.all([listStaffRows(facilityId), readRhReference({ facilityId })])
  return {
    staff: rows.map((row) => toMember(row, reference, salaryVisible)),
    roles: reference.roles.map((role) => ({ id: role.id, name: role.name })),
    salaryVisible,
  }
}

export async function listStaffForTenant(ctx: TenantContext): Promise<StaffBoard> {
  return loadStaff(requireFacilityId(ctx), false)
}

export async function readDayScaleForTenant(ctx: TenantContext, workDate: string): Promise<DayScaleEntry[]> {
  // ADR-0002: leitura diária da escala isolada pelo lar do contexto.
  const facilityId = requireFacilityId(ctx)
  const day = assertIsoDate(workDate)
  const cells = await listCellsBetween(facilityId, day, day)
  const entries: DayScaleEntry[] = []
  for (const row of cells) {
    const code = enumValue(cellCodeSchema, row.cell_code)
    if (code) entries.push({ staffId: row.staff_id, cellCode: code })
  }
  return entries
}

export async function listStaff(token: string | null): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.view')
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  return loadStaff(principal.facilityId, salaryVisible)
}

function writeFrom(input: {
  roleId: string
  badgeCode: string
  fullName: string
  taxId: string
  socialSecurityId: string
  phone: string
  email: string
  jobTitle: string
  contractType: ContractType | null
  hiredOn: string
  defaultShift: ShiftCode | null
  dailyShiftMinutes: number
  vacationLeft: number
  vacationPrevious: number
  baseSalaryCents: number | null
}): StaffWrite {
  return {
    roleId: input.roleId,
    badgeCode: input.badgeCode.trim(),
    fullName: input.fullName.trim(),
    taxId: blankToNull(input.taxId),
    socialSecurityId: blankToNull(input.socialSecurityId),
    phone: blankToNull(input.phone),
    email: assertEmail(input.email),
    jobTitle: blankToNull(input.jobTitle),
    contractType: input.contractType,
    hiredOn: assertIsoDate(input.hiredOn),
    defaultShift: input.defaultShift,
    dailyShiftMinutes: input.dailyShiftMinutes,
    vacationLeft: input.vacationLeft,
    vacationPrevious: input.vacationPrevious,
    baseSalaryCents: input.baseSalaryCents,
  }
}

async function syncLogin(tx: Transaction, facilityId: string, staffId: string, username: string): Promise<void> {
  const existing = await lockLogin(tx, facilityId, staffId)
  const next = username.trim()
  if (!next) return
  assertUsername(next)
  if (!existing) {
    await insertLogin(tx, facilityId, staffId, next)
    return
  }
  if (existing.username !== next) await updateLoginUsername(tx, facilityId, staffId, next)
}

export async function saveStaff(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(saveStaffSchema, input)
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  if (!salaryVisible && data.baseSalaryCents !== null) throw new HttpError(403, 'permissão recusada')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  if (!reference.roles.some((role) => role.id === data.roleId)) throw new HttpError(400, 'perfil não encontrado')
  const write = writeFrom(data)
  try {
    await withTransaction(async (tx) => {
      const current = data.id ? await lockStaff(tx, principal.facilityId, data.id) : null
      if (data.id && !current) throw new HttpError(400, 'colaborador não encontrado')
      const salary = salaryVisible ? data.baseSalaryCents : centsFromDb(current?.base_salary_cents ?? null)
      const savedWrite = { ...write, baseSalaryCents: salary }
      const adminIds = reference.roles.filter((role) => role.admin).map((role) => role.id)
      if (current?.active) {
        const activeAdmins = await countActiveWithRoles(tx, principal.facilityId, adminIds)
        guardLastAdmin({
          activeAdminCount: activeAdmins,
          targetIsActiveAdmin: adminIds.includes(current.role_id),
          willRemainActiveAdmin: adminIds.includes(data.roleId),
        })
      }
      const staffId = current
        ? (await updateStaff(tx, principal.facilityId, current.id, savedWrite), current.id)
        : await insertStaff(tx, principal.facilityId, savedWrite)
      await syncLogin(tx, principal.facilityId, staffId, data.username)
      const after = await lockStaff(tx, principal.facilityId, staffId)
      if (!after) throw new HttpError(400, 'colaborador não encontrado')
      // ADR-0004: a ficha, o acesso e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: current ? 'staff.update' : 'staff.admit',
        entityType: 'staff',
        entityId: staffId,
        before: current ? staffAudit(current) : null,
        after: staffAudit(after),
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStaff(principal.facilityId, salaryVisible)
}

export async function deactivateStaff(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(deactivateStaffSchema, input)
  if (data.staffId === principal.staffId) throw new HttpError(400, 'não pode desativar a própria conta')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  try {
    await withTransaction(async (tx) => {
      const current = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!current || !current.active) throw new HttpError(400, 'colaborador não encontrado')
      const adminIds = reference.roles.filter((role) => role.admin).map((role) => role.id)
      const activeAdmins = await countActiveWithRoles(tx, principal.facilityId, adminIds)
      guardLastAdmin({
        activeAdminCount: activeAdmins,
        targetIsActiveAdmin: adminIds.includes(current.role_id),
        willRemainActiveAdmin: false,
      })
      const saved = await deactivateStaffRow(tx, principal.facilityId, current.id, assertIsoDate(data.terminatedOn), data.reason.trim())
      if (!saved) throw new HttpError(400, 'colaborador não encontrado')
      // ADR-0003: desativar revoga as sessões ativas do colaborador.
      const revoked = await revokeActiveSessions(tx, principal.facilityId, current.id)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'staff.deactivate',
        entityType: 'staff',
        entityId: current.id,
        reason: data.reason.trim(),
        before: { active: true },
        after: { active: false, terminatedOn: data.terminatedOn, revokedSessions: revoked },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStaff(principal.facilityId, salaryVisible)
}

function toCell(row: CellRow): ScaleBoard['cells'][number] {
  const code = enumValue(cellCodeSchema, row.cell_code)
  if (!code) throw new HttpError(400, 'dados inválidos')
  return {
    staffId: row.staff_id,
    staffName: row.staff_name,
    workDate: row.work_date,
    cellCode: code,
    rectified: row.is_rectified === true,
  }
}

function toSwap(row: SwapRow): ShiftSwapView {
  const status = enumValue(swapStatusSchema, row.status)
  if (!status) throw new HttpError(400, 'dados inválidos')
  return {
    id: row.id,
    proposerId: row.proposer_id,
    proposerName: row.proposer_name,
    colleagueId: row.colleague_id,
    colleagueName: row.colleague_name,
    workDate: row.work_date,
    status,
  }
}

async function loadHome(token: string | null): Promise<HomeHeading | null> {
  try {
    const identity = await readFacilityIdentity(token)
    return { name: identity.name, taxId: identity.taxId, logoUrl: identity.logo?.url ?? null }
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) return null
    throw error
  }
}

function closedDatesIn(periods: Array<{ period_start: string; period_end: string }>, start: string, end: string): string[] {
  const dates = new Set<string>()
  for (const period of periods) {
    for (const day of overlapDays(period.period_start, period.period_end, start, end)) dates.add(day)
  }
  return [...dates]
}

async function hasPermission(token: string | null, permission: Permission): Promise<boolean> {
  try {
    await authorize(token, permission)
    return true
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return false
    throw error
  }
}

async function loadScale(
  token: string | null,
  facilityId: string,
  viewerStaffId: string,
  year: number,
  month: number,
): Promise<ScaleBoard> {
  const bounds = monthBounds(year, month)
  const viewAllSwaps = await hasPermission(token, 'rh.swap.view_all')
  const [rows, monthRow, cells, swaps, reference, periods, home] = await Promise.all([
    listStaffRows(facilityId),
    readScaleMonth(facilityId, year, month),
    listCellsBetween(facilityId, bounds.start, bounds.end),
    listSwapsBetween(facilityId, bounds.start, bounds.end, { staffId: viewerStaffId, viewAll: viewAllSwaps }),
    readRhReference({ facilityId }),
    listClosedPeriods(facilityId, bounds.start, bounds.end),
    loadHome(token),
  ])
  const involved = new Set(cells.map((cell) => cell.staff_id))
  const anchor = payrollRefForDate(bounds.start, reference.payrollCutoffDay)
  const window = computePayrollWindow(anchor.refYear, anchor.refMonth, reference.payrollCutoffDay)
  const status = enumValue<ScaleStatus>({ safeParse: (value) => (value === 'publicado' || value === 'rascunho' ? { success: true, data: value } : { success: false }) }, monthRow?.status ?? 'rascunho')
  return {
    year,
    month,
    status: status ?? 'rascunho',
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
    retroactiveDays: reference.scaleRetroactiveDays,
    closedDates: closedDatesIn(periods, bounds.start, bounds.end),
    home,
    staff: rows
      .filter((row) => row.active === true || involved.has(row.id))
      .map((row) => {
        const role = reference.roles.find((item) => item.id === row.role_id)
        return {
          id: row.id,
          fullName: row.full_name,
          active: row.active === true,
          defaultShift: enumValue(shiftCodeSchema, row.default_shift),
          jobTitle: row.job_title,
          roleName: role?.name ?? '',
          isCaregiver: role?.caregiver === true,
        }
      }),
    cells: cells.map(toCell),
    swaps: swaps.map(toSwap),
  }
}

export async function readScale(token: string | null, input: unknown): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.scale.view')
  const data = parseInput(scaleLookupSchema, input)
  return loadScale(token, principal.facilityId, principal.staffId, data.year, data.month)
}

async function preparePastEdit(token: string | null, reference: RhReference, workDate: string): Promise<void> {
  const today = todayLisbon()
  if (workDate < today && daysBetween(workDate, today) > reference.scaleRetroactiveDays) {
    await authorize(token, 'rh.scale.edit_past')
  }
}

function openLayer(reference: RhReference, workDate: string, closed: boolean): ScaleLayer {
  const layer = scaleEditLayer({
    workDate,
    today: todayLisbon(),
    retroactiveDays: reference.scaleRetroactiveDays,
    cycleClosed: closed,
  })
  if (layer === 'closed') throw new HttpError(400, 'a folha deste dia já está fechada')
  return layer
}

export async function editScaleCell(token: string | null, input: unknown): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.scale.manage')
  const data = parseInput(editScaleCellSchema, input)
  const bounds = monthBounds(data.year, data.month)
  if (data.workDate < bounds.start || data.workDate > bounds.end) throw new HttpError(400, 'a data está fora do mês')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  await preparePastEdit(token, reference, data.workDate)
  try {
    await withTransaction(async (tx) => {
      const closed = await dateIsClosed(tx, principal.facilityId, data.workDate)
      const layer = openLayer(reference, data.workDate, closed)
      if ((layer === 'recent' || layer === 'rectify') && data.reason.trim().length === 0) {
        throw new HttpError(400, 'indique o motivo')
      }
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      const previous = await lockCell(tx, principal.facilityId, data.staffId, data.workDate)
      // ADR-0004: a edição manual não reescreve férias, ausências nem um turno fora do horário da ficha.
      assertManualCell(enumValue(shiftCodeSchema, staff.default_shift), data.cellCode, previous?.cell_code ?? null)
      if (layer !== 'open') {
        await insertRevision(tx, principal.facilityId, {
          staffId: data.staffId,
          workDate: data.workDate,
          previousCode: previous?.cell_code ?? null,
          newCode: data.cellCode,
          reason: data.reason.trim(),
          changedBy: principal.staffId,
        })
      }
      await upsertCell(tx, principal.facilityId, {
        staffId: data.staffId,
        workDate: data.workDate,
        cellCode: data.cellCode,
        rectified: layer === 'rectify',
        updatedBy: principal.staffId,
      })
      await ensureScaleMonth(tx, principal.facilityId, data.year, data.month)
      // ADR-0004: a célula, a revisão e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'scale.edit',
        entityType: 'scale_cell',
        entityId: data.staffId,
        reason: data.reason.trim() || null,
        before: { workDate: data.workDate, cellCode: previous?.cell_code ?? null },
        after: { workDate: data.workDate, cellCode: data.cellCode, rectified: layer === 'rectify' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadScale(token, principal.facilityId, principal.staffId, data.year, data.month)
}

export async function publishScale(token: string | null, input: unknown): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.scale.manage')
  const data = parseInput(publishScaleSchema, input)
  try {
    await withTransaction(async (tx) => {
      await ensureScaleMonth(tx, principal.facilityId, data.year, data.month)
      const saved = await publishScaleMonth(tx, principal.facilityId, data.year, data.month, principal.staffId)
      if (!saved) throw new HttpError(400, 'mês da escala não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'scale.publish',
        entityType: 'scale_month',
        entityId: principal.facilityId,
        after: { year: data.year, month: data.month, status: 'publicado' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadScale(token, principal.facilityId, principal.staffId, data.year, data.month)
}

async function activePair(tx: Transaction, facilityId: string, proposerId: string, colleagueId: string) {
  if (proposerId === colleagueId) throw new HttpError(400, 'a troca precisa de dois colaboradores')
  const proposer = await lockStaff(tx, facilityId, proposerId)
  const colleague = await lockStaff(tx, facilityId, colleagueId)
  if (!proposer?.active || !colleague?.active) throw new HttpError(400, 'colaborador não encontrado')
  return { proposer, colleague }
}

export async function proposeShiftSwap(token: string | null, input: unknown): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.scale.manage')
  const data = parseInput(proposeSwapSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  await preparePastEdit(token, reference, data.workDate)
  const bounds = monthBounds(Number(data.workDate.slice(0, 4)), Number(data.workDate.slice(5, 7)))
  try {
    await withTransaction(async (tx) => {
      const closed = await dateIsClosed(tx, principal.facilityId, data.workDate)
      openLayer(reference, data.workDate, closed)
      await activePair(tx, principal.facilityId, data.proposerId, data.colleagueId)
      const id = await insertSwap(tx, principal.facilityId, data)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'swap.propose',
        entityType: 'shift_swap',
        entityId: id,
        after: { workDate: data.workDate, proposerId: data.proposerId, colleagueId: data.colleagueId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadScale(token, principal.facilityId, principal.staffId, Number(bounds.start.slice(0, 4)), Number(bounds.start.slice(5, 7)))
}

async function moveSwap(token: string | null, input: unknown, from: SwapStatus, to: SwapStatus, action: string): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.scale.manage')
  const data = parseInput(swapIdSchema, input)
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const swap = await lockSwap(tx, principal.facilityId, data.swapId)
      if (!swap || swap.status !== from) throw new HttpError(400, 'troca não encontrada')
      workDate = swap.work_date
      const saved = await updateSwapStatus(tx, principal.facilityId, swap.id, to, null)
      if (!saved) throw new HttpError(400, 'troca não encontrada')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action,
        entityType: 'shift_swap',
        entityId: swap.id,
        before: { status: from },
        after: { status: to },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const year = Number(workDate.slice(0, 4))
  const month = Number(workDate.slice(5, 7))
  return loadScale(token, principal.facilityId, principal.staffId, year, month)
}

export async function acceptShiftSwap(token: string | null, input: unknown): Promise<ScaleBoard> {
  return moveSwap(token, input, 'proposta', 'aceite', 'swap.accept')
}

export async function refuseShiftSwap(token: string | null, input: unknown): Promise<ScaleBoard> {
  return moveSwap(token, input, 'proposta', 'recusada', 'swap.refuse')
}

export async function confirmShiftSwap(token: string | null, input: unknown): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.swap.confirm')
  const data = parseInput(swapIdSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  let workDate = todayLisbon()
  try {
    const peek = await withTransaction(async (tx) => {
      const swap = await lockSwap(tx, principal.facilityId, data.swapId)
      if (!swap || swap.status !== 'aceite') throw new HttpError(400, 'troca não encontrada')
      return swap.work_date
    })
    workDate = peek
    await preparePastEdit(token, reference, workDate)
    await withTransaction(async (tx) => {
      const swap = await lockSwap(tx, principal.facilityId, data.swapId)
      if (!swap || swap.status !== 'aceite') throw new HttpError(400, 'troca não encontrada')
      const closed = await dateIsClosed(tx, principal.facilityId, swap.work_date)
      const layer = openLayer(reference, swap.work_date, closed)
      const left = await lockCell(tx, principal.facilityId, swap.proposer_id, swap.work_date)
      const right = await lockCell(tx, principal.facilityId, swap.colleague_id, swap.work_date)
      if (!left || !right) throw new HttpError(400, 'a escala dos dois colaboradores tem de existir')
      await upsertCell(tx, principal.facilityId, {
        staffId: swap.proposer_id,
        workDate: swap.work_date,
        cellCode: right.cell_code,
        rectified: layer === 'rectify',
        updatedBy: principal.staffId,
      })
      await upsertCell(tx, principal.facilityId, {
        staffId: swap.colleague_id,
        workDate: swap.work_date,
        cellCode: left.cell_code,
        rectified: layer === 'rectify',
        updatedBy: principal.staffId,
      })
      await insertRevision(tx, principal.facilityId, {
        staffId: swap.proposer_id,
        workDate: swap.work_date,
        previousCode: left.cell_code,
        newCode: right.cell_code,
        reason: 'troca de turno confirmada',
        changedBy: principal.staffId,
      })
      await insertRevision(tx, principal.facilityId, {
        staffId: swap.colleague_id,
        workDate: swap.work_date,
        previousCode: right.cell_code,
        newCode: left.cell_code,
        reason: 'troca de turno confirmada',
        changedBy: principal.staffId,
      })
      const saved = await updateSwapStatus(tx, principal.facilityId, swap.id, 'confirmada', principal.staffId)
      if (!saved) throw new HttpError(400, 'troca não encontrada')
      // ADR-0004: a confirmação reescreve as duas células na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'swap.confirm',
        entityType: 'shift_swap',
        entityId: swap.id,
        before: { proposer: left.cell_code, colleague: right.cell_code },
        after: { proposer: right.cell_code, colleague: left.cell_code, status: 'confirmada' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadScale(token, principal.facilityId, principal.staffId, Number(workDate.slice(0, 4)), Number(workDate.slice(5, 7)))
}

function toVacation(row: VacationRow): VacationView {
  const status = enumValue(vacationStatusSchema, row.status)
  if (!status) throw new HttpError(400, 'dados inválidos')
  return {
    id: row.id,
    staffId: row.staff_id,
    staffName: row.staff_name,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    businessDays: Number(row.business_days),
    status,
    decisionNote: row.decision_note,
  }
}

async function loadVacations(token: string | null, facilityId: string, viewerStaffId: string): Promise<VacationBoard> {
  const viewAllSwaps = await hasPermission(token, 'rh.swap.view_all')
  const [rows, requests, swaps] = await Promise.all([
    listStaffRows(facilityId),
    listVacationRows(facilityId),
    listSwapsForViewer(facilityId, { staffId: viewerStaffId, viewAll: viewAllSwaps }),
  ])
  return {
    requests: requests.map(toVacation),
    swaps: swaps.map(toSwap),
    staff: rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      vacationLeft: Number(row.vacation_left),
      vacationPrevious: Number(row.vacation_previous),
      active: row.active === true,
    })),
  }
}

async function authorizeAny(token: string | null, permissions: readonly Permission[]) {
  let denied: unknown = new HttpError(403, 'permissão recusada')
  for (const permission of permissions) {
    try {
      return await authorize(token, permission)
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 403) throw error
      denied = error
    }
  }
  throw denied
}

export async function readVacations(token: string | null): Promise<VacationBoard> {
  const principal = await authorizeAny(token, ['rh.scale.view', 'rh.vacation.approve', 'rh.swap.view_all', 'rh.swap.confirm'])
  return loadVacations(token, principal.facilityId, principal.staffId)
}

export async function countPendingRhRequests(token: string | null): Promise<number> {
  try {
    const principal = await authorizeAny(token, ['rh.scale.view', 'rh.vacation.approve', 'rh.swap.view_all', 'rh.swap.confirm'])
    const viewAllSwaps = await hasPermission(token, 'rh.swap.view_all')
    const [requests, swaps] = await Promise.all([
      listVacationRows(principal.facilityId),
      listSwapsForViewer(principal.facilityId, { staffId: principal.staffId, viewAll: viewAllSwaps }),
    ])
    const pendingVacations = requests.filter((row) => row.status === 'pedido').length
    const pendingSwaps = swaps.filter((row) => row.status === 'proposta' || row.status === 'aceite').length
    return pendingVacations + pendingSwaps
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) return 0
    throw error
  }
}

function holidayDates(reference: RhReference): string[] {
  return reference.holidays.map((holiday) => holiday.date)
}

async function markFer(tx: Transaction, facilityId: string, staffId: string, actorId: string, days: readonly string[]) {
  for (const day of days) {
    if (await dateIsClosed(tx, facilityId, day)) throw new HttpError(400, 'a folha deste dia já está fechada')
    const current = await lockCell(tx, facilityId, staffId, day)
    if (current?.cell_code === 'FER') continue
    await insertRevision(tx, facilityId, {
      staffId,
      workDate: day,
      previousCode: current?.cell_code ?? null,
      newCode: 'FER',
      reason: 'férias aprovadas',
      changedBy: actorId,
    })
    await upsertCell(tx, facilityId, { staffId, workDate: day, cellCode: 'FER', rectified: false, updatedBy: actorId })
  }
}

async function clearFer(tx: Transaction, facilityId: string, staffId: string, actorId: string, days: readonly string[]) {
  for (const day of days) {
    const current = await lockCell(tx, facilityId, staffId, day)
    if (current?.cell_code !== 'FER') continue
    const previous = await latestVacationPrevious(tx, facilityId, staffId, day)
    if (previous) {
      await upsertCell(tx, facilityId, { staffId, workDate: day, cellCode: previous, rectified: false, updatedBy: actorId })
    } else {
      await deleteFerCell(tx, facilityId, staffId, day)
    }
  }
}

export async function requestVacation(token: string | null, input: unknown): Promise<VacationBoard> {
  const principal = await authorize(token, 'rh.vacation.approve')
  const data = parseInput(requestVacationSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const days = businessDays(data.startsOn, data.endsOn, holidayDates(reference))
  assertFutureDays(days, todayLisbon())
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      const id = await insertVacation(tx, principal.facilityId, {
        staffId: data.staffId,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        businessDays: days.length,
      })
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'vacation.request',
        entityType: 'vacation_request',
        entityId: id,
        after: { staffId: data.staffId, startsOn: data.startsOn, endsOn: data.endsOn, businessDays: days.length },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVacations(token, principal.facilityId, principal.staffId)
}

export async function approveVacation(token: string | null, input: unknown): Promise<VacationBoard> {
  const principal = await authorize(token, 'rh.vacation.approve')
  const data = parseInput(vacationDecisionSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  try {
    await withTransaction(async (tx) => {
      const request = await lockVacation(tx, principal.facilityId, data.requestId)
      if (!request || request.status !== 'pedido') throw new HttpError(400, 'pedido não encontrado')
      const days = businessDays(request.starts_on, request.ends_on, holidayDates(reference))
      assertFutureDays(days, todayLisbon())
      if (await hasApprovedOverlap(tx, principal.facilityId, request.staff_id, request.starts_on, request.ends_on, request.id)) {
        throw new HttpError(400, 'já existem férias aprovadas nestas datas')
      }
      const staff = await lockStaff(tx, principal.facilityId, request.staff_id)
      if (!staff?.active) throw new HttpError(400, 'colaborador não encontrado')
      const split = deductVacation(Number(staff.vacation_previous), Number(staff.vacation_left), days.length)
      const balance = await updateVacationBalance(tx, principal.facilityId, staff.id, split.previous, split.current)
      if (!balance) throw new HttpError(400, 'colaborador não encontrado')
      await markFer(tx, principal.facilityId, staff.id, principal.staffId, days)
      const saved = await updateVacation(tx, principal.facilityId, request.id, {
        startsOn: request.starts_on,
        endsOn: request.ends_on,
        businessDays: days.length,
        deductedPrev: split.deductedPrev,
        deductedCurr: split.deductedCurr,
        status: 'aprovado',
        decidedBy: principal.staffId,
        note: blankToNull(data.note),
      })
      if (!saved) throw new HttpError(400, 'pedido não encontrado')
      // ADR-0004: a aprovação desconta o saldo, marca a escala e audita na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'vacation.approve',
        entityType: 'vacation_request',
        entityId: request.id,
        before: { status: 'pedido', vacationPrevious: Number(staff.vacation_previous), vacationLeft: Number(staff.vacation_left) },
        after: { status: 'aprovado', vacationPrevious: split.previous, vacationLeft: split.current, days },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVacations(token, principal.facilityId, principal.staffId)
}

export async function refuseVacation(token: string | null, input: unknown): Promise<VacationBoard> {
  const principal = await authorize(token, 'rh.vacation.approve')
  const data = parseInput(vacationDecisionSchema, input)
  if (!data.note.trim()) throw new HttpError(400, 'indique o motivo')
  try {
    await withTransaction(async (tx) => {
      const request = await lockVacation(tx, principal.facilityId, data.requestId)
      if (!request || request.status !== 'pedido') throw new HttpError(400, 'pedido não encontrado')
      const saved = await updateVacation(tx, principal.facilityId, request.id, {
        startsOn: request.starts_on,
        endsOn: request.ends_on,
        businessDays: Number(request.business_days),
        deductedPrev: 0,
        deductedCurr: 0,
        status: 'recusado',
        decidedBy: principal.staffId,
        note: data.note.trim(),
      })
      if (!saved) throw new HttpError(400, 'pedido não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'vacation.refuse',
        entityType: 'vacation_request',
        entityId: request.id,
        reason: data.note.trim(),
        before: { status: 'pedido' },
        after: { status: 'recusado' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVacations(token, principal.facilityId, principal.staffId)
}

export async function cancelVacation(token: string | null, input: unknown): Promise<VacationBoard> {
  const principal = await authorize(token, 'rh.vacation.approve')
  const data = parseInput(vacationDecisionSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  try {
    await withTransaction(async (tx) => {
      const request = await lockVacation(tx, principal.facilityId, data.requestId)
      if (!request || (request.status !== 'pedido' && request.status !== 'aprovado')) {
        throw new HttpError(400, 'pedido não encontrado')
      }
      if (request.status === 'aprovado') {
        const days = businessDays(request.starts_on, request.ends_on, holidayDates(reference))
        assertFutureDays(days, todayLisbon())
        const staff = await lockStaff(tx, principal.facilityId, request.staff_id)
        if (!staff) throw new HttpError(400, 'colaborador não encontrado')
        const restored = restoreVacation(
          Number(staff.vacation_previous),
          Number(staff.vacation_left),
          Number(request.deducted_prev),
          Number(request.deducted_curr),
        )
        await updateVacationBalance(tx, principal.facilityId, staff.id, restored.previous, restored.current)
        await clearFer(tx, principal.facilityId, staff.id, principal.staffId, days)
      }
      const saved = await updateVacation(tx, principal.facilityId, request.id, {
        startsOn: request.starts_on,
        endsOn: request.ends_on,
        businessDays: Number(request.business_days),
        deductedPrev: 0,
        deductedCurr: 0,
        status: 'cancelado',
        decidedBy: principal.staffId,
        note: blankToNull(data.note),
      })
      if (!saved) throw new HttpError(400, 'pedido não encontrado')
      // ADR-0004: cancelar férias futuras devolve o saldo e limpa a escala.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'vacation.cancel',
        entityType: 'vacation_request',
        entityId: request.id,
        before: { status: request.status },
        after: { status: 'cancelado' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVacations(token, principal.facilityId, principal.staffId)
}

export async function rescheduleVacation(token: string | null, input: unknown): Promise<VacationBoard> {
  const principal = await authorize(token, 'rh.vacation.approve')
  const data = parseInput(rescheduleVacationSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const nextDays = businessDays(data.startsOn, data.endsOn, holidayDates(reference))
  assertFutureDays(nextDays, todayLisbon())
  try {
    await withTransaction(async (tx) => {
      const request = await lockVacation(tx, principal.facilityId, data.requestId)
      if (!request || request.status !== 'aprovado') throw new HttpError(400, 'pedido não encontrado')
      const previousDays = businessDays(request.starts_on, request.ends_on, holidayDates(reference))
      assertFutureDays(previousDays, todayLisbon())
      if (await hasApprovedOverlap(tx, principal.facilityId, request.staff_id, data.startsOn, data.endsOn, request.id)) {
        throw new HttpError(400, 'já existem férias aprovadas nestas datas')
      }
      const staff = await lockStaff(tx, principal.facilityId, request.staff_id)
      if (!staff) throw new HttpError(400, 'colaborador não encontrado')
      const restored = restoreVacation(
        Number(staff.vacation_previous),
        Number(staff.vacation_left),
        Number(request.deducted_prev),
        Number(request.deducted_curr),
      )
      const split = deductVacation(restored.previous, restored.current, nextDays.length)
      await updateVacationBalance(tx, principal.facilityId, staff.id, split.previous, split.current)
      await clearFer(tx, principal.facilityId, staff.id, principal.staffId, previousDays)
      await markFer(tx, principal.facilityId, staff.id, principal.staffId, nextDays)
      const saved = await updateVacation(tx, principal.facilityId, request.id, {
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        businessDays: nextDays.length,
        deductedPrev: split.deductedPrev,
        deductedCurr: split.deductedCurr,
        status: 'aprovado',
        decidedBy: principal.staffId,
        note: blankToNull('remarcação'),
      })
      if (!saved) throw new HttpError(400, 'pedido não encontrado')
      // ADR-0004: remarcar recalcula o saldo e a escala na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'vacation.reschedule',
        entityType: 'vacation_request',
        entityId: request.id,
        before: { startsOn: request.starts_on, endsOn: request.ends_on },
        after: { startsOn: data.startsOn, endsOn: data.endsOn, businessDays: nextDays.length },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVacations(token, principal.facilityId, principal.staffId)
}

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
    lines: lines.map((line) => ({
      staffName: line.staff_name,
      daysWorked: Number(line.days_worked),
      normalMinutes: Number(line.normal_minutes),
      nightMinutes: Number(line.night_minutes),
      sundayHolidayMinutes: Number(line.sunday_holiday_minutes),
      approvedOvertimeMin: Number(line.approved_overtime_min),
      vacationDays: Number(line.vacation_days),
      justifiedAbsenceDays: Number(line.justified_absence_days),
      unjustifiedAbsenceDays: Number(line.unjustified_absence_days),
      estimatedCostCents: salaryVisible ? centsFromDb(line.estimated_cost_cents) : null,
    })),
  }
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
  const [staff, records, overtime, absences, cells, closing, home] = await Promise.all([
    listStaffRows(facilityId),
    listAttendanceBetween(facilityId, window.periodStart, window.periodEnd),
    listOvertimeBetween(facilityId, window.periodStart, window.periodEnd),
    listAbsencesBetween(facilityId, window.periodStart, window.periodEnd),
    listCellsBetween(facilityId, window.periodStart, window.periodEnd),
    readClosing(facilityId, refYear, refMonth),
    loadHome(token),
  ])
  const lines = closing ? await listClosingLines(facilityId, closing.id) : []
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
    divergences: closing?.status === 'fechado' ? [] : divergencesOf(records, overtime, cells, absences, todayLisbon()),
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
      if (pending > 0) throw new HttpError(400, 'existem horas extra por aprovar')
      if (open > 0) throw new HttpError(400, 'existe presença em aberto')
      if (pendingApprovals > 0) throw new HttpError(400, 'existem registos de presença por aprovar pelo RH')
      const pendingAbsences = await countPendingAbsences(tx, principal.facilityId, window.periodStart, window.periodEnd)
      if (pendingAbsences > 0) throw new HttpError(400, 'existem baixas por aprovar')
      if (missing > 0) throw new HttpError(400, 'existe turno sem presença')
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
      const people = new Map<string, MinuteBucket>()
      const salaries = new Map<string, number | null>()
      const durationByStaff = new Map(staff.map((row) => [row.id, Number(row.daily_shift_minutes)]))
      const cellByDay = new Map(scaleCells.map((row) => [`${row.staff_id}|${row.work_date}`, row.cell_code]))
      let plannedTotal = 0
      for (const row of staff) {
        salaries.set(row.id, centsFromDb(row.base_salary_cents))
        if (row.active === true) bucketFor(people, row.id)
      }
      for (const row of records) {
        if (!row.clock_out) continue
        plannedTotal += plannedMinutes(
          cellByDay.get(`${row.staff_id}|${row.work_date}`) ?? null,
          durationByStaff.get(row.staff_id) ?? 480,
        )
        const worked = classifyWorkedMinutes({
          clockIn: row.clock_in,
          clockOut: row.clock_out,
          breakMinutes: Number(row.break_minutes),
          nightStart: reference.nightShiftStart,
          nightEnd: reference.nightShiftEnd,
          holidays: holidayDates(reference),
        })
        const item = bucketFor(people, row.staff_id)
        item.days.add(row.work_date)
        item.normal += worked.normal
        item.night += worked.night
        item.sunday += worked.sundayHoliday
      }
      for (const row of overtime) {
        if (row.status !== 'aprovada' && row.status !== 'aprovada_parcial') continue
        bucketFor(people, row.staff_id).approvedOt += Number(row.approved_minutes ?? 0)
      }
      for (const row of vacations) {
        if (row.status !== 'aprovado') continue
        const days = businessInPeriod(row.starts_on, row.ends_on, window.periodStart, window.periodEnd, holidayDates(reference))
        if (days.length > 0) bucketFor(people, row.staff_id).vacation += days.length
      }
      for (const row of absences) {
        const days = businessInPeriod(row.starts_on, row.ends_on, window.periodStart, window.periodEnd, holidayDates(reference))
        const item = bucketFor(people, row.staff_id)
        if (row.kind === 'falta_injustificada') item.unjustified += days.length
        else item.justified += days.length
      }
      for (const row of adjustments) {
        const item = bucketFor(people, row.staff_id)
        const delta = Number(row.delta_minutes)
        if (row.kind === 'falta') item.unjustified += 1
        if (row.kind === 'normal') item.normal = Math.max(0, item.normal + delta)
        if (row.kind === 'noturno') item.night = Math.max(0, item.night + delta)
        if (row.kind === 'extra') item.approvedOt = Math.max(0, item.approvedOt + delta)
        if (row.kind === 'feriado') item.sunday = Math.max(0, item.sunday + delta)
      }
      const lines = [...people.values()].map((item) => {
        const paid = item.normal + item.night + item.sunday + (reference.overtimeDestination === 'payment' ? item.approvedOt : 0)
        return {
          staffId: item.staffId,
          daysWorked: item.days.size,
          normalMinutes: item.normal,
          nightMinutes: item.night,
          sundayHolidayMinutes: item.sunday,
          approvedOvertimeMin: item.approvedOt,
          vacationDays: item.vacation,
          justifiedAbsenceDays: item.justified,
          unjustifiedAbsenceDays: item.unjustified,
          estimatedCostCents: estimateCostCents(salaries.get(item.staffId) ?? null, paid),
        }
      })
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

function assertActor(staffId: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(staffId)) {
    throw new HttpError(400, 'dados inválidos')
  }
}

function clockIso(value: Date | string | null): string | null {
  if (value === null) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'dados inválidos')
  return date.toISOString()
}

async function ownDesk(facilityId: string, staffId: string, year: number, month: number): Promise<OwnDesk> {
  const bounds = monthBounds(year, month)
  const [staffRows, cells, vacations, swaps, attendance, pinDefined, absences, overtime, reference] = await Promise.all([
    listStaffRows(facilityId),
    listCellsBetween(facilityId, bounds.start, bounds.end),
    listVacationRows(facilityId),
    listSwapsForViewer(facilityId, { staffId, viewAll: false }),
    listAttendanceBetween(facilityId, bounds.start, bounds.end),
    readPinDefined(facilityId, staffId),
    listAbsencesBetween(facilityId, bounds.start, bounds.end),
    listOvertimeBetween(facilityId, bounds.start, bounds.end),
    readRhReference({ facilityId }),
  ])
  const staff = staffRows.find((row) => row.id === staffId)
  if (!staff || staff.active !== true) throw new HttpError(403, 'permissão recusada')
  return {
    staffId,
    year,
    month,
    vacationLeft: Number(staff.vacation_left),
    vacationPrevious: Number(staff.vacation_previous),
    pinDefined,
    shifts: cells
      .filter((row) => row.staff_id === staffId)
      .map((row) => {
        const code = cellCodeSchema.safeParse(row.cell_code)
        if (!code.success) throw new HttpError(400, 'dados inválidos')
        return { workDate: row.work_date, cellCode: code.data }
      }),
    vacations: vacations
      .filter((row) => row.staff_id === staffId)
      .map((row) => {
        const status = vacationStatusSchema.safeParse(row.status)
        if (!status.success) throw new HttpError(400, 'dados inválidos')
        return {
          startsOn: row.starts_on,
          endsOn: row.ends_on,
          businessDays: Number(row.business_days),
          status: status.data,
        }
      }),
    swaps: swaps.map(toSwap),
    colleagues: staffRows
      .filter((row) => row.active === true && row.id !== staffId)
      .map((row) => ({ id: row.id, fullName: row.full_name })),
    attendance: attendance
      .filter((row) => row.staff_id === staffId)
      .map((row) => ({
        workDate: row.work_date,
        clockIn: clockIso(row.clock_in) ?? '',
        clockOut: clockIso(row.clock_out),
        source: row.source,
      })),
    absences: absences
      .filter((row) => row.staff_id === staffId)
      .map((row) => ({
        startsOn: row.starts_on,
        endsOn: row.ends_on,
        kind: (row.kind === 'baixa_medica' || row.kind === 'falta_justificada' || row.kind === 'falta_injustificada' || row.kind === 'licenca') ? row.kind : 'licenca',
        status: row.status === 'pendente' || row.status === 'aprovada' || row.status === 'recusada' ? row.status : 'aprovada',
      })),
    extraDates: overtime
      .filter((row) => row.staff_id === staffId && row.status === 'pendente_aprovacao')
      .map((row) => row.work_date),
    holidays: reference.holidays,
  }
}

async function markOpenAbsence(tx: Transaction, facilityId: string, staffId: string, actorId: string, days: string[]): Promise<void> {
  for (const day of days) {
    if (await dateIsClosed(tx, facilityId, day)) continue
    const current = await lockCell(tx, facilityId, staffId, day)
    if (current?.cell_code === 'FER') continue
    await upsertCell(tx, facilityId, { staffId, workDate: day, cellCode: 'AUS', rectified: false, updatedBy: actorId })
  }
}

export async function submitOwnAbsence(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  const facilityId = requireFacilityId(ctx)
  assertActor(ctx.staffId)
  const data = parseInput(submitOwnAbsenceSchema, input)
  const days = eachDate(data.startsOn, data.endsOn)
  if (days.length < 1 || days.length > 366) throw new HttpError(400, 'datas inválidas')
  let attachmentId: string | null = null
  if (data.attachmentBase64 && data.attachmentMime && data.attachmentName) {
    const stored = await storeOwnedDocument(
      { facilityId, actorStaffId: ctx.staffId },
      {
        originalName: data.attachmentName,
        mimeType: data.attachmentMime,
        contentBase64: data.attachmentBase64,
        ownerId: ctx.staffId,
        entityType: 'staff',
      },
    )
    attachmentId = stored.attachmentId
  }
  const today = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, facilityId, ctx.staffId)
      if (!staff?.active) throw new HttpError(403, 'permissão recusada')
      const id = await insertAbsence(tx, facilityId, {
        staffId: ctx.staffId,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        kind: data.kind,
        notes: blankToNull(data.notes),
        recordedBy: ctx.staffId,
        status: 'pendente',
        attachmentId,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action: 'absence.submit',
        entityType: 'staff_absence',
        entityId: id,
        after: { startsOn: data.startsOn, endsOn: data.endsOn, kind: data.kind, status: 'pendente' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return ownDesk(facilityId, ctx.staffId, Number(today.slice(0, 4)), Number(today.slice(5, 7)))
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

export async function listPdaCaregivers(ctx: TenantContext): Promise<PdaCaregiver[]> {
  // ADR-0002: a lista do quiosque fica no lar do aparelho autorizado.
  // ADR-0006: só nome e crachá. O PIN não se percorre.
  const facilityId = requireFacilityId(ctx)
  const rows = await listActivePinRows(facilityId)
  const now = Date.now()
  return rows.map((row) => {
    const until = row.locked_until ? new Date(row.locked_until) : null
    const locked = until !== null && !Number.isNaN(until.getTime()) && until.getTime() > now
    return {
      id: row.id,
      fullName: row.full_name,
      badgeCode: row.badge_code,
      pinDefined: row.pin_defined === true,
      lockedUntil: locked && until ? until.toISOString() : null,
    }
  })
}

export async function checkPdaPin(ctx: TenantContext, input: unknown): Promise<PinCheck> {
  // ADR-0006: o PIN compara-se só com o colaborador já escolhido. O bloqueio fica nele.
  const facilityId = requireFacilityId(ctx)
  const data = parseInput(checkPinSchema, input)
  try {
    return await withTransaction(async (tx) => {
      const row = await lockPin(tx, facilityId, data.staffId)
      if (!row || row.active !== true) throw new HttpError(400, 'colaborador não encontrado')
      const lockedUntil = row.pda_pin_locked_until ? new Date(row.pda_pin_locked_until) : null
      if (lockedUntil && !Number.isNaN(lockedUntil.getTime()) && lockedUntil.getTime() > Date.now()) {
        return { ok: false, lockedUntil: lockedUntil.toISOString(), reason: 'locked' }
      }
      if (!row.pda_pin_hash || !row.pda_pin_salt) {
        return { ok: false, lockedUntil: null, reason: 'missing' }
      }
      const matches = await verifyPdaPinSecret(data.pin, row.pda_pin_hash, row.pda_pin_salt)
      if (!matches) {
        const fails = Number(row.pda_pin_fails) + 1
        const until = nextPdaPinLock(fails)
        const saved = await writePinFailure(tx, facilityId, row.id, fails, until)
        if (!saved) throw new HttpError(400, 'colaborador não encontrado')
        await writeAudit(tx, {
          facilityId,
          actorStaffId: row.id,
          action: 'pda.pin.reject',
          entityType: 'staff',
          entityId: row.id,
          after: { fails, locked: until !== null },
        })
        return { ok: false, lockedUntil: until ? until.toISOString() : null, reason: 'rejected' }
      }
      const cleared = await clearPinFailure(tx, facilityId, row.id)
      if (!cleared) throw new HttpError(400, 'colaborador não encontrado')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: row.id,
        action: 'pda.pin.accept',
        entityType: 'staff',
        entityId: row.id,
        after: { fails: 0 },
      })
      return { ok: true }
    })
  } catch (error) {
    rethrow(error)
  }
}

export async function readOwnDesk(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  // ADR-0002: a página pessoal lê só o colaborador da sessão, neste lar.
  const facilityId = requireFacilityId(ctx)
  assertActor(ctx.staffId)
  const data = parseInput(ownDeskSchema, input)
  return ownDesk(facilityId, ctx.staffId, data.year, data.month)
}

export async function setOwnPdaPin(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  const facilityId = requireFacilityId(ctx)
  assertActor(ctx.staffId)
  const data = parseInput(ownPinSchema, input)
  if (data.pin !== data.confirm) throw new HttpError(400, 'os PIN não coincidem')
  const sealed = await hashPdaPin(data.pin)
  const today = todayLisbon()
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  try {
    await withTransaction(async (tx) => {
      const row = await lockPin(tx, facilityId, ctx.staffId)
      if (!row || row.active !== true) throw new HttpError(403, 'permissão recusada')
      const saved = await writePinSecret(tx, facilityId, ctx.staffId, sealed.hash, sealed.salt)
      if (!saved) throw new HttpError(403, 'permissão recusada')
      // ADR-0004: o PIN e a auditoria gravam-se juntos. O segredo não entra na auditoria.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action: 'pda.pin.set',
        entityType: 'staff',
        entityId: ctx.staffId,
        after: { pinDefined: true },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return ownDesk(facilityId, ctx.staffId, year, month)
}

export async function requestOwnVacation(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  const facilityId = requireFacilityId(ctx)
  assertActor(ctx.staffId)
  const data = parseInput(ownVacationSchema, input)
  const reference = await readRhReference({ facilityId })
  const days = businessDays(data.startsOn, data.endsOn, reference.holidays.map((holiday) => holiday.date))
  assertFutureDays(days, todayLisbon())
  if (days.length < 1) throw new HttpError(400, 'o pedido não tem dias úteis')
  const today = todayLisbon()
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, facilityId, ctx.staffId)
      if (!staff?.active) throw new HttpError(403, 'permissão recusada')
      const id = await insertVacation(tx, facilityId, {
        staffId: ctx.staffId,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        businessDays: days.length,
      })
      // ADR-0004: o pedido próprio e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action: 'vacation.request.own',
        entityType: 'vacation_request',
        entityId: id,
        after: { startsOn: data.startsOn, endsOn: data.endsOn, businessDays: days.length },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return ownDesk(facilityId, ctx.staffId, year, month)
}

export async function proposeOwnShiftSwap(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  const facilityId = requireFacilityId(ctx)
  assertActor(ctx.staffId)
  const data = parseInput(ownProposeSwapSchema, input)
  const today = todayLisbon()
  if (data.workDate < today) throw new HttpError(400, 'só pode propor trocas a partir de hoje')
  const reference = await readRhReference({ facilityId })
  const year = Number(data.workDate.slice(0, 4))
  const month = Number(data.workDate.slice(5, 7))
  try {
    await withTransaction(async (tx) => {
      const closed = await dateIsClosed(tx, facilityId, data.workDate)
      openLayer(reference, data.workDate, closed)
      await activePair(tx, facilityId, ctx.staffId, data.colleagueId)
      const id = await insertSwap(tx, facilityId, {
        proposerId: ctx.staffId,
        colleagueId: data.colleagueId,
        workDate: data.workDate,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action: 'swap.propose.own',
        entityType: 'shift_swap',
        entityId: id,
        after: { workDate: data.workDate, proposerId: ctx.staffId, colleagueId: data.colleagueId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return ownDesk(facilityId, ctx.staffId, year, month)
}

async function moveOwnShiftSwap(
  ctx: TenantContext & { staffId: string },
  input: unknown,
  to: 'aceite' | 'recusada',
  action: string,
): Promise<OwnDesk> {
  const facilityId = requireFacilityId(ctx)
  assertActor(ctx.staffId)
  const data = parseInput(swapIdSchema, input)
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const swap = await lockSwap(tx, facilityId, data.swapId)
      if (!swap || swap.status !== 'proposta') throw new HttpError(400, 'troca não encontrada')
      if (swap.colleague_id !== ctx.staffId) throw new HttpError(403, 'permissão recusada')
      workDate = swap.work_date
      const saved = await updateSwapStatus(tx, facilityId, swap.id, to, null)
      if (!saved) throw new HttpError(400, 'troca não encontrada')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action,
        entityType: 'shift_swap',
        entityId: swap.id,
        before: { status: 'proposta' },
        after: { status: to },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return ownDesk(facilityId, ctx.staffId, Number(workDate.slice(0, 4)), Number(workDate.slice(5, 7)))
}

export async function acceptOwnShiftSwap(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  return moveOwnShiftSwap(ctx, input, 'aceite', 'swap.accept.own')
}

export async function refuseOwnShiftSwap(ctx: TenantContext & { staffId: string }, input: unknown): Promise<OwnDesk> {
  return moveOwnShiftSwap(ctx, input, 'recusada', 'swap.refuse.own')
}

export type { AttendanceBoard, DayScaleEntry, OwnDesk, PdaCaregiver, PinCheck, ScaleBoard, StaffBoard, TenantAttendanceResult, VacationBoard }
