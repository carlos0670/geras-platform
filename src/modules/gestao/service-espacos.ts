import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import {
  insertFloor,
  insertFloorType,
  insertRoom,
  insertRoomType,
  listFloorRows,
  listFloorTypeRows,
  listRoomRows,
  listRoomTypeRows,
  lockFloor,
  lockFloorLodging,
  lockFloorType,
  lockRoom,
  lockRoomsOnFloor,
  lockRoomsOnFloorType,
  lockRoomType,
  updateFloor,
  updateFloorType,
  updateRoom,
  updateRoomType,
  type FloorRow,
  type FloorTypeRow,
  type FloorWriteRow,
  type RoomRow,
  type RoomWriteRow,
} from './repo.ts'
import { assertResidentLodging, blankToNull } from './rules.ts'
import {
  saveFloorSchema,
  saveFloorTypeSchema,
  saveRoomSchema,
  saveRoomTypeSchema,
  type Floor,
  type FloorType,
  type Room,
  type Spaces,
} from './schemas.ts'
import { parseInput, isUniqueViolation, asStatus, toRoomType } from './service-comum.ts'

const SPACES_PERMISSION = 'config.spaces.manage'

async function authorizeSpaces(token: string | null) {
  // ADR-0003: config.spaces.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: SPACES_PERMISSION,
  })
}

function uniqueSpacesMessage(error: unknown): string | null {
  if (!isUniqueViolation(error)) return null
  const table = (error as { table?: unknown }).table
  if (table === 'floor_types') return 'já existe um tipo de piso com este nome'
  if (table === 'floors') return 'já existe um piso com este código'
  if (table === 'room_types') return 'já existe um tipo de quarto com este nome'
  if (table === 'rooms') return 'já existe um quarto com este código'
  return 'dados inválidos'
}

function rethrowSpaces(error: unknown): never {
  const unique = uniqueSpacesMessage(error)
  if (unique) throw new HttpError(400, unique)
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23503' || code === '23514') throw new HttpError(400, 'dados inválidos')
  }
  throw error
}

function toFloorType(row: FloorTypeRow): FloorType {
  return { id: row.id, name: row.name, allowsResidents: row.allows_residents }
}

function toFloor(row: FloorRow): Floor {
  return {
    id: row.id,
    floorTypeId: row.floor_type_id,
    floorTypeName: row.floor_type_name,
    allowsResidents: row.allows_residents,
    code: row.code,
    name: row.name,
    sortOrder: row.sort_order,
  }
}

function toRoom(row: RoomRow): Room {
  return {
    id: row.id,
    floorId: row.floor_id,
    floorCode: row.floor_code,
    floorName: row.floor_name,
    allowsResidents: row.allows_residents,
    roomTypeId: row.room_type_id,
    roomTypeName: row.room_type_name,
    code: row.code,
    capacity: row.capacity,
    status: asStatus(row.status),
    notes: row.notes,
  }
}

function floorAudit(row: FloorWriteRow) {
  return {
    floorTypeId: row.floor_type_id,
    code: row.code,
    name: row.name,
    sortOrder: row.sort_order,
  }
}

function roomAudit(row: RoomWriteRow) {
  return {
    floorId: row.floor_id,
    roomTypeId: row.room_type_id,
    code: row.code,
    capacity: row.capacity,
    status: row.status,
    notes: row.notes,
  }
}

async function loadSpaces(facilityId: string): Promise<Spaces> {
  const [floorTypes, floors, roomTypes, rooms] = await Promise.all([
    listFloorTypeRows(facilityId),
    listFloorRows(facilityId),
    listRoomTypeRows(facilityId),
    listRoomRows(facilityId),
  ])
  return {
    floorTypes: floorTypes.map(toFloorType),
    floors: floors.map(toFloor),
    roomTypes: roomTypes.map(toRoomType),
    rooms: rooms.map(toRoom),
  }
}

function assertClearOfResidents(rooms: Array<{ capacity: number; status: string }>): void {
  for (const room of rooms) assertResidentLodging(false, room.capacity, room.status)
}

export async function readSpaces(token: string | null): Promise<Spaces> {
  const principal = await authorizeSpaces(token)
  return loadSpaces(principal.facilityId)
}

export async function saveFloorType(token: string | null, input: unknown): Promise<Spaces> {
  const principal = await authorizeSpaces(token)
  const data = parseInput(saveFloorTypeSchema, input)
  try {
    await withTransaction(async (tx) => {
      if (data.id) {
        const current = await lockFloorType(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'tipo de piso não encontrado')
        if (!data.allowsResidents) {
          const rooms = await lockRoomsOnFloorType(tx, principal.facilityId, data.id)
          assertClearOfResidents(rooms)
        }
        const saved = await updateFloorType(tx, principal.facilityId, data.id, data)
        if (!saved) throw new HttpError(400, 'tipo de piso não encontrado')
        // ADR-0004: o tipo de piso e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'floor_type.update',
          entityType: 'floor_type',
          entityId: saved.id,
          before: { name: current.name, allowsResidents: current.allows_residents },
          after: { name: saved.name, allowsResidents: saved.allows_residents },
        })
        return
      }
      const saved = await insertFloorType(tx, principal.facilityId, data)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o tipo de piso e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'floor_type.create',
        entityType: 'floor_type',
        entityId: saved.id,
        after: { name: saved.name, allowsResidents: saved.allows_residents },
      })
    })
  } catch (error) {
    rethrowSpaces(error)
  }
  return readSpaces(token)
}

export async function saveFloor(token: string | null, input: unknown): Promise<Spaces> {
  const principal = await authorizeSpaces(token)
  const data = parseInput(saveFloorSchema, input)
  try {
    await withTransaction(async (tx) => {
      const floorType = await lockFloorType(tx, principal.facilityId, data.floorTypeId)
      if (!floorType) throw new HttpError(400, 'tipo de piso não encontrado')
      if (data.id) {
        const current = await lockFloor(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'piso não encontrado')
        if (!floorType.allows_residents) {
          const rooms = await lockRoomsOnFloor(tx, principal.facilityId, data.id)
          assertClearOfResidents(rooms)
        }
        const saved = await updateFloor(tx, principal.facilityId, data.id, data)
        if (!saved) throw new HttpError(400, 'piso não encontrado')
        // ADR-0004: o piso e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'floor.update',
          entityType: 'floor',
          entityId: saved.id,
          before: floorAudit(current),
          after: floorAudit(saved),
        })
        return
      }
      const saved = await insertFloor(tx, principal.facilityId, data)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o piso e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'floor.create',
        entityType: 'floor',
        entityId: saved.id,
        after: floorAudit(saved),
      })
    })
  } catch (error) {
    rethrowSpaces(error)
  }
  return readSpaces(token)
}

export async function saveRoomType(token: string | null, input: unknown): Promise<Spaces> {
  const principal = await authorizeSpaces(token)
  const data = parseInput(saveRoomTypeSchema, input)
  try {
    await withTransaction(async (tx) => {
      if (data.id) {
        const current = await lockRoomType(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'tipo de quarto não encontrado')
        const saved = await updateRoomType(tx, principal.facilityId, data.id, data)
        if (!saved) throw new HttpError(400, 'tipo de quarto não encontrado')
        // ADR-0004: o tipo de quarto e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'room_type.update',
          entityType: 'room_type',
          entityId: saved.id,
          before: { name: current.name, defaultCapacity: current.default_capacity },
          after: { name: saved.name, defaultCapacity: saved.default_capacity },
        })
        return
      }
      const saved = await insertRoomType(tx, principal.facilityId, data)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o tipo de quarto e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'room_type.create',
        entityType: 'room_type',
        entityId: saved.id,
        after: { name: saved.name, defaultCapacity: saved.default_capacity },
      })
    })
  } catch (error) {
    rethrowSpaces(error)
  }
  return readSpaces(token)
}

export async function saveRoom(token: string | null, input: unknown): Promise<Spaces> {
  const principal = await authorizeSpaces(token)
  const data = parseInput(saveRoomSchema, input)
  const notes = blankToNull(data.notes)
  try {
    await withTransaction(async (tx) => {
      const floor = await lockFloorLodging(tx, principal.facilityId, data.floorId)
      if (!floor) throw new HttpError(400, 'piso não encontrado')
      const roomType = await lockRoomType(tx, principal.facilityId, data.roomTypeId)
      if (!roomType) throw new HttpError(400, 'tipo de quarto não encontrado')
      assertResidentLodging(floor.allows_residents, data.capacity, data.status)
      const payload = { ...data, notes }
      if (data.id) {
        const current = await lockRoom(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'quarto não encontrado')
        const saved = await updateRoom(tx, principal.facilityId, data.id, payload)
        if (!saved) throw new HttpError(400, 'quarto não encontrado')
        // ADR-0004: o quarto e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'room.update',
          entityType: 'room',
          entityId: saved.id,
          before: roomAudit(current),
          after: roomAudit(saved),
        })
        return
      }
      const saved = await insertRoom(tx, principal.facilityId, payload)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o quarto e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'room.create',
        entityType: 'room',
        entityId: saved.id,
        after: roomAudit(saved),
      })
    })
  } catch (error) {
    rethrowSpaces(error)
  }
  return readSpaces(token)
}
