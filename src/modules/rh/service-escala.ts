import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { readFacilityIdentity, readRhReference, type RhReference } from '../gestao/service.ts'
import { closeCoordinationTicketForTenant, createCoordinationTicketForTenant } from '../tickets/service.ts'
import type { TicketSector } from '../tickets/schemas.ts'
import {
  dateIsClosed,
  ensureScaleMonth,
  insertRevision,
  insertSwap,
  listCellsBetween,
  listClosedPeriods,
  linkSwapTicket,
  listStaffRows,
  listSwapsBetween,
  lockCell,
  lockStaff,
  lockSwap,
  publishScaleMonth,
  readScaleMonth,
  updateSwapStatus,
  upsertCell,
  type CellRow,
  type SwapRow,
} from './repo.ts'
import {
  assertManualCell,
  computePayrollWindow,
  daysBetween,
  monthBounds,
  overlapDays,
  payrollRefForDate,
  scaleEditLayer,
  swapSummary,
  swapTicketText,
  todayLisbon,
  type ScaleLayer,
} from './rules.ts'
import {
  cellCodeSchema,
  editScaleCellSchema,
  proposeSwapSchema,
  publishScaleSchema,
  scaleLookupSchema,
  shiftCodeSchema,
  swapIdSchema,
  swapStatusSchema,
  type HomeHeading,
  type ScaleBoard,
  type ScaleStatus,
  type ShiftSwapView,
  type SwapStatus,
} from './schemas.ts'
import { authorize, enumValue, parseInput, rethrow } from './service-comum.ts'

// Escala e trocas de turno (extraído de service.ts; service.ts re-exporta a API pública).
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

export function toSwap(row: SwapRow): ShiftSwapView {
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
    proposerCell: enumValue(cellCodeSchema, row.proposer_cell),
    colleagueCell: enumValue(cellCodeSchema, row.colleague_cell),
    summary: swapSummary({
      proposerName: row.proposer_name,
      colleagueName: row.colleague_name,
      workDate: row.work_date,
      proposerCell: row.proposer_cell,
      colleagueCell: row.colleague_cell,
    }),
  }
}

export async function loadHome(token: string | null): Promise<HomeHeading | null> {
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

export async function hasPermission(token: string | null, permission: Permission): Promise<boolean> {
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
    publishedByName: monthRow?.published_by_name ?? null,
    publishedAt: monthRow?.published_at ? new Date(monthRow.published_at).toISOString() : null,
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

export function openLayer(reference: RhReference, workDate: string, closed: boolean): ScaleLayer {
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

export async function activePair(tx: Transaction, facilityId: string, proposerId: string, colleagueId: string) {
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


// Ticket da troca: nasce quando o colega aceita, para RH e direção técnica.
// Cuidados (cuidadoras responsáveis) só entra se a direção tiver autorizado
// esse perfil a ver todas as trocas (rh.swap.view_all em Clínica & RH).
export async function openSwapTicket(
  tx: Transaction,
  facilityId: string,
  actorStaffId: string,
  swap: SwapRow,
  reference: RhReference,
): Promise<void> {
  if (swap.ticket_id) return
  const sectors: TicketSector[] = ['rh', 'direcao']
  if (reference.roles.some((role) => role.caregiver && role.swapViewAll)) sectors.push('cuidados')
  // Dias de cada colaborador nesse dia, para a mensagem dizer quem fica
  // com o quê (geralmente é troca por folga), sem códigos internos.
  const proposerCell = swap.proposer_cell ?? (await lockCell(tx, facilityId, swap.proposer_id, swap.work_date))?.cell_code ?? null
  const colleagueCell = swap.colleague_cell ?? (await lockCell(tx, facilityId, swap.colleague_id, swap.work_date))?.cell_code ?? null
  const text = swapTicketText({
    proposerName: swap.proposer_name,
    colleagueName: swap.colleague_name,
    workDate: swap.work_date,
    proposerCell,
    colleagueCell,
  })
  const created = await createCoordinationTicketForTenant(tx, {
    facilityId,
    actorStaffId,
    actorSector: 'rh',
    source: 'system',
    title: text.title,
    description: text.description,
    sectors,
    subtasks: sectors.map((sector) => ({
      sector,
      title:
        sector === 'rh'
          ? 'Confirmar a troca na escala'
          : sector === 'direcao'
            ? 'Tomar conhecimento da troca aceite'
            : 'Cuidadoras responsáveis: acompanhar a troca aceite',
      required: sector === 'rh',
    })),
  })
  await linkSwapTicket(tx, facilityId, swap.id, created.id)
}

export async function closeSwapTicket(
  tx: Transaction,
  facilityId: string,
  actorStaffId: string,
  swap: SwapRow,
  outcome: 'concluido' | 'cancelado',
  reason: string,
): Promise<void> {
  if (!swap.ticket_id) return
  await closeCoordinationTicketForTenant(tx, { facilityId, actorStaffId, ticketId: swap.ticket_id, outcome, reason })
}

async function moveSwap(token: string | null, input: unknown, to: SwapStatus, action: string): Promise<ScaleBoard> {
  const principal = await authorize(token, 'rh.scale.manage')
  const data = parseInput(swapIdSchema, input)
  const reference = await readRhReference({ facilityId: principal.facilityId })
  let workDate = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const swap = await lockSwap(tx, principal.facilityId, data.swapId)
      const from = swap?.status
      const valid = to === 'aceite' ? from === 'proposta' : from === 'proposta' || from === 'aceite'
      if (!swap || !valid) throw new HttpError(400, 'troca não encontrada')
      workDate = swap.work_date
      const saved = await updateSwapStatus(tx, principal.facilityId, swap.id, to, null)
      if (!saved) throw new HttpError(400, 'troca não encontrada')
      if (to === 'aceite') await openSwapTicket(tx, principal.facilityId, principal.staffId, swap, reference)
      if (to === 'recusada') {
        await closeSwapTicket(tx, principal.facilityId, principal.staffId, swap, 'cancelado', 'Troca de turno recusada; ticket cancelado.')
      }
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
  return moveSwap(token, input, 'aceite', 'swap.accept')
}

export async function refuseShiftSwap(token: string | null, input: unknown): Promise<ScaleBoard> {
  return moveSwap(token, input, 'recusada', 'swap.refuse')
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
      await closeSwapTicket(tx, principal.facilityId, principal.staffId, swap, 'concluido', 'Troca de turno confirmada na escala; ticket concluído.')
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
