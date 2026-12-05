import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type EquipmentRow = {
  id: string
  floor_id: string | null
  room_id: string | null
  name: string
  serial_no: string | null
  status: string
}

export type OrderRow = {
  id: string
  floor_id: string | null
  room_id: string | null
  equipment_id: string | null
  priority: string
  status: string
  title: string
  description: string | null
  stock_cost_cents: string
  external_cost_cents: string
  opened_at: Date | string
  closed_at: Date | string | null
}

const EQUIPMENT_COLUMNS = `id, floor_id, room_id, name, serial_no, status`
const ORDER_COLUMNS = `id, floor_id, room_id, equipment_id, priority, status, title, description,
            stock_cost_cents::text AS stock_cost_cents, external_cost_cents::text AS external_cost_cents,
            opened_at, closed_at`

export async function listEquipment(facilityId: string): Promise<EquipmentRow[]> {
  // ADR-0002: o equipamento fica preso à facility da sessão.
  return query<EquipmentRow>(
    { facilityId },
    `SELECT ${EQUIPMENT_COLUMNS}
     FROM equipment
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function findEquipment(facilityId: string, equipmentId: string): Promise<EquipmentRow | null> {
  const rows = await query<EquipmentRow>(
    { facilityId },
    `SELECT ${EQUIPMENT_COLUMNS}
     FROM equipment
     WHERE facility_id = $1 AND id = $2::uuid`,
    [equipmentId],
  )
  return rows[0] ?? null
}

export async function lockEquipment(tx: Transaction, facilityId: string, equipmentId: string): Promise<EquipmentRow | null> {
  const rows = await queryInTransaction<EquipmentRow>(
    tx,
    { facilityId },
    `SELECT ${EQUIPMENT_COLUMNS}
     FROM equipment
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [equipmentId],
  )
  return rows[0] ?? null
}

export async function insertEquipment(
  tx: Transaction,
  facilityId: string,
  input: { floorId: string | null; roomId: string | null; name: string; serialNo: string | null; status: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO equipment (facility_id, floor_id, room_id, name, serial_no, status)
     VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6)
     RETURNING id`,
    [input.floorId, input.roomId, input.name, input.serialNo, input.status],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('equipamento não gravado')
  return id
}

export async function updateEquipment(
  tx: Transaction,
  facilityId: string,
  equipmentId: string,
  input: { floorId: string | null; roomId: string | null; name: string; serialNo: string | null; status: string },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE equipment
     SET floor_id = $3::uuid, room_id = $4::uuid, name = $5, serial_no = $6, status = $7
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [equipmentId, input.floorId, input.roomId, input.name, input.serialNo, input.status],
  )
  return rows.length === 1
}

export async function setEquipmentStatus(
  tx: Transaction,
  facilityId: string,
  equipmentId: string,
  status: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE equipment SET status = $3 WHERE facility_id = $1 AND id = $2::uuid RETURNING id`,
    [equipmentId, status],
  )
  return rows.length === 1
}

export async function listOrders(facilityId: string): Promise<OrderRow[]> {
  // ADR-0002: a ordem fica presa à facility da sessão.
  return query<OrderRow>(
    { facilityId },
    `SELECT ${ORDER_COLUMNS}
     FROM maintenance_orders
     WHERE facility_id = $1
     ORDER BY opened_at DESC, title`,
  )
}

export async function findOrder(facilityId: string, orderId: string): Promise<OrderRow | null> {
  const rows = await query<OrderRow>(
    { facilityId },
    `SELECT ${ORDER_COLUMNS}
     FROM maintenance_orders
     WHERE facility_id = $1 AND id = $2::uuid`,
    [orderId],
  )
  return rows[0] ?? null
}

export async function lockOrder(tx: Transaction, facilityId: string, orderId: string): Promise<OrderRow | null> {
  const rows = await queryInTransaction<OrderRow>(
    tx,
    { facilityId },
    `SELECT ${ORDER_COLUMNS}
     FROM maintenance_orders
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [orderId],
  )
  return rows[0] ?? null
}

export async function insertOrder(
  tx: Transaction,
  facilityId: string,
  input: {
    floorId: string | null
    roomId: string | null
    equipmentId: string | null
    reportedBy: string
    priority: string
    title: string
    description: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO maintenance_orders (
       facility_id, floor_id, room_id, equipment_id, reported_by, priority, status, title, description
     ) VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, 'aberta', $7, $8)
     RETURNING id`,
    [input.floorId, input.roomId, input.equipmentId, input.reportedBy, input.priority, input.title, input.description],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('ordem não gravada')
  return id
}

export async function setOrderStatus(
  tx: Transaction,
  facilityId: string,
  orderId: string,
  input: { status: string; assignedTo: string | null; close: boolean; expected: string },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE maintenance_orders
     SET status = $3,
         assigned_to = CASE WHEN $4::uuid IS NULL THEN assigned_to ELSE $4::uuid END,
         closed_at = CASE WHEN $5::boolean THEN now() ELSE closed_at END
     WHERE facility_id = $1 AND id = $2::uuid AND status = $6
     RETURNING id`,
    [orderId, input.status, input.assignedTo, input.close, input.expected],
  )
  return rows.length === 1
}

export async function setOrderCosts(
  tx: Transaction,
  facilityId: string,
  orderId: string,
  input: { stockCostCents: number; externalCostCents: number },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE maintenance_orders
     SET stock_cost_cents = $3, external_cost_cents = $4
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'em_curso'
     RETURNING id`,
    [orderId, input.stockCostCents, input.externalCostCents],
  )
  return rows.length === 1
}
