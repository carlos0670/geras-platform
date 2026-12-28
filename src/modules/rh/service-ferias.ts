import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readRhReference } from '../gestao/service.ts'
import { hasPermission, toSwap } from './service-escala.ts'
import {
  dateIsClosed,
  deleteFerCell,
  hasApprovedOverlap,
  insertRevision,
  insertVacation,
  latestVacationPrevious,
  listStaffRows,
  listSwapsForViewer,
  listVacationRows,
  lockCell,
  lockStaff,
  lockVacation,
  updateVacation,
  updateVacationBalance,
  upsertCell,
  type VacationRow,
} from './repo.ts'
import {
  assertFutureDays,
  blankToNull,
  businessDays,
  deductVacation,
  restoreVacation,
  todayLisbon,
} from './rules.ts'
import {
  requestVacationSchema,
  rescheduleVacationSchema,
  vacationDecisionSchema,
  vacationStatusSchema,
  type VacationBoard,
  type VacationView,
} from './schemas.ts'
import {
  authorize,
  authorizeAny,
  enumValue,
  holidayDates,
  parseInput,
  rethrow,
} from './service-comum.ts'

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
