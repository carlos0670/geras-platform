import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type FloorTypeRow = {
  id: string
  name: string
  allows_residents: boolean
}

export type FloorRow = {
  id: string
  floor_type_id: string
  floor_type_name: string
  allows_residents: boolean
  code: string
  name: string
  sort_order: number
}

export type FloorWriteRow = {
  id: string
  floor_type_id: string
  code: string
  name: string
  sort_order: number
}

export type RoomTypeRow = {
  id: string
  name: string
  default_capacity: number
}

export type RoomRow = {
  id: string
  floor_id: string
  floor_code: string
  floor_name: string
  allows_residents: boolean
  room_type_id: string
  room_type_name: string
  code: string
  capacity: number
  status: string
  notes: string | null
}

export type RoomWriteRow = {
  id: string
  floor_id: string
  room_type_id: string
  code: string
  capacity: number
  status: string
  notes: string | null
}

export type RoomLodgingRow = {
  id: string
  capacity: number
  status: string
}

export type FloorLodgingRow = {
  id: string
  allows_residents: boolean
}

export async function listFloorTypeRows(facilityId: string): Promise<FloorTypeRow[]> {
  // ADR-0002: o catálogo de tipos de piso fica preso à facility da sessão.
  return query<FloorTypeRow>(
    { facilityId },
    `SELECT id, name, allows_residents
     FROM floor_types
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function listFloorRows(facilityId: string): Promise<FloorRow[]> {
  // ADR-0002: pisos e o tipo associado são do mesmo lar.
  return query<FloorRow>(
    { facilityId },
    `SELECT f.id, f.floor_type_id, t.name AS floor_type_name, t.allows_residents, f.code, f.name, f.sort_order
     FROM floors f
     JOIN floor_types t ON t.id = f.floor_type_id AND t.facility_id = f.facility_id
     WHERE f.facility_id = $1
     ORDER BY f.sort_order, f.code`,
  )
}

export async function listRoomTypeRows(facilityId: string): Promise<RoomTypeRow[]> {
  // ADR-0002: tipos de quarto não atravessam lares.
  return query<RoomTypeRow>(
    { facilityId },
    `SELECT id, name, default_capacity
     FROM room_types
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function listRoomRows(facilityId: string): Promise<RoomRow[]> {
  // ADR-0002: quartos, pisos e tipos são filtrados pela facility da sessão.
  return query<RoomRow>(
    { facilityId },
    `SELECT r.id, r.floor_id, f.code AS floor_code, f.name AS floor_name, t.allows_residents,
            r.room_type_id, rt.name AS room_type_name, r.code, r.capacity, r.status, r.notes
     FROM rooms r
     JOIN floors f ON f.id = r.floor_id AND f.facility_id = r.facility_id
     JOIN floor_types t ON t.id = f.floor_type_id AND t.facility_id = r.facility_id
     JOIN room_types rt ON rt.id = r.room_type_id AND rt.facility_id = r.facility_id
     WHERE r.facility_id = $1
     ORDER BY f.sort_order, f.code, r.code`,
  )
}

export async function lockFloorType(tx: Transaction, facilityId: string, floorTypeId: string): Promise<FloorTypeRow | null> {
  const rows = await queryInTransaction<FloorTypeRow>(
    tx,
    { facilityId },
    `SELECT id, name, allows_residents
     FROM floor_types
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [floorTypeId],
  )
  return rows[0] ?? null
}

export async function lockFloor(tx: Transaction, facilityId: string, floorId: string): Promise<FloorWriteRow | null> {
  const rows = await queryInTransaction<FloorWriteRow>(
    tx,
    { facilityId },
    `SELECT id, floor_type_id, code, name, sort_order
     FROM floors
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [floorId],
  )
  return rows[0] ?? null
}

export async function lockFloorLodging(tx: Transaction, facilityId: string, floorId: string): Promise<FloorLodgingRow | null> {
  // ADR-0002: o piso e o tipo bloqueados pertencem ao lar da sessão.
  const rows = await queryInTransaction<FloorLodgingRow>(
    tx,
    { facilityId },
    `SELECT f.id, t.allows_residents
     FROM floors f
     JOIN floor_types t ON t.id = f.floor_type_id AND t.facility_id = f.facility_id
     WHERE f.facility_id = $1 AND f.id = $2::uuid
     FOR UPDATE OF f, t`,
    [floorId],
  )
  return rows[0] ?? null
}

export async function lockRoomType(tx: Transaction, facilityId: string, roomTypeId: string): Promise<RoomTypeRow | null> {
  const rows = await queryInTransaction<RoomTypeRow>(
    tx,
    { facilityId },
    `SELECT id, name, default_capacity
     FROM room_types
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [roomTypeId],
  )
  return rows[0] ?? null
}

export async function lockRoom(tx: Transaction, facilityId: string, roomId: string): Promise<RoomWriteRow | null> {
  const rows = await queryInTransaction<RoomWriteRow>(
    tx,
    { facilityId },
    `SELECT id, floor_id, room_type_id, code, capacity, status, notes
     FROM rooms
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [roomId],
  )
  return rows[0] ?? null
}

export async function lockRoomsOnFloor(tx: Transaction, facilityId: string, floorId: string): Promise<RoomLodgingRow[]> {
  return queryInTransaction<RoomLodgingRow>(
    tx,
    { facilityId },
    `SELECT id, capacity, status
     FROM rooms
     WHERE facility_id = $1 AND floor_id = $2::uuid
     FOR UPDATE`,
    [floorId],
  )
}

export async function lockRoomsOnFloorType(tx: Transaction, facilityId: string, floorTypeId: string): Promise<RoomLodgingRow[]> {
  return queryInTransaction<RoomLodgingRow>(
    tx,
    { facilityId },
    `SELECT r.id, r.capacity, r.status
     FROM rooms r
     JOIN floors f ON f.id = r.floor_id AND f.facility_id = r.facility_id
     WHERE r.facility_id = $1 AND f.floor_type_id = $2::uuid
     FOR UPDATE OF r`,
    [floorTypeId],
  )
}

export async function insertFloorType(
  tx: Transaction,
  facilityId: string,
  input: { name: string; allowsResidents: boolean },
): Promise<FloorTypeRow | null> {
  const rows = await queryInTransaction<FloorTypeRow>(
    tx,
    { facilityId },
    `INSERT INTO floor_types (facility_id, name, allows_residents)
     VALUES ($1, $2, $3)
     RETURNING id, name, allows_residents`,
    [input.name, input.allowsResidents],
  )
  return rows[0] ?? null
}

export async function updateFloorType(
  tx: Transaction,
  facilityId: string,
  floorTypeId: string,
  input: { name: string; allowsResidents: boolean },
): Promise<FloorTypeRow | null> {
  const rows = await queryInTransaction<FloorTypeRow>(
    tx,
    { facilityId },
    `UPDATE floor_types
     SET name = $3, allows_residents = $4
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, name, allows_residents`,
    [floorTypeId, input.name, input.allowsResidents],
  )
  return rows[0] ?? null
}

export async function insertFloor(
  tx: Transaction,
  facilityId: string,
  input: { floorTypeId: string; code: string; name: string; sortOrder: number },
): Promise<FloorWriteRow | null> {
  const rows = await queryInTransaction<FloorWriteRow>(
    tx,
    { facilityId },
    `INSERT INTO floors (facility_id, floor_type_id, code, name, sort_order)
     VALUES ($1, $2::uuid, $3, $4, $5)
     RETURNING id, floor_type_id, code, name, sort_order`,
    [input.floorTypeId, input.code, input.name, input.sortOrder],
  )
  return rows[0] ?? null
}

export async function updateFloor(
  tx: Transaction,
  facilityId: string,
  floorId: string,
  input: { floorTypeId: string; code: string; name: string; sortOrder: number },
): Promise<FloorWriteRow | null> {
  const rows = await queryInTransaction<FloorWriteRow>(
    tx,
    { facilityId },
    `UPDATE floors
     SET floor_type_id = $3::uuid, code = $4, name = $5, sort_order = $6
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, floor_type_id, code, name, sort_order`,
    [floorId, input.floorTypeId, input.code, input.name, input.sortOrder],
  )
  return rows[0] ?? null
}

export async function insertRoomType(
  tx: Transaction,
  facilityId: string,
  input: { name: string; defaultCapacity: number },
): Promise<RoomTypeRow | null> {
  const rows = await queryInTransaction<RoomTypeRow>(
    tx,
    { facilityId },
    `INSERT INTO room_types (facility_id, name, default_capacity)
     VALUES ($1, $2, $3)
     RETURNING id, name, default_capacity`,
    [input.name, input.defaultCapacity],
  )
  return rows[0] ?? null
}

export async function updateRoomType(
  tx: Transaction,
  facilityId: string,
  roomTypeId: string,
  input: { name: string; defaultCapacity: number },
): Promise<RoomTypeRow | null> {
  const rows = await queryInTransaction<RoomTypeRow>(
    tx,
    { facilityId },
    `UPDATE room_types
     SET name = $3, default_capacity = $4
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, name, default_capacity`,
    [roomTypeId, input.name, input.defaultCapacity],
  )
  return rows[0] ?? null
}

export async function insertRoom(
  tx: Transaction,
  facilityId: string,
  input: { floorId: string; roomTypeId: string; code: string; capacity: number; status: string; notes: string | null },
): Promise<RoomWriteRow | null> {
  const rows = await queryInTransaction<RoomWriteRow>(
    tx,
    { facilityId },
    `INSERT INTO rooms (facility_id, floor_id, room_type_id, code, capacity, status, notes)
     VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7)
     RETURNING id, floor_id, room_type_id, code, capacity, status, notes`,
    [input.floorId, input.roomTypeId, input.code, input.capacity, input.status, input.notes],
  )
  return rows[0] ?? null
}

export async function updateRoom(
  tx: Transaction,
  facilityId: string,
  roomId: string,
  input: { floorId: string; roomTypeId: string; code: string; capacity: number; status: string; notes: string | null },
): Promise<RoomWriteRow | null> {
  const rows = await queryInTransaction<RoomWriteRow>(
    tx,
    { facilityId },
    `UPDATE rooms
     SET floor_id = $3::uuid, room_type_id = $4::uuid, code = $5, capacity = $6, status = $7, notes = $8
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, floor_id, room_type_id, code, capacity, status, notes`,
    [roomId, input.floorId, input.roomTypeId, input.code, input.capacity, input.status, input.notes],
  )
  return rows[0] ?? null
}
