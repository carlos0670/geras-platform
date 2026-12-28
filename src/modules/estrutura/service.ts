import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission, type Principal } from '../../core/auth/require-permission.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { countActiveResidentsByRoom } from '../clinica/service.ts'
import { openPayableForTenant, readMaintenanceCatalog, readMaintenanceOrderProviders, recordStockIssueForTenant } from '../financeiro/service.ts'
import { readStructureReference, type StructureReference } from '../gestao/service.ts'
import { createCoordinationTicketForTenant } from '../tickets/service.ts'
import {
  findEquipment,
  findOrder,
  insertEquipment,
  insertOrder,
  listEquipment,
  listOrders,
  lockEquipment,
  lockOrder,
  setEquipmentStatus,
  setOrderCosts,
  setOrderStatus,
  updateEquipment,
  type EquipmentRow,
  type OrderRow,
} from './repo.ts'
import {
  addCents,
  assertOrderTarget,
  assertOrderTransition,
  centsFromDb,
  equipmentStatusOnCancel,
  equipmentStatusOnComplete,
  equipmentStatusOnOpen,
  equipmentStatusOnStart,
  lodgingRoomStatus,
  occupancyBps,
  placeLabel,
} from './rules.ts'
import {
  equipmentStatusSchema,
  issueOrderStockSchema,
  openOrderPayableSchema,
  openOrderSchema,
  orderIdSchema,
  orderPrioritySchema,
  orderStatusSchema,
  saveEquipmentSchema,
  type EquipmentBoard,
  type EquipmentLine,
  type EquipmentStatus,
  type MapBoard,
  type OrderBoard,
  type OrderLine,
  type OrderTargets,
  type OrderPriority,
  type OrderStatus,
} from './schemas.ts'

const MAP_PERMISSION = 'estrutura.floors.view' satisfies Permission
const EQUIPMENT_PERMISSION = 'estrutura.equipment.manage' satisfies Permission
const CREATE_PERMISSION = 'maintenance.order.create' satisfies Permission
const MANAGE_PERMISSION = 'maintenance.order.manage' satisfies Permission

function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

async function authorize(token: string | null, permission: Permission): Promise<Principal> {
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: 'work', permission })
}

async function authorizeFirst(token: string | null, permissions: readonly Permission[]): Promise<Principal> {
  let denied: unknown
  for (const permission of permissions) {
    try {
      return await authorize(token, permission)
    } catch (error) {
      denied = error
      if (!(error instanceof HttpError) || error.status === 401) throw error
    }
  }
  if (denied instanceof HttpError) throw denied
  throw new HttpError(403, 'permissão recusada')
}

function rethrow(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23503' || code === '23514' || code === '23502') throw new HttpError(400, 'dados inválidos')
  }
  throw error
}

function asEquipmentStatus(value: string): EquipmentStatus {
  const parsed = equipmentStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asOrderStatus(value: string): OrderStatus {
  const parsed = orderStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asPriority(value: string): OrderPriority {
  const parsed = orderPrioritySchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function blankToNull(value: string): string | null {
  const text = value.trim()
  return text ? text : null
}

function isoTimestamp(value: Date | string | null): string | null {
  if (value === null) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'dados inválidos')
  return date.toISOString()
}

function floorLabel(reference: StructureReference, floorId: string | null): string | null {
  if (!floorId) return null
  const floor = reference.floors.find((item) => item.id === floorId)
  return floor ? `${floor.code} · ${floor.name}` : null
}

function placeOf(row: { floor_id: string | null; room_id: string | null; equipment_id?: string | null; name?: string }, reference: StructureReference, equipment: readonly EquipmentRow[]): string {
  const room = reference.rooms.find((item) => item.id === row.room_id)
  const piece = row.equipment_id ? equipment.find((item) => item.id === row.equipment_id) : null
  return placeLabel({
    floorLabel: floorLabel(reference, room?.floorId ?? row.floor_id),
    roomCode: room?.code ?? null,
    equipmentName: piece?.name ?? row.name ?? null,
  })
}

function resolvePlace(
  input: { floorId: string | null; roomId: string | null },
  reference: StructureReference,
): { floorId: string | null; roomId: string | null } {
  let floorId = input.floorId
  const roomId = input.roomId
  if (roomId) {
    const room = reference.rooms.find((item) => item.id === roomId)
    if (!room) throw new HttpError(400, 'quarto não encontrado')
    if (floorId && floorId !== room.floorId) throw new HttpError(400, 'o quarto não pertence ao piso')
    floorId = room.floorId
  } else if (floorId && !reference.floors.some((item) => item.id === floorId)) {
    throw new HttpError(400, 'piso não encontrado')
  }
  return { floorId, roomId }
}

function resolveOrderTarget(
  input: { floorId: string | null; roomId: string | null; equipmentId: string | null },
  reference: StructureReference,
  equipment: EquipmentRow | null,
): { floorId: string | null; roomId: string | null; equipmentId: string | null } {
  if (input.equipmentId && !equipment) throw new HttpError(400, 'equipamento não encontrado')
  const place = resolvePlace(input, reference)
  let floorId = place.floorId
  let roomId = place.roomId
  if (equipment) {
    if (equipment.room_id && roomId && equipment.room_id !== roomId) throw new HttpError(400, 'o equipamento não está neste quarto')
    if (!roomId && equipment.room_id) {
      const room = reference.rooms.find((item) => item.id === equipment.room_id)
      if (!room) throw new HttpError(400, 'quarto não encontrado')
      roomId = room.id
      floorId = room.floorId
    } else if (!floorId && equipment.floor_id) {
      if (!reference.floors.some((item) => item.id === equipment.floor_id)) throw new HttpError(400, 'piso não encontrado')
      floorId = equipment.floor_id
    } else if (equipment.floor_id && floorId && equipment.floor_id !== floorId && !input.roomId) {
      throw new HttpError(400, 'o equipamento não está neste piso')
    }
  }
  assertOrderTarget(floorId, roomId, input.equipmentId)
  return { floorId, roomId, equipmentId: input.equipmentId }
}

function toMap(
  reference: StructureReference,
  equipment: EquipmentRow[],
  orders: OrderRow[],
  occupants: Readonly<Record<string, number>>,
): MapBoard {
  const open = orders.filter((order) => order.status === 'aberta' || order.status === 'em_curso')
  let occupiedRooms = 0
  let lodgingRooms = 0
  let occupiedBeds = 0
  let lodgingBeds = 0
  const floors = reference.floors.map((floor) => {
    const rooms = reference.rooms
      .filter((room) => room.floorId === floor.id)
      .map((room) => {
        const active = room.allowsResidents ? (occupants[room.id] ?? 0) : 0
        const lodging = room.allowsResidents && room.status !== 'inativo'
        if (lodging) {
          lodgingRooms += 1
          const beds = Number.isSafeInteger(room.capacity) && room.capacity > 0 ? room.capacity : 0
          lodgingBeds += beds
          const staying = Number.isSafeInteger(active) && active > 0 ? active : 0
          if (staying > 0) occupiedRooms += 1
          occupiedBeds += staying
        }
        return {
          id: room.id,
          code: room.code,
          roomTypeName: room.roomTypeName,
          capacity: room.capacity,
          status: lodgingRoomStatus(room.status, room.allowsResidents, room.capacity, active),
          equipment: equipment
            .filter((item) => item.room_id === room.id)
            .map((item) => ({ name: item.name, status: asEquipmentStatus(item.status) })),
          openOrders: open.filter((order) => order.room_id === room.id).length,
        }
      })
    return {
      id: floor.id,
      code: floor.code,
      name: floor.name,
      allowsResidents: floor.allowsResidents,
      rooms,
      equipment: equipment
        .filter((item) => item.floor_id === floor.id && !item.room_id)
        .map((item) => ({ name: item.name, status: asEquipmentStatus(item.status) })),
      openOrders: open.filter((order) => order.floor_id === floor.id && !order.room_id).length,
    }
  })
  return { floors, occupiedRooms, lodgingRooms, occupiedBeds, lodgingBeds, occupancyBps: occupancyBps(occupiedBeds, lodgingBeds) }
}

function toEquipmentBoard(reference: StructureReference, rows: EquipmentRow[]): EquipmentBoard {
  return {
    items: rows.map((row) => toEquipmentLine(row, reference)),
    floors: reference.floors.map((floor) => ({ id: floor.id, label: `${floor.code} · ${floor.name}` })),
    rooms: reference.rooms.map((room) => ({
      id: room.id,
      floorId: room.floorId,
      label: `${room.floorCode} · ${room.code} · ${room.roomTypeName}`,
    })),
  }
}

function toEquipmentLine(row: EquipmentRow, reference: StructureReference): EquipmentLine {
  const room = reference.rooms.find((item) => item.id === row.room_id)
  return {
    id: row.id,
    name: row.name,
    serialNo: row.serial_no,
    status: asEquipmentStatus(row.status),
    place: placeLabel({
      floorLabel: floorLabel(reference, room?.floorId ?? row.floor_id),
      roomCode: room?.code ?? null,
      equipmentName: null,
    }),
    floorId: row.floor_id,
    roomId: row.room_id,
  }
}

function toOrderLine(row: OrderRow, reference: StructureReference, equipment: EquipmentRow[], providers: Record<string, string> = {}): OrderLine {
  const stockCostCents = centsFromDb(row.stock_cost_cents)
  const externalCostCents = centsFromDb(row.external_cost_cents)
  return {
    id: row.id,
    floorId: row.floor_id
      ?? reference.rooms.find((room) => room.id === row.room_id)?.floorId
      ?? equipment.find((item) => item.id === row.equipment_id)?.floor_id
      ?? null,
    title: row.title,
    description: row.description ?? '',
    priority: asPriority(row.priority),
    status: asOrderStatus(row.status),
    place: placeOf(row, reference, equipment),
    providerName: providers[row.id] ?? null,
    stockCostCents,
    externalCostCents,
    totalCents: addCents(stockCostCents, externalCostCents),
    openedAt: isoTimestamp(row.opened_at) ?? '',
    closedAt: isoTimestamp(row.closed_at),
  }
}

async function loadMap(facilityId: string): Promise<MapBoard> {
  // ADR-0001: a ocupação lê a contagem pública da clínica, sem ficha.
  const [reference, equipment, orders, occupants] = await Promise.all([
    readStructureReference({ facilityId }),
    listEquipment(facilityId),
    listOrders(facilityId),
    countActiveResidentsByRoom({ facilityId }),
  ])
  return toMap(reference, equipment, orders, occupants)
}

async function loadEquipment(facilityId: string): Promise<EquipmentBoard> {
  const [reference, rows] = await Promise.all([readStructureReference({ facilityId }), listEquipment(facilityId)])
  return toEquipmentBoard(reference, rows)
}

async function loadOrders(facilityId: string, includeCatalog: boolean): Promise<OrderBoard> {
  const [reference, equipment, orders, catalog, providers] = await Promise.all([
    readStructureReference({ facilityId }),
    listEquipment(facilityId),
    listOrders(facilityId),
    includeCatalog ? readMaintenanceCatalog({ facilityId }) : Promise.resolve({ items: [], suppliers: [] }),
    readMaintenanceOrderProviders({ facilityId }),
  ])
  return {
    orders: orders.map((row) => toOrderLine(row, reference, equipment, providers)),
    floors: reference.floors.map((floor) => ({ id: floor.id, label: `${floor.code} · ${floor.name}` })),
    rooms: reference.rooms.map((room) => ({
      id: room.id,
      floorId: room.floorId,
      label: `${room.floorCode} · ${room.code}`,
    })),
    equipment: equipment.map((row) => ({ id: row.id, label: placeOf(row, reference, []) })),
    catalog,
  }
}

async function applyEquipmentStatus(
  tx: Parameters<typeof lockEquipment>[0],
  facilityId: string,
  equipmentId: string | null,
  nextStatus: (current: EquipmentStatus) => EquipmentStatus | null,
): Promise<void> {
  if (!equipmentId) return
  const equipment = await lockEquipment(tx, facilityId, equipmentId)
  if (!equipment) throw new HttpError(400, 'equipamento não encontrado')
  const next = nextStatus(asEquipmentStatus(equipment.status))
  if (next) {
    const saved = await setEquipmentStatus(tx, facilityId, equipment.id, next)
    if (!saved) throw new HttpError(400, 'equipamento não encontrado')
  }
}

export async function readMap(token: string | null): Promise<MapBoard> {
  const principal = await authorize(token, MAP_PERMISSION)
  return loadMap(principal.facilityId)
}

export async function readEquipment(token: string | null): Promise<EquipmentBoard> {
  const principal = await authorize(token, EQUIPMENT_PERMISSION)
  return loadEquipment(principal.facilityId)
}

export async function saveEquipment(token: string | null, input: unknown): Promise<EquipmentBoard> {
  const principal = await authorize(token, EQUIPMENT_PERMISSION)
  const data = parseInput(saveEquipmentSchema, input)
  const reference = await readStructureReference({ facilityId: principal.facilityId })
  const place = resolvePlace({ floorId: data.floorId, roomId: data.roomId }, reference)
  const payload = {
    floorId: place.floorId,
    roomId: place.roomId,
    name: data.name,
    serialNo: blankToNull(data.serialNo),
    status: data.status,
  }
  try {
    await withTransaction(async (tx) => {
      const id = data.id
        ? (await updateEquipment(tx, principal.facilityId, data.id, payload))
          ? data.id
          : null
        : await insertEquipment(tx, principal.facilityId, payload)
      if (!id) throw new HttpError(400, 'equipamento não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'equipment.save',
        entityType: 'equipment',
        entityId: id,
        after: { name: data.name, status: data.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadEquipment(principal.facilityId)
}

export async function readOrders(token: string | null): Promise<OrderBoard> {
  const principal = await authorizeFirst(token, [MANAGE_PERMISSION, CREATE_PERMISSION])
  return loadOrders(principal.facilityId, principal.permission === MANAGE_PERMISSION)
}

export async function openOrder(token: string | null, input: unknown): Promise<OrderBoard> {
  const principal = await authorize(token, CREATE_PERMISSION)
  const data = parseInput(openOrderSchema, input)
  const facilityId = principal.facilityId
  const reference = await readStructureReference({ facilityId })
  const equipment = data.equipmentId ? await findEquipment(facilityId, data.equipmentId) : null
  const target = resolveOrderTarget(data, reference, equipment)
  try {
    await withTransaction(async (tx) => {
      const id = await insertOrder(tx, facilityId, {
        floorId: target.floorId,
        roomId: target.roomId,
        equipmentId: target.equipmentId,
        reportedBy: principal.staffId,
        priority: data.priority,
        title: data.title,
        description: blankToNull(data.description),
      })
      await applyEquipmentStatus(tx, facilityId, target.equipmentId, equipmentStatusOnOpen)
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.open',
        entityType: 'maintenance_order',
        entityId: id,
        after: { title: data.title, priority: data.priority, status: 'aberta' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const managed = await authorizeFirst(token, [MANAGE_PERMISSION, CREATE_PERMISSION])
  return loadOrders(facilityId, managed.permission === MANAGE_PERMISSION)
}

export async function listOrderTargetsForTenant(ctx: TenantContext): Promise<OrderTargets> {
  // ADR-0002: pisos e equipamentos do lar do contexto, sem permissão config.*.
  const facilityId = requireFacilityId(ctx)
  const [reference, equipment] = await Promise.all([readStructureReference({ facilityId }), listEquipment(facilityId)])
  return {
    floors: reference.floors.map((floor) => ({ id: floor.id, label: `${floor.code} · ${floor.name}` })),
    rooms: reference.rooms.map((room) => ({
      id: room.id,
      floorId: room.floorId,
      label: `${room.floorCode} · ${room.code}`,
    })),
    equipment: equipment.map((row) => ({ id: row.id, label: row.name })),
  }
}

export async function openOrderForTenant(
  ctx: TenantContext & { staffId: string },
  input: unknown,
): Promise<{ orderId: string }> {
  // ADR-0003: o PDA valida maintenance.order.create antes de chamar esta função.
  // ADR-0002: a ordem fica no lar do contexto.
  const facilityId = requireFacilityId(ctx)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.staffId)) {
    throw new HttpError(400, 'dados inválidos')
  }
  const data = parseInput(openOrderSchema, input)
  const reference = await readStructureReference({ facilityId })
  const equipment = data.equipmentId ? await findEquipment(facilityId, data.equipmentId) : null
  const target = resolveOrderTarget(data, reference, equipment)
  try {
    const orderId = await withTransaction(async (tx) => {
      const id = await insertOrder(tx, facilityId, {
        floorId: target.floorId,
        roomId: target.roomId,
        equipmentId: target.equipmentId,
        reportedBy: ctx.staffId,
        priority: data.priority,
        title: data.title,
        description: blankToNull(data.description),
      })
      await applyEquipmentStatus(tx, facilityId, target.equipmentId, equipmentStatusOnOpen)
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action: 'maintenance.open',
        entityType: 'maintenance_order',
        entityId: id,
        after: { title: data.title, priority: data.priority, status: 'aberta' },
      })
      return id
    })
    return { orderId }
  } catch (error) {
    rethrow(error)
  }
}

export async function startOrder(token: string | null, input: unknown): Promise<OrderBoard> {
  const principal = await authorize(token, MANAGE_PERMISSION)
  const data = parseInput(orderIdSchema, input)
  try {
    await withTransaction(async (tx) => {
      const locked = await lockOrder(tx, principal.facilityId, data.orderId)
      if (!locked) throw new HttpError(400, 'ordem não encontrada')
      assertOrderTransition(asOrderStatus(locked.status), 'em_curso')
      const saved = await setOrderStatus(tx, principal.facilityId, locked.id, {
        status: 'em_curso',
        assignedTo: principal.staffId,
        close: false,
        expected: 'aberta',
      })
      if (!saved) throw new HttpError(400, 'transição inválida')
      await applyEquipmentStatus(tx, principal.facilityId, locked.equipment_id, equipmentStatusOnStart)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.start',
        entityType: 'maintenance_order',
        entityId: locked.id,
        after: { status: 'em_curso' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadOrders(principal.facilityId, true)
}

export async function cancelOrder(token: string | null, input: unknown): Promise<OrderBoard> {
  const principal = await authorize(token, MANAGE_PERMISSION)
  const data = parseInput(orderIdSchema, input)
  try {
    await withTransaction(async (tx) => {
      const locked = await lockOrder(tx, principal.facilityId, data.orderId)
      if (!locked) throw new HttpError(400, 'ordem não encontrada')
      const status = asOrderStatus(locked.status)
      assertOrderTransition(status, 'cancelada')
      const saved = await setOrderStatus(tx, principal.facilityId, locked.id, {
        status: 'cancelada',
        assignedTo: null,
        close: true,
        expected: status,
      })
      if (!saved) throw new HttpError(400, 'transição inválida')
      await applyEquipmentStatus(tx, principal.facilityId, locked.equipment_id, (current) =>
        equipmentStatusOnCancel(current, status === 'em_curso'),
      )
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.cancel',
        entityType: 'maintenance_order',
        entityId: locked.id,
        after: { status: 'cancelada' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadOrders(principal.facilityId, true)
}

export async function issueOrderStock(token: string | null, input: unknown): Promise<OrderBoard> {
  const principal = await authorize(token, MANAGE_PERMISSION)
  const data = parseInput(issueOrderStockSchema, input)
  const order = await findOrder(principal.facilityId, data.orderId)
  if (!order || order.status !== 'em_curso') throw new HttpError(400, 'a ordem não está em curso')
  const issued = await recordStockIssueForTenant(
    { facilityId: principal.facilityId, actorStaffId: principal.staffId },
    {
      supplyItemId: data.supplyItemId,
      quantityMilli: data.quantityMilli,
      movementType: 'saida_manutencao',
      floorId: order.floor_id,
      maintenanceOrderId: order.id,
      reason: data.reason,
    },
  )
  try {
    await withTransaction(async (tx) => {
      const locked = await lockOrder(tx, principal.facilityId, order.id)
      if (!locked || locked.status !== 'em_curso') throw new HttpError(400, 'a ordem não está em curso')
      const stockCostCents = addCents(centsFromDb(locked.stock_cost_cents), issued.costCents)
      const saved = await setOrderCosts(tx, principal.facilityId, order.id, {
        stockCostCents,
        externalCostCents: centsFromDb(locked.external_cost_cents),
      })
      if (!saved) throw new HttpError(400, 'a ordem não está em curso')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.stock',
        entityType: 'maintenance_order',
        entityId: order.id,
        reason: data.reason,
        after: { stockCostCents, costCents: issued.costCents },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadOrders(principal.facilityId, true)
}

export async function openOrderPayable(token: string | null, input: unknown): Promise<OrderBoard> {
  const principal = await authorize(token, MANAGE_PERMISSION)
  const data = parseInput(openOrderPayableSchema, input)
  const order = await findOrder(principal.facilityId, data.orderId)
  if (!order || order.status !== 'em_curso') throw new HttpError(400, 'a ordem não está em curso')
  if (data.dueOn < data.issuedOn) throw new HttpError(400, 'o vencimento é anterior à data')
  await openPayableForTenant(
    { facilityId: principal.facilityId, actorStaffId: principal.staffId },
    {
      supplierId: data.supplierId,
      maintenanceOrderId: order.id,
      category: 'manutencao',
      invoiceNumber: data.invoiceNumber,
      issuedOn: data.issuedOn,
      dueOn: data.dueOn,
      totalCents: data.totalCents,
    },
  )
  try {
    await withTransaction(async (tx) => {
      const locked = await lockOrder(tx, principal.facilityId, order.id)
      if (!locked || locked.status !== 'em_curso') throw new HttpError(400, 'a ordem não está em curso')
      const externalCostCents = addCents(centsFromDb(locked.external_cost_cents), data.totalCents)
      const saved = await setOrderCosts(tx, principal.facilityId, order.id, {
        stockCostCents: centsFromDb(locked.stock_cost_cents),
        externalCostCents,
      })
      if (!saved) throw new HttpError(400, 'a ordem não está em curso')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.payable',
        entityType: 'maintenance_order',
        entityId: order.id,
        after: { externalCostCents, totalCents: data.totalCents, invoiceNumber: data.invoiceNumber },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadOrders(principal.facilityId, true)
}

export async function completeOrder(token: string | null, input: unknown): Promise<OrderBoard> {
  const principal = await authorize(token, MANAGE_PERMISSION)
  const data = parseInput(orderIdSchema, input)
  try {
    await withTransaction(async (tx) => {
      const locked = await lockOrder(tx, principal.facilityId, data.orderId)
      if (!locked) throw new HttpError(400, 'ordem não encontrada')
      assertOrderTransition(asOrderStatus(locked.status), 'concluida')
      const stockCostCents = centsFromDb(locked.stock_cost_cents)
      const externalCostCents = centsFromDb(locked.external_cost_cents)
      const totalCents = addCents(stockCostCents, externalCostCents)
      const saved = await setOrderStatus(tx, principal.facilityId, locked.id, {
        status: 'concluida',
        assignedTo: null,
        close: true,
        expected: 'em_curso',
      })
      if (!saved) throw new HttpError(400, 'transição inválida')
      await applyEquipmentStatus(tx, principal.facilityId, locked.equipment_id, equipmentStatusOnComplete)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.complete',
        entityType: 'maintenance_order',
        entityId: locked.id,
        after: { status: 'concluida', stockCostCents, externalCostCents, totalCents },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadOrders(principal.facilityId, true)
}

// ADR-0009: permite à Manutenção escalar uma ordem de avaria para Ticket coordenado multi-setor sem duplicar dados.
export async function escalateOrderToTicket(
  token: string | null,
  input: unknown,
): Promise<{ orderId: string; ticketCode: string }> {
  const principal = await authorize(token, MANAGE_PERMISSION)
  const data = parseInput(orderIdSchema, input)
  const reference = await readStructureReference({ facilityId: principal.facilityId })
  let ticketCode = ''
  try {
    await withTransaction(async (tx) => {
      const locked = await lockOrder(tx, principal.facilityId, data.orderId)
      if (!locked) throw new HttpError(400, 'ordem não encontrada')
      if (locked.status === 'concluida' || locked.status === 'cancelada') {
        throw new HttpError(400, 'apenas ordens abertas ou em curso podem ser escaladas')
      }
      const room = locked.room_id ? reference.rooms.find((item) => item.id === locked.room_id) : null
      const created = await createCoordinationTicketForTenant(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        actorSector: 'manutencao',
        source: 'panel',
        templateCode: 'avaria',
        title: `Avaria coordenada · ${locked.title}`,
        description: locked.description ?? `Ordem de manutenção escalada para coordenação entre setores.`,
        sectors: ['manutencao', 'direcao', 'cuidados'],
        roomCode: room?.code ?? null,
        maintenanceOrderId: locked.id,
      })
      ticketCode = created.code
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'maintenance.escalate_ticket',
        entityType: 'maintenance_order',
        entityId: locked.id,
        after: { ticketId: created.id, ticketCode: created.code },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return { orderId: data.orderId, ticketCode }
}
