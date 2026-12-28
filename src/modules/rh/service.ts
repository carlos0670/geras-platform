import { writeAudit } from '../../core/audit/write-audit.ts'
import { assertLastAdminSurvives } from '../../core/auth/last-admin.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readRhReference, storeOwnedDocument, type RhReference } from '../gestao/service.ts'
import { hashPdaPin, verifyPdaPinSecret } from './pin.ts'
import {
  acceptShiftSwap,
  activePair,
  confirmShiftSwap,
  editScaleCell,
  hasPermission,
  openLayer,
  proposeShiftSwap,
  publishScale,
  readScale,
  refuseShiftSwap,
  toSwap,
} from './service-escala.ts'
import {
  countActiveWithRoles,
  dateIsClosed,
  deactivateStaffRow,
  deleteFerCell,
  hasApprovedOverlap,
  insertAbsence,
  insertLogin,
  insertRevision,
  insertStaff,
  insertSwap,
  insertVacation,
  latestVacationPrevious,
  clearPinFailure,
  listAbsencesBetween,
  listActivePinRows,
  listAttendanceBetween,
  listCellsBetween,
  listOvertimeBetween,
  listStaffRows,
  listSwapsForViewer,
  listVacationRows,
  lockPin,
  lockCell,
  lockLogin,
  lockStaff,
  lockSwap,
  lockVacation,
  readPinDefined,
  revokeActiveSessions,
  updateLoginUsername,
  updateStaff,
  updateSwapStatus,
  updateVacation,
  updateVacationBalance,
  upsertCell,
  writePinFailure,
  writePinSecret,
  type StaffRow,
  type StaffWrite,
  type VacationRow,
} from './repo.ts'
import {
  assertEmail,
  assertFutureDays,
  assertIsoDate,
  assertUsername,
  blankToNull,
  businessDays,
  centsFromDb,
  deductVacation,
  eachDate,
  monthBounds,
  nextPdaPinLock,
  restoreVacation,
  todayLisbon,
} from './rules.ts'
import {
  cellCodeSchema,
  contractTypeSchema,
  deactivateStaffSchema,
  submitOwnAbsenceSchema,
  requestVacationSchema,
  rescheduleVacationSchema,
  saveStaffSchema,
  shiftCodeSchema,
  swapIdSchema,
  checkPinSchema,
  ownDeskSchema,
  ownPinSchema,
  ownProposeSwapSchema,
  ownVacationSchema,
  vacationDecisionSchema,
  vacationStatusSchema,
  type AttendanceBoard,
  type ContractType,
  type DayScaleEntry,
  type OwnDesk,
  type PdaCaregiver,
  type PinCheck,
  type ScaleBoard,
  type ShiftCode,
  type StaffBoard,
  type StaffMember,
  type TenantAttendanceResult,
  type VacationBoard,
  type VacationView,
} from './schemas.ts'
import {
  readAttendance,
  recordManualAttendance,
  rectifyAttendance,
  recordAbsence,
  decideOvertime,
  closeTimesheet,
  addTimesheetAdjustment,
  recordAttendanceForTenant,
  reviewAbsence,
  confirmMissedShift,
  approveAttendance,
  readStaffAttendanceSheet,
} from './service-presencas.ts'
import { allowed, authorize, authorizeAny, enumValue, holidayDates, parseInput, rethrow, roleName } from './service-comum.ts'

function guardLastAdmin(input: { activeAdminCount: number; targetIsActiveAdmin: boolean; willRemainActiveAdmin: boolean }) {
  try {
    assertLastAdminSurvives(input)
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : 'o último admin ativo não pode ser desativado')
  }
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
export { acceptShiftSwap, confirmShiftSwap, editScaleCell, proposeShiftSwap, publishScale, readScale, refuseShiftSwap }
export { addTimesheetAdjustment, approveAttendance, closeTimesheet, confirmMissedShift, decideOvertime, readAttendance, readStaffAttendanceSheet, recordAbsence, recordAttendanceForTenant, recordManualAttendance, rectifyAttendance, reviewAbsence }
