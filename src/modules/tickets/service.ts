import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { loadWorkContext, type WorkContext } from '../../core/auth/work-context.ts'
import { getPool, isTransaction, withTransaction, type Transaction } from '../../core/db/index.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import {
  addCommentSchema,
  cancelTicketSchema,
  confirmClosureSchema,
  createTicketSchema,
  listTicketsFilterSchema,
  reopenTicketSchema,
  ticketIdSchema,
  transitionTicketSchema,
  updateSubtaskSchema,
  type AddCommentInput,
  type CancelTicketInput,
  type ConfirmClosureInput,
  type CreateTicketInput,
  type ListTicketsFilter,
  type ReopenTicketInput,
  type TicketCommentView,
  type TicketDetail,
  type TicketListItem,
  type TicketSector,
  type TicketSource,
  type TicketSubtaskView,
  type TicketsBoard,
  type TransitionTicketInput,
  type UpdateSubtaskInput,
} from './schemas.ts'
import {
  assertCanConfirmOrReopen,
  assertTicketTransition,
  buildDefaultSubtasks,
  canManageSectorSubtask,
  canViewSectorPrivateData,
  closureModeForSource,
  primarySectorForPermissions,
  sectorsForPermissions,
} from './rules.ts'
import {
  countOpenTicketsForSectors,
  findTemplateByCode,
  findTicketById,
  insertComment,
  insertSubtask,
  insertTicket,
  listCommentsForTicket,
  listSubtasksForTickets,
  listTemplatesByUsage,
  listTicketsForFacility,
  nextTicketCode,
  touchTicketUpdatedAt,
  updateSubtaskRow,
  updateTicketStatusRow,
  type SubtaskRow,
  type TicketRow,
} from './repo.ts'

type AuthContext = Extract<WorkContext, { authenticated: true }>

function iso(value: string | Date | null): string | null {
  if (!value) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

async function authorizeAny(token: string | null, anyOf: readonly Permission[]): Promise<AuthContext> {
  const ctx = await loadWorkContext(token)
  if (!ctx.authenticated) {
    // ADR-0003: falha de sessão devolve sempre 401.
    throw new HttpError(401, 'sessão inválida')
  }
  const hasOne = anyOf.some((permission) => ctx.permissions.includes(permission))
  if (!hasOne) {
    // ADR-0003: falha de permissão devolve sempre 403.
    throw new HttpError(403, 'sem permissão para esta operação')
  }
  return ctx
}

async function authorizeAll(token: string | null, permission: Permission): Promise<AuthContext> {
  return authorizeAny(token, [permission])
}

function toListItem(
  row: TicketRow,
  subtasks: readonly SubtaskRow[],
  actorStaffId: string,
  hasAdmin: boolean,
): TicketListItem {
  const required = subtasks.filter((st) => st.required)
  const requiredDone = required.filter((st) => st.status === 'concluida').length
  const sectors = [...new Set(subtasks.map((st) => st.sector))]
  const isRequester = row.requester_staff_id === actorStaffId
  const canConfirmOrReopen =
    row.status === 'aguardando_confirmacao' && (isRequester || hasAdmin)

  return {
    id: row.id,
    code: row.code,
    templateCode: row.template_code,
    templateName: row.template_name,
    title: row.title,
    description: row.description,
    status: row.status,
    closureMode: row.closure_mode,
    source: row.source,
    residentSafeLabel: row.resident_safe_label,
    roomCode: row.room_code,
    maintenanceOrderId: row.maintenance_order_id,
    requesterStaffId: row.requester_staff_id,
    requesterName: row.requester_name,
    requesterSector: row.requester_sector,
    sectors,
    requiredTotal: required.length,
    requiredDone,
    isRequester,
    canConfirmOrReopen,
    createdAt: iso(row.created_at)!,
    updatedAt: iso(row.updated_at)!,
  }
}

function isTicketVisibleToViewer(
  ticket: TicketRow,
  subtasks: readonly SubtaskRow[],
  actorStaffId: string,
  viewerSectors: readonly TicketSector[],
  canViewAll: boolean,
): boolean {
  if (canViewAll) return true
  if (ticket.requester_staff_id === actorStaffId) return true
  return subtasks.some((st) => viewerSectors.includes(st.sector))
}

export async function readTicketsBoard(token: string | null, rawFilters?: ListTicketsFilter): Promise<TicketsBoard> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.view', 'tickets.all.view'])
  const filters = listTicketsFilterSchema.parse(rawFilters ?? {})
  const canViewAll = ctx.permissions.includes('tickets.all.view')
  const canCreate = ctx.permissions.includes('tickets.create')
  const canAdmin = ctx.permissions.includes('tickets.admin')
  const viewerSectors = sectorsForPermissions(ctx.permissions)
  const pool = getPool()

  const [templateRows, ticketRows] = await Promise.all([
    listTemplatesByUsage(pool, ctx.facility.id),
    listTicketsForFacility(pool, ctx.facility.id),
  ])

  const subtasksAll = await listSubtasksForTickets(
    pool,
    ctx.facility.id,
    ticketRows.map((t) => t.id),
  )
  const byTicket = new Map<string, SubtaskRow[]>()
  for (const st of subtasksAll) {
    const arr = byTicket.get(st.ticket_id)
    if (arr) arr.push(st)
    else byTicket.set(st.ticket_id, [st])
  }

  const visibleTickets: TicketListItem[] = []
  let openCount = 0
  let awaitingConfirmationCount = 0

  for (const row of ticketRows) {
    const subtasks = byTicket.get(row.id) ?? []
    if (!isTicketVisibleToViewer(row, subtasks, ctx.staff.id, viewerSectors, canViewAll)) continue
    const item = toListItem(row, subtasks, ctx.staff.id, canAdmin)
    if (item.status !== 'concluido' && item.status !== 'cancelado') openCount += 1
    if (item.status === 'aguardando_confirmacao') awaitingConfirmationCount += 1

    if (filters.status && item.status !== filters.status) continue
    if (filters.onlyMine && !item.isRequester) continue
    if (filters.sector && !item.sectors.includes(filters.sector)) continue
    visibleTickets.push(item)
  }

  return {
    viewerSectors,
    canViewAll,
    canCreate,
    canAdmin,
    openCount,
    awaitingConfirmationCount,
    templates: templateRows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      defaultSectors: Array.isArray(row.default_sectors) ? row.default_sectors : [],
      defaultOrder: row.default_order,
      isAvaria: row.is_avaria,
      usage90d: Number(row.usage_90d ?? 0),
    })),
    tickets: visibleTickets,
  }
}

export async function readTicketDetail(token: string | null, rawInput: { ticketId: string }): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.view', 'tickets.all.view'])
  const { ticketId } = ticketIdSchema.parse(rawInput)
  const canViewAll = ctx.permissions.includes('tickets.all.view')
  const canAdmin = ctx.permissions.includes('tickets.admin')
  const viewerSectors = sectorsForPermissions(ctx.permissions)
  const pool = getPool()

  const row = await findTicketById(pool, ctx.facility.id, ticketId)
  if (!row) throw new HttpError(400, 'ticket não encontrado')

  const [subtasks, comments] = await Promise.all([
    listSubtasksForTickets(pool, ctx.facility.id, [row.id]),
    listCommentsForTicket(pool, ctx.facility.id, row.id),
  ])

  if (!isTicketVisibleToViewer(row, subtasks, ctx.staff.id, viewerSectors, canViewAll)) {
    // ADR-0003 / ADR-0009: utilizador fora dos setores envolvidos não lê o ticket.
    throw new HttpError(403, 'sem permissão para consultar este ticket')
  }

  const base = toListItem(row, subtasks, ctx.staff.id, canAdmin)
  const subtaskViews: TicketSubtaskView[] = subtasks.map((st) => {
    const canSeePrivate = canViewSectorPrivateData(st.sector, viewerSectors, canViewAll)
    return {
      id: st.id,
      ticketId: st.ticket_id,
      sector: st.sector,
      // Título e indicações são do setor: quem não pertence ao setor nem
      // tem visão total só vê que existe tarefa de outro setor (estado e
      // setor, para coordenação), nunca o conteúdo.
      title: canSeePrivate ? st.title : 'Tarefa restrita de outro setor',
      titleRedacted: !canSeePrivate,
      sectorInstructions: canSeePrivate ? st.sector_instructions : null,
      instructionsRedacted: !canSeePrivate && st.sector_instructions.trim().length > 0,
      required: st.required,
      status: st.status,
      completedByName: canSeePrivate ? st.completed_by_name : null,
      completedAt: iso(st.completed_at),
      canManage: canManageSectorSubtask(st.sector, viewerSectors, ctx.permissions),
    }
  })

  // ADR-0009: comentários sector_only só são entregues ao setor dono ou a quem tem tickets.all.view.
  const commentViews: TicketCommentView[] = comments
    .filter((c) => {
      if (c.visibility === 'general') return true
      if (!c.sector) return canViewAll
      return canViewSectorPrivateData(c.sector, viewerSectors, canViewAll)
    })
    .map((c) => ({
      id: c.id,
      ticketId: c.ticket_id,
      subtaskId: c.subtask_id,
      visibility: c.visibility,
      sector: c.sector,
      authorStaffId: c.author_staff_id,
      authorName: c.author_name,
      body: c.body,
      kind: c.kind,
      createdAt: iso(c.created_at)!,
    }))

  return {
    ...base,
    closedByName: row.closed_by_name,
    closedAt: iso(row.closed_at),
    cancelReason: row.cancel_reason,
    subtasks: subtaskViews,
    comments: commentViews,
    canCancel:
      row.status !== 'concluido' &&
      row.status !== 'cancelado' &&
      (canAdmin || row.requester_staff_id === ctx.staff.id),
    canManageAnySubtask: subtaskViews.some((st) => st.canManage),
  }
}

export type CoordinationTicketInput = {
  facilityId: string
  actorStaffId: string
  actorSector?: TicketSector | null
  source: TicketSource
  templateCode?: string | null
  title: string
  description?: string
  sectors: readonly TicketSector[]
  sectorInstructions?: Partial<Record<TicketSector, string>>
  subtasks?: ReadonlyArray<{
    sector: TicketSector
    title: string
    sectorInstructions?: string
    required?: boolean
  }>
  residentId?: string | null
  residentSafeLabel?: string | null
  roomCode?: string | null
  maintenanceOrderId?: string | null
}

// Contrato público entre módulos (ADR-0001 / ADR-0009): permite a clinica, estrutura e pda abrir tickets sem ciclo de imports.
export async function createCoordinationTicketForTenant(
  txOrNull: Transaction | null,
  input: CoordinationTicketInput,
): Promise<{ id: string; code: string }> {
  const runInTx = async (tx: Transaction) => {
    const template = input.templateCode ? await findTemplateByCode(tx, input.facilityId, input.templateCode) : null
    const code = await nextTicketCode(tx, input.facilityId)
    const closureMode = closureModeForSource(input.source)

    const created = await insertTicket(tx, {
      facilityId: input.facilityId,
      code,
      templateId: template?.id ?? null,
      title: input.title.trim(),
      description: (input.description ?? '').trim(),
      closureMode,
      source: input.source,
      residentId: input.residentId ?? null,
      residentSafeLabel: input.residentSafeLabel?.trim() || null,
      roomCode: input.roomCode?.trim() || null,
      maintenanceOrderId: input.maintenanceOrderId ?? null,
      requesterStaffId: input.actorStaffId,
      requesterSector: input.actorSector ?? null,
    })

    const specs =
      input.subtasks && input.subtasks.length > 0
        ? input.subtasks.map((st) => ({
            sector: st.sector,
            title: st.title.trim(),
            sectorInstructions: (st.sectorInstructions ?? '').trim(),
            required: st.required ?? true,
          }))
        : buildDefaultSubtasks({
            templateCode: template?.code ?? input.templateCode ?? null,
            sectors: input.sectors,
            sectorInstructions: input.sectorInstructions,
            fallbackTitle: input.title.trim(),
          })

    for (const st of specs) {
      await insertSubtask(tx, {
        facilityId: input.facilityId,
        ticketId: created.id,
        sector: st.sector,
        title: st.title,
        sectorInstructions: st.sectorInstructions,
        required: st.required,
      })
    }

    await writeAudit(tx, {
      facilityId: input.facilityId,
      actorStaffId: input.actorStaffId,
      action: 'tickets.created',
      entityType: 'ticket',
      entityId: created.id,
      after: {
        code: created.code,
        templateCode: template?.code ?? null,
        source: input.source,
        closureMode,
        sectors: specs.map((s) => s.sector),
      },
    })

    return created
  }

  if (txOrNull && isTransaction(txOrNull)) {
    return runInTx(txOrNull)
  }
  return withTransaction(runInTx)
}

// Fecha/cancela um ticket de coordenação a partir do módulo dono do processo
// (ex.: troca de turno confirmada/recusada). Idempotente em estado terminal.
export async function closeCoordinationTicketForTenant(
  tx: Transaction,
  input: {
    facilityId: string
    actorStaffId: string
    ticketId: string
    outcome: 'concluido' | 'cancelado'
    reason: string
  },
): Promise<void> {
  const ticket = await findTicketById(tx, input.facilityId, input.ticketId)
  if (!ticket || ticket.status === 'concluido' || ticket.status === 'cancelado') return
  if (input.outcome === 'concluido') {
    const subtasks = await listSubtasksForTickets(tx, input.facilityId, [ticket.id])
    for (const st of subtasks) {
      if (st.status !== 'concluida') {
        await updateSubtaskRow(tx, {
          facilityId: input.facilityId,
          ticketId: ticket.id,
          subtaskId: st.id,
          status: 'concluida',
          actorStaffId: input.actorStaffId,
        })
      }
    }
  }
  await updateTicketStatusRow(tx, {
    facilityId: input.facilityId,
    ticketId: ticket.id,
    status: input.outcome,
    closedBy: input.actorStaffId,
    setClosedAt: true,
    cancelReason: input.outcome === 'cancelado' ? input.reason : null,
  })
  await insertComment(tx, {
    facilityId: input.facilityId,
    ticketId: ticket.id,
    subtaskId: null,
    visibility: 'general',
    sector: null,
    authorStaffId: input.actorStaffId,
    body: input.reason,
    kind: 'system',
  })
  await writeAudit(tx, {
    facilityId: input.facilityId,
    actorStaffId: input.actorStaffId,
    action: input.outcome === 'concluido' ? 'tickets.closed_coordination' : 'tickets.cancelled_coordination',
    entityType: 'ticket',
    entityId: ticket.id,
    reason: input.reason,
    before: { status: ticket.status },
    after: { status: input.outcome },
  })
}

export async function createTicket(token: string | null, rawInput: CreateTicketInput): Promise<TicketDetail> {
  const ctx = await authorizeAll(token, 'tickets.create')
  const parsed = createTicketSchema.parse(rawInput)
  const actorSector = primarySectorForPermissions(ctx.permissions)

  const created = await createCoordinationTicketForTenant(null, {
    facilityId: ctx.facility.id,
    actorStaffId: ctx.staff.id,
    actorSector,
    source: 'panel',
    templateCode: parsed.templateCode ?? null,
    title: parsed.title,
    description: parsed.description,
    sectors: parsed.sectors,
    sectorInstructions: parsed.sectorInstructions,
    subtasks: parsed.subtasks,
    residentId: parsed.residentId ?? null,
    residentSafeLabel: parsed.residentSafeLabel ?? null,
    roomCode: parsed.roomCode ?? null,
    maintenanceOrderId: parsed.maintenanceOrderId ?? null,
  })

  return readTicketDetail(token, { ticketId: created.id })
}

export async function updateSubtaskStatus(token: string | null, rawInput: UpdateSubtaskInput): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.manage', 'tickets.admin'])
  const parsed = updateSubtaskSchema.parse(rawInput)
  const viewerSectors = sectorsForPermissions(ctx.permissions)

  await withTransaction(async (tx) => {
    const ticket = await findTicketById(tx, ctx.facility.id, parsed.ticketId)
    if (!ticket) throw new HttpError(400, 'ticket não encontrado')
    if (ticket.status === 'concluido' || ticket.status === 'cancelado') {
      throw new HttpError(400, 'ticket em estado terminal não permite alterar sub-tarefas')
    }

    const subtasks = await listSubtasksForTickets(tx, ctx.facility.id, [ticket.id])
    const target = subtasks.find((st) => st.id === parsed.subtaskId)
    if (!target) throw new HttpError(400, 'sub-tarefa não encontrada')

    if (!canManageSectorSubtask(target.sector, viewerSectors, ctx.permissions)) {
      throw new HttpError(403, 'sem permissão para atualizar sub-tarefas deste setor')
    }

    await updateSubtaskRow(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      subtaskId: target.id,
      status: parsed.status,
      actorStaffId: ctx.staff.id,
    })

    // Se o ticket estava 'aberto' e alguém começou/concluiu uma sub-tarefa, passa automaticamente para 'em_curso'.
    if (ticket.status === 'aberto' && (parsed.status === 'em_curso' || parsed.status === 'concluida')) {
      await updateTicketStatusRow(tx, {
        facilityId: ctx.facility.id,
        ticketId: ticket.id,
        status: 'em_curso',
      })
    } else {
      await touchTicketUpdatedAt(tx, ctx.facility.id, ticket.id)
    }

    await writeAudit(tx, {
      facilityId: ctx.facility.id,
      actorStaffId: ctx.staff.id,
      action: 'tickets.subtask.updated',
      entityType: 'ticket_subtask',
      entityId: target.id,
      before: { status: target.status },
      after: { status: parsed.status, sector: target.sector, ticketId: ticket.id },
    })
  })

  return readTicketDetail(token, { ticketId: parsed.ticketId })
}

export async function transitionTicket(token: string | null, rawInput: TransitionTicketInput): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.manage', 'tickets.admin'])
  const parsed = transitionTicketSchema.parse(rawInput)
  const viewerSectors = sectorsForPermissions(ctx.permissions)
  const hasAdmin = ctx.permissions.includes('tickets.admin')

  if (parsed.nextStatus === 'cancelado') {
    return cancelTicket(token, { ticketId: parsed.ticketId, reason: parsed.reason ?? '' })
  }

  await withTransaction(async (tx) => {
    const ticket = await findTicketById(tx, ctx.facility.id, parsed.ticketId)
    if (!ticket) throw new HttpError(400, 'ticket não encontrado')

    const subtasks = await listSubtasksForTickets(tx, ctx.facility.id, [ticket.id])
    const canManageAny = hasAdmin || subtasks.some((st) => canManageSectorSubtask(st.sector, viewerSectors, ctx.permissions))
    if (!canManageAny && ticket.requester_staff_id !== ctx.staff.id) {
      throw new HttpError(403, 'sem permissão para alterar o estado deste ticket')
    }

    const required = subtasks.filter((st) => st.required)
    const requiredDone = required.filter((st) => st.status === 'concluida').length

    // ADR-0009: confirmações a partir de aguardando_confirmacao devem passar por confirmTicketClosure / reopenTicket.
    if (ticket.status === 'aguardando_confirmacao') {
      throw new HttpError(400, 'utilize confirmar fecho ou devolver para tickets a aguardar confirmação')
    }

    assertTicketTransition({
      current: ticket.status,
      next: parsed.nextStatus,
      closureMode: ticket.closure_mode,
      requiredTotal: required.length,
      requiredDone,
    })

    const isClosing = parsed.nextStatus === 'concluido'
    await updateTicketStatusRow(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      status: parsed.nextStatus,
      closedBy: isClosing ? ctx.staff.id : null,
      setClosedAt: isClosing,
    })

    if (parsed.nextStatus === 'aguardando_info' && parsed.reason && parsed.reason.trim().length > 0) {
      await insertComment(tx, {
        facilityId: ctx.facility.id,
        ticketId: ticket.id,
        subtaskId: null,
        visibility: 'general',
        sector: null,
        authorStaffId: ctx.staff.id,
        body: parsed.reason.trim(),
        kind: 'info_request',
      })
    }

    await writeAudit(tx, {
      facilityId: ctx.facility.id,
      actorStaffId: ctx.staff.id,
      action: 'tickets.status.changed',
      entityType: 'ticket',
      entityId: ticket.id,
      reason: parsed.reason ?? null,
      before: { status: ticket.status },
      after: { status: parsed.nextStatus },
    })
  })

  return readTicketDetail(token, { ticketId: parsed.ticketId })
}

export async function confirmTicketClosure(
  token: string | null,
  rawInput: ConfirmClosureInput,
): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.view', 'tickets.all.view', 'tickets.admin'])
  const parsed = confirmClosureSchema.parse(rawInput)
  const hasAdmin = ctx.permissions.includes('tickets.admin')

  await withTransaction(async (tx) => {
    const ticket = await findTicketById(tx, ctx.facility.id, parsed.ticketId)
    if (!ticket) throw new HttpError(400, 'ticket não encontrado')
    if (ticket.status !== 'aguardando_confirmacao') {
      throw new HttpError(400, 'o ticket não está a aguardar confirmação de fecho')
    }

    const { isSubstitution, reason } = assertCanConfirmOrReopen({
      requesterStaffId: ticket.requester_staff_id,
      actorStaffId: ctx.staff.id,
      hasTicketsAdmin: hasAdmin,
      substitutionReason: parsed.substitutionReason,
    })

    const subtasks = await listSubtasksForTickets(tx, ctx.facility.id, [ticket.id])
    const required = subtasks.filter((st) => st.required)
    const requiredDone = required.filter((st) => st.status === 'concluida').length
    assertTicketTransition({
      current: ticket.status,
      next: 'concluido',
      closureMode: ticket.closure_mode,
      requiredTotal: required.length,
      requiredDone,
    })

    await updateTicketStatusRow(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      status: 'concluido',
      closedBy: ctx.staff.id,
      setClosedAt: true,
    })

    if (isSubstitution && reason) {
      await insertComment(tx, {
        facilityId: ctx.facility.id,
        ticketId: ticket.id,
        subtaskId: null,
        visibility: 'general',
        sector: null,
        authorStaffId: ctx.staff.id,
        body: `Fecho confirmado em substituição: ${reason}`,
        kind: 'system',
      })
    }

    await writeAudit(tx, {
      facilityId: ctx.facility.id,
      actorStaffId: ctx.staff.id,
      action: isSubstitution ? 'tickets.closed_substitution' : 'tickets.closed_confirmed',
      entityType: 'ticket',
      entityId: ticket.id,
      reason,
      before: { status: ticket.status },
      after: { status: 'concluido', closedBy: ctx.staff.id },
    })
  })

  return readTicketDetail(token, { ticketId: parsed.ticketId })
}

export async function reopenTicket(token: string | null, rawInput: ReopenTicketInput): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.view', 'tickets.all.view', 'tickets.admin'])
  const parsed = reopenTicketSchema.parse(rawInput)
  const hasAdmin = ctx.permissions.includes('tickets.admin')

  await withTransaction(async (tx) => {
    const ticket = await findTicketById(tx, ctx.facility.id, parsed.ticketId)
    if (!ticket) throw new HttpError(400, 'ticket não encontrado')
    if (ticket.status !== 'aguardando_confirmacao') {
      throw new HttpError(400, 'apenas tickets a aguardar confirmação podem ser devolvidos')
    }

    assertCanConfirmOrReopen({
      requesterStaffId: ticket.requester_staff_id,
      actorStaffId: ctx.staff.id,
      hasTicketsAdmin: hasAdmin,
      substitutionReason: parsed.reason,
    })

    await updateTicketStatusRow(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      status: 'em_curso',
    })

    await insertComment(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      subtaskId: null,
      visibility: 'general',
      sector: null,
      authorStaffId: ctx.staff.id,
      body: parsed.reason,
      kind: 'reopen',
    })

    await writeAudit(tx, {
      facilityId: ctx.facility.id,
      actorStaffId: ctx.staff.id,
      action: 'tickets.reopened',
      entityType: 'ticket',
      entityId: ticket.id,
      reason: parsed.reason,
      before: { status: ticket.status },
      after: { status: 'em_curso' },
    })
  })

  return readTicketDetail(token, { ticketId: parsed.ticketId })
}

export async function cancelTicket(token: string | null, rawInput: CancelTicketInput): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.manage', 'tickets.admin', 'tickets.create'])
  const parsed = cancelTicketSchema.parse(rawInput)
  const hasAdmin = ctx.permissions.includes('tickets.admin')

  await withTransaction(async (tx) => {
    const ticket = await findTicketById(tx, ctx.facility.id, parsed.ticketId)
    if (!ticket) throw new HttpError(400, 'ticket não encontrado')
    if (!hasAdmin && ticket.requester_staff_id !== ctx.staff.id) {
      throw new HttpError(403, 'apenas quem abriu o ticket ou a direção pode cancelar')
    }

    assertTicketTransition({
      current: ticket.status,
      next: 'cancelado',
      closureMode: ticket.closure_mode,
      requiredTotal: 0,
      requiredDone: 0,
    })

    await updateTicketStatusRow(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      status: 'cancelado',
      closedBy: ctx.staff.id,
      setClosedAt: true,
      cancelReason: parsed.reason,
    })

    await insertComment(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      subtaskId: null,
      visibility: 'general',
      sector: null,
      authorStaffId: ctx.staff.id,
      body: `Ticket cancelado: ${parsed.reason}`,
      kind: 'system',
    })

    await writeAudit(tx, {
      facilityId: ctx.facility.id,
      actorStaffId: ctx.staff.id,
      action: 'tickets.cancelled',
      entityType: 'ticket',
      entityId: ticket.id,
      reason: parsed.reason,
      before: { status: ticket.status },
      after: { status: 'cancelado' },
    })
  })

  return readTicketDetail(token, { ticketId: parsed.ticketId })
}

export async function addTicketComment(token: string | null, rawInput: AddCommentInput): Promise<TicketDetail> {
  const ctx = await authorizeAny(token, ['tickets.own_sector.view', 'tickets.own_sector.manage', 'tickets.all.view'])
  const parsed = addCommentSchema.parse(rawInput)
  const canViewAll = ctx.permissions.includes('tickets.all.view')
  const viewerSectors = sectorsForPermissions(ctx.permissions)

  await withTransaction(async (tx) => {
    const ticket = await findTicketById(tx, ctx.facility.id, parsed.ticketId)
    if (!ticket) throw new HttpError(400, 'ticket não encontrado')
    const subtasks = await listSubtasksForTickets(tx, ctx.facility.id, [ticket.id])
    if (!isTicketVisibleToViewer(ticket, subtasks, ctx.staff.id, viewerSectors, canViewAll)) {
      throw new HttpError(403, 'sem permissão para comentar neste ticket')
    }

    let sector = parsed.sector ?? null
    if (parsed.visibility === 'sector_only') {
      if (!sector) {
        sector = primarySectorForPermissions(ctx.permissions)
      }
      if (!sector || !canViewSectorPrivateData(sector, viewerSectors, canViewAll)) {
        throw new HttpError(403, 'sem permissão para escrever nota privada neste setor')
      }
    }

    await insertComment(tx, {
      facilityId: ctx.facility.id,
      ticketId: ticket.id,
      subtaskId: parsed.subtaskId ?? null,
      visibility: parsed.visibility,
      sector: parsed.visibility === 'sector_only' ? sector : null,
      authorStaffId: ctx.staff.id,
      body: parsed.body,
      kind: 'comment',
    })

    await touchTicketUpdatedAt(tx, ctx.facility.id, ticket.id)
  })

  return readTicketDetail(token, { ticketId: parsed.ticketId })
}

export async function countOpenTickets(token: string | null): Promise<number> {
  const ctx = await loadWorkContext(token)
  if (!ctx.authenticated) return 0
  const canViewAll = ctx.permissions.includes('tickets.all.view')
  const canViewOwn = ctx.permissions.includes('tickets.own_sector.view')
  if (!canViewAll && !canViewOwn) return 0
  const sectors = sectorsForPermissions(ctx.permissions)
  return countOpenTicketsForSectors(getPool(), ctx.facility.id, ctx.staff.id, sectors, canViewAll)
}
