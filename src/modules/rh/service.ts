import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readRhReference, storeOwnedDocument } from '../gestao/service.ts'
import { hashPdaPin, verifyPdaPinSecret } from './pin.ts'
import {
  acceptShiftSwap,
  activePair,
  confirmShiftSwap,
  editScaleCell,
  openLayer,
  openSwapTicket,
  proposeShiftSwap,
  publishScale,
  readScale,
  refuseShiftSwap,
  toSwap,
} from './service-escala.ts'
import {
  dateIsClosed,
  insertAbsence,
  insertSwap,
  insertVacation,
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
  lockStaff,
  lockSwap,
  readPinState,
  updateSwapStatus,
  writePinFailure,
  writePinSecret,
} from './repo.ts'
import {
  assertFutureDays,
  assertIsoDate,
  blankToNull,
  businessDays,
  eachDate,
  monthBounds,
  nextPdaPinLock,
  todayLisbon,
} from './rules.ts'
import {
  cellCodeSchema,
  submitOwnAbsenceSchema,
  swapIdSchema,
  checkPinSchema,
  ownDeskSchema,
  replaceDefaultPinSchema,
  ownPinSchema,
  ownProposeSwapSchema,
  ownVacationSchema,
  vacationStatusSchema,
  type AttendanceBoard,
  type DayScaleEntry,
  type OwnDesk,
  type PdaCaregiver,
  type PinCheck,
  type ScaleBoard,
  type StaffBoard,
  type TenantAttendanceResult,
  type VacationBoard,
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
  confirmMissedShiftsBulk,
  reopenTimesheet,
  approveAttendance,
  readStaffAttendanceSheet,
} from './service-presencas.ts'
import { enumValue, parseInput, rethrow } from './service-comum.ts'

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
  const [staffRows, cells, vacations, swaps, attendance, pinState, absences, overtime, reference] = await Promise.all([
    listStaffRows(facilityId),
    listCellsBetween(facilityId, bounds.start, bounds.end),
    listVacationRows(facilityId),
    listSwapsForViewer(facilityId, { staffId, viewAll: false }),
    listAttendanceBetween(facilityId, bounds.start, bounds.end),
    readPinState(facilityId, staffId),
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
    pinDefined: pinState.defined,
    pinMustChange: pinState.mustChange,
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
      pinMustChange: row.pin_must_change === true,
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
        after: { fails: 0, mustChangePin: row.pda_pin_must_change === true },
      })
      // PIN por defeito aceite não abre o registo de cuidados: quem chama
      // tem de obrigar à escolha do PIN próprio antes de criar sessão.
      return { ok: true, mustChangePin: row.pda_pin_must_change === true }
    })
  } catch (error) {
    rethrow(error)
  }
}

/**
 * Primeira entrada com o PIN por defeito: confirma-o (com o mesmo bloqueio
 * de 5 falhas/15 minutos) e grava de imediato o PIN escolhido pelo
 * colaborador. Só serve enquanto o PIN for o por defeito.
 */
export async function replaceDefaultPdaPin(ctx: TenantContext, input: unknown): Promise<PinCheck> {
  const facilityId = requireFacilityId(ctx)
  const data = parseInput(replaceDefaultPinSchema, input)
  if (data.newPin !== data.confirm) throw new HttpError(400, 'os PIN não coincidem')
  const sealed = await hashPdaPin(data.newPin)
  try {
    return await withTransaction(async (tx) => {
      const row = await lockPin(tx, facilityId, data.staffId)
      if (!row || row.active !== true) throw new HttpError(400, 'colaborador não encontrado')
      const lockedUntil = row.pda_pin_locked_until ? new Date(row.pda_pin_locked_until) : null
      if (lockedUntil && !Number.isNaN(lockedUntil.getTime()) && lockedUntil.getTime() > Date.now()) {
        return { ok: false, lockedUntil: lockedUntil.toISOString(), reason: 'locked' as const }
      }
      if (!row.pda_pin_hash || !row.pda_pin_salt) {
        return { ok: false, lockedUntil: null, reason: 'missing' as const }
      }
      if (row.pda_pin_must_change !== true) {
        throw new HttpError(400, 'o PIN já foi escolhido pelo colaborador')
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
        return { ok: false, lockedUntil: until ? until.toISOString() : null, reason: 'rejected' as const }
      }
      const saved = await writePinSecret(tx, facilityId, row.id, sealed.hash, sealed.salt, false)
      if (!saved) throw new HttpError(400, 'colaborador não encontrado')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: row.id,
        action: 'pda.pin.change_default',
        entityType: 'staff',
        entityId: row.id,
        after: { pinDefined: true, mustChangePin: false },
      })
      return { ok: true as const, mustChangePin: false }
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
  const reference = await readRhReference({ facilityId })
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const swap = await lockSwap(tx, facilityId, data.swapId)
      if (!swap || swap.status !== 'proposta') throw new HttpError(400, 'troca não encontrada')
      if (swap.colleague_id !== ctx.staffId) throw new HttpError(403, 'permissão recusada')
      workDate = swap.work_date
      const saved = await updateSwapStatus(tx, facilityId, swap.id, to, null)
      if (!saved) throw new HttpError(400, 'troca não encontrada')
      // O ticket nasce quando o colega aceita (RH + direção técnica; cuidados só com autorização da direção).
      if (to === 'aceite') await openSwapTicket(tx, facilityId, ctx.staffId, swap, reference)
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
export { listStaff, listStaffForTenant, saveStaff, deactivateStaff, issueStaffAccess, resetStaffPdaPin } from './service-colaboradores.ts'
export { addTimesheetAdjustment, approveAttendance, closeTimesheet, confirmMissedShift, confirmMissedShiftsBulk, reopenTimesheet, decideOvertime, readAttendance, readStaffAttendanceSheet, recordAbsence, recordAttendanceForTenant, recordManualAttendance, rectifyAttendance, reviewAbsence }
export { approveVacation, cancelVacation, countPendingRhRequests, readVacations, refuseVacation, requestVacation, rescheduleVacation } from './service-ferias.ts'
