import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import type { HolidayScope } from './schemas.ts'

export type FacilityIdentityRow = {
  id: string
  name: string
  legal_name: string | null
  tax_id: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  municipality: string | null
  phone: string | null
  email: string | null
  launch_on: string | null
  visit_hours_start: string
  visit_hours_end: string
  brand_primary_hex: string
  brand_primary_deep_hex: string
  brand_subtle_hex: string
  brand_paper_hex: string
  brand_logo_attachment_id: string | null
  logo_storage_key: string | null
  logo_original_name: string | null
}

export type HolidayRow = {
  id: string
  holiday_date: string
  name: string
  scope: string
}

const identityColumns = `
  f.id, f.name, f.legal_name, f.tax_id, f.address, f.postal_code, f.city, f.municipality,
  f.phone, f.email,
  to_char(f.launch_on, 'YYYY-MM-DD') AS launch_on,
  to_char(f.visit_hours_start, 'HH24:MI') AS visit_hours_start,
  to_char(f.visit_hours_end, 'HH24:MI') AS visit_hours_end,
  f.brand_primary_hex, f.brand_primary_deep_hex, f.brand_subtle_hex, f.brand_paper_hex,
  f.brand_logo_attachment_id,
  a.storage_key AS logo_storage_key,
  a.original_name AS logo_original_name
`

const identityFrom = `
  FROM facilities f
  LEFT JOIN attachments a
    ON a.id = f.brand_logo_attachment_id
   AND a.facility_id = f.id
  WHERE f.id = $1
`

export async function readFacilityIdentityRow(facilityId: string): Promise<FacilityIdentityRow | null> {
  // ADR-0002: a leitura fica presa ao id da sessão. Sem varrimento da tabela.
  const rows = await query<FacilityIdentityRow>({ facilityId }, `SELECT ${identityColumns} ${identityFrom}`)
  return rows.length === 1 ? rows[0]! : null
}

export async function lockFacilityIdentityRow(tx: Transaction, facilityId: string): Promise<FacilityIdentityRow | null> {
  // ADR-0002: o bloqueio e a escrita usam o mesmo facility_id.
  const rows = await queryInTransaction<FacilityIdentityRow>(
    tx,
    { facilityId },
    `SELECT ${identityColumns} ${identityFrom} FOR UPDATE OF f`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export type FacilityIdentityUpdate = {
  name: string
  legalName: string | null
  taxId: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  municipality: string | null
  phone: string | null
  email: string | null
  launchOn: string | null
  visitHoursStart: string
  visitHoursEnd: string
  primary: string
  primaryDeep: string
  subtle: string
  paper: string
  logoAttachmentId: string | null
}

export async function updateFacilityIdentity(
  tx: Transaction,
  facilityId: string,
  input: FacilityIdentityUpdate,
): Promise<void> {
  // ADR-0002: não grava a coluna active. O predicado é a facility da sessão.
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE facilities
     SET name = $2,
         legal_name = $3,
         tax_id = $4,
         address = $5,
         postal_code = $6,
         city = $7,
         municipality = $8,
         phone = $9,
         email = $10,
         launch_on = $11::date,
         visit_hours_start = $12::time,
         visit_hours_end = $13::time,
         brand_primary_hex = $14,
         brand_primary_deep_hex = $15,
         brand_subtle_hex = $16,
         brand_paper_hex = $17,
         brand_logo_attachment_id = $18,
         updated_at = now()
     WHERE id = $1`,
    [
      input.name,
      input.legalName,
      input.taxId,
      input.address,
      input.postalCode,
      input.city,
      input.municipality,
      input.phone,
      input.email,
      input.launchOn,
      input.visitHoursStart,
      input.visitHoursEnd,
      input.primary,
      input.primaryDeep,
      input.subtle,
      input.paper,
      input.logoAttachmentId,
    ],
  )
}

export async function insertLogoAttachment(
  tx: Transaction,
  input: {
    facilityId: string
    attachmentId: string
    storageDriver: string
    storageKey: string
    originalName: string
    mimeType: string
    sizeBytes: number
    staffId: string
  },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId: input.facilityId },
    `INSERT INTO attachments (
       id, facility_id, storage_driver, storage_key, original_name, mime_type, size_bytes,
       entity_type, entity_id, uploaded_by
     ) VALUES ($2, $1, $3, $4, $5, $6, $7, 'facility_logo', $1, $8)`,
    [
      input.attachmentId,
      input.storageDriver,
      input.storageKey,
      input.originalName,
      input.mimeType,
      input.sizeBytes,
      input.staffId,
    ],
  )
}

export async function listHolidayRows(facilityId: string): Promise<HolidayRow[]> {
  return query<HolidayRow>(
    { facilityId },
    `SELECT id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope
     FROM facility_holidays
     WHERE facility_id = $1
     ORDER BY holiday_date, name`,
  )
}

export async function listHolidayRowsInTransaction(tx: Transaction, facilityId: string): Promise<HolidayRow[]> {
  return queryInTransaction<HolidayRow>(
    tx,
    { facilityId },
    `SELECT id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope
     FROM facility_holidays
     WHERE facility_id = $1
     ORDER BY holiday_date, name`,
  )
}

export async function insertHoliday(
  tx: Transaction,
  facilityId: string,
  input: { holidayDate: string; name: string; scope: HolidayScope },
): Promise<HolidayRow | null> {
  const rows = await queryInTransaction<HolidayRow>(
    tx,
    { facilityId },
    `INSERT INTO facility_holidays (facility_id, holiday_date, name, scope)
     VALUES ($1, $2::date, $3, $4)
     RETURNING id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope`,
    [input.holidayDate, input.name, input.scope],
  )
  return rows[0] ?? null
}

export async function deleteHoliday(tx: Transaction, facilityId: string, holidayId: string): Promise<HolidayRow | null> {
  const rows = await queryInTransaction<HolidayRow>(
    tx,
    { facilityId },
    `DELETE FROM facility_holidays
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope`,
    [holidayId],
  )
  return rows[0] ?? null
}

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
