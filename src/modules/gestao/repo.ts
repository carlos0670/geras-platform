import { getPool } from '../../core/db/pool.ts'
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
  invoice_series_prefix: string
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
  f.phone, f.email, f.invoice_series_prefix,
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
  invoiceSeriesPrefix: string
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
         invoice_series_prefix = $11,
         launch_on = $12::date,
         visit_hours_start = $13::time,
         visit_hours_end = $14::time,
         brand_primary_hex = $15,
         brand_primary_deep_hex = $16,
         brand_subtle_hex = $17,
         brand_paper_hex = $18,
         brand_logo_attachment_id = $19,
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
      input.invoiceSeriesPrefix,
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

export async function insertOwnedAttachment(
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
    entityType: string
    entityId: string
  },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId: input.facilityId },
    `INSERT INTO attachments (
       id, facility_id, storage_driver, storage_key, original_name, mime_type, size_bytes,
       entity_type, entity_id, uploaded_by
     ) VALUES ($2, $1, $3, $4, $5, $6, $7, $8, $9::uuid, $10::uuid)`,
    [
      input.attachmentId,
      input.storageDriver,
      input.storageKey,
      input.originalName,
      input.mimeType,
      input.sizeBytes,
      input.entityType,
      input.entityId,
      input.staffId,
    ],
  )
}

export async function readAttachmentKey(facilityId: string, attachmentId: string): Promise<{ storage_key: string } | null> {
  const rows = await query<{ storage_key: string }>(
    { facilityId },
    `SELECT storage_key FROM attachments WHERE facility_id = $1 AND id = $2::uuid`,
    [attachmentId],
  )
  return rows[0] ?? null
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

export type ResidentTypeRow = {
  id: string
  name: string
  description: string | null
  active: boolean
}

export type PriceWriteRow = {
  id: string
  room_type_id: string
  resident_type_id: string
  monthly_cents: string
  tax_rate_bps: number
  exemption_reason: string | null
}

export type PriceRow = PriceWriteRow & {
  room_type_name: string
  resident_type_name: string
}

export type ExtraRow = {
  id: string
  name: string
  default_cents: string
  tax_rate_bps: number
  exemption_reason: string | null
  is_recurring_default: boolean
  active: boolean
}

export async function listResidentTypeRows(facilityId: string): Promise<ResidentTypeRow[]> {
  // ADR-0002: tipos de utente ficam presos à facility da sessão.
  return query<ResidentTypeRow>(
    { facilityId },
    `SELECT id, name, description, active
     FROM resident_types
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function lockResidentType(
  tx: Transaction,
  facilityId: string,
  residentTypeId: string,
): Promise<ResidentTypeRow | null> {
  const rows = await queryInTransaction<ResidentTypeRow>(
    tx,
    { facilityId },
    `SELECT id, name, description, active
     FROM resident_types
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [residentTypeId],
  )
  return rows[0] ?? null
}

export async function insertResidentType(
  tx: Transaction,
  facilityId: string,
  input: { name: string; description: string | null; active: boolean },
): Promise<ResidentTypeRow | null> {
  const rows = await queryInTransaction<ResidentTypeRow>(
    tx,
    { facilityId },
    `INSERT INTO resident_types (facility_id, name, description, active)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, description, active`,
    [input.name, input.description, input.active],
  )
  return rows[0] ?? null
}

export async function updateResidentType(
  tx: Transaction,
  facilityId: string,
  residentTypeId: string,
  input: { name: string; description: string | null; active: boolean },
): Promise<ResidentTypeRow | null> {
  const rows = await queryInTransaction<ResidentTypeRow>(
    tx,
    { facilityId },
    `UPDATE resident_types
     SET name = $3, description = $4, active = $5
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, name, description, active`,
    [residentTypeId, input.name, input.description, input.active],
  )
  return rows[0] ?? null
}

export async function listPriceRows(facilityId: string): Promise<PriceRow[]> {
  // ADR-0002: a matriz, o tipo de quarto e o tipo de utente são do mesmo lar.
  // ADR-0005: monthly_cents sai como texto para não passar por float.
  return query<PriceRow>(
    { facilityId },
    `SELECT p.id, p.room_type_id, rt.name AS room_type_name,
            p.resident_type_id, rty.name AS resident_type_name,
            p.monthly_cents::text AS monthly_cents, p.tax_rate_bps, p.exemption_reason
     FROM pricing_matrix p
     JOIN room_types rt ON rt.id = p.room_type_id AND rt.facility_id = p.facility_id
     JOIN resident_types rty ON rty.id = p.resident_type_id AND rty.facility_id = p.facility_id
     WHERE p.facility_id = $1
     ORDER BY rt.name, rty.name`,
  )
}

export async function lockPrice(tx: Transaction, facilityId: string, priceId: string): Promise<PriceWriteRow | null> {
  const rows = await queryInTransaction<PriceWriteRow>(
    tx,
    { facilityId },
    `SELECT id, room_type_id, resident_type_id, monthly_cents::text AS monthly_cents, tax_rate_bps, exemption_reason
     FROM pricing_matrix
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [priceId],
  )
  return rows[0] ?? null
}

export async function insertPrice(
  tx: Transaction,
  facilityId: string,
  input: {
    roomTypeId: string
    residentTypeId: string
    monthlyCents: number
    taxRateBps: number
    exemptionReason: string | null
  },
): Promise<PriceWriteRow | null> {
  const rows = await queryInTransaction<PriceWriteRow>(
    tx,
    { facilityId },
    `INSERT INTO pricing_matrix (
       facility_id, room_type_id, resident_type_id, monthly_cents, tax_rate_bps, exemption_reason
     ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6)
     RETURNING id, room_type_id, resident_type_id, monthly_cents::text AS monthly_cents, tax_rate_bps, exemption_reason`,
    [input.roomTypeId, input.residentTypeId, input.monthlyCents, input.taxRateBps, input.exemptionReason],
  )
  return rows[0] ?? null
}

export async function updatePrice(
  tx: Transaction,
  facilityId: string,
  priceId: string,
  input: {
    roomTypeId: string
    residentTypeId: string
    monthlyCents: number
    taxRateBps: number
    exemptionReason: string | null
  },
): Promise<PriceWriteRow | null> {
  const rows = await queryInTransaction<PriceWriteRow>(
    tx,
    { facilityId },
    `UPDATE pricing_matrix
     SET room_type_id = $3::uuid,
         resident_type_id = $4::uuid,
         monthly_cents = $5,
         tax_rate_bps = $6,
         exemption_reason = $7,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, room_type_id, resident_type_id, monthly_cents::text AS monthly_cents, tax_rate_bps, exemption_reason`,
    [priceId, input.roomTypeId, input.residentTypeId, input.monthlyCents, input.taxRateBps, input.exemptionReason],
  )
  return rows[0] ?? null
}

export async function listExtraRows(facilityId: string): Promise<ExtraRow[]> {
  // ADR-0001 §2/§6: o catálogo de extras fica preso ao lar da sessão; default_cents sai como texto.
  return query<ExtraRow>(
    { facilityId },
    `SELECT id, name, default_cents::text AS default_cents, tax_rate_bps, exemption_reason, is_recurring_default, active
     FROM extra_service_catalog
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function lockExtra(tx: Transaction, facilityId: string, extraId: string): Promise<ExtraRow | null> {
  const rows = await queryInTransaction<ExtraRow>(
    tx,
    { facilityId },
    `SELECT id, name, default_cents::text AS default_cents, tax_rate_bps, exemption_reason, is_recurring_default, active
     FROM extra_service_catalog
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [extraId],
  )
  return rows[0] ?? null
}

export async function insertExtra(
  tx: Transaction,
  facilityId: string,
  input: { name: string; defaultCents: number; taxRateBps: number; exemptionReason: string | null; isRecurringDefault: boolean; active: boolean },
): Promise<ExtraRow | null> {
  const rows = await queryInTransaction<ExtraRow>(
    tx,
    { facilityId },
    `INSERT INTO extra_service_catalog (facility_id, name, default_cents, tax_rate_bps, exemption_reason, is_recurring_default, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, name, default_cents::text AS default_cents, tax_rate_bps, exemption_reason, is_recurring_default, active`,
    [input.name, input.defaultCents, input.taxRateBps, input.exemptionReason, input.isRecurringDefault, input.active],
  )
  return rows[0] ?? null
}

export async function updateExtra(
  tx: Transaction,
  facilityId: string,
  extraId: string,
  input: { name: string; defaultCents: number; taxRateBps: number; exemptionReason: string | null; isRecurringDefault: boolean; active: boolean },
): Promise<ExtraRow | null> {
  const rows = await queryInTransaction<ExtraRow>(
    tx,
    { facilityId },
    `UPDATE extra_service_catalog
     SET name = $3, default_cents = $4, tax_rate_bps = $5, exemption_reason = $6, is_recurring_default = $7, active = $8
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, name, default_cents::text AS default_cents, tax_rate_bps, exemption_reason, is_recurring_default, active`,
    [extraId, input.name, input.defaultCents, input.taxRateBps, input.exemptionReason, input.isRecurringDefault, input.active],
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

export type ClinicalSettingsRow = {
  clinical_note_mode: string
  vital_sys_high: number
  vital_sys_low: number
  vital_dia_high: number
  vital_glucose_high: number
  vital_glucose_low: number
  vital_temp_high_tenths: number
}

export type RhSettingsRow = {
  payroll_cutoff_day: number
  scale_retroactive_days: number
  attendance_tolerance_min: number
  night_shift_start: string
  night_shift_end: string
  overtime_destination: string
}

export type OvertimeRoleRow = {
  id: string
  name: string
  approver: boolean
  swap_viewer: boolean
}

const clinicalColumns = `
  clinical_note_mode, vital_sys_high, vital_sys_low, vital_dia_high,
  vital_glucose_high, vital_glucose_low, vital_temp_high_tenths
`

const rhColumns = `
  payroll_cutoff_day, scale_retroactive_days, attendance_tolerance_min,
  to_char(night_shift_start, 'HH24:MI') AS night_shift_start,
  to_char(night_shift_end, 'HH24:MI') AS night_shift_end,
  overtime_destination
`

export async function readClinicalSettingsRow(facilityId: string): Promise<ClinicalSettingsRow | null> {
  // ADR-0002: a linha de configuração é a da sessão. Sem criar outra.
  const rows = await query<ClinicalSettingsRow>(
    { facilityId },
    `SELECT ${clinicalColumns} FROM facility_settings WHERE facility_id = $1`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockClinicalSettings(tx: Transaction, facilityId: string): Promise<ClinicalSettingsRow | null> {
  const rows = await queryInTransaction<ClinicalSettingsRow>(
    tx,
    { facilityId },
    `SELECT ${clinicalColumns} FROM facility_settings WHERE facility_id = $1 FOR UPDATE`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function updateClinicalSettings(
  tx: Transaction,
  facilityId: string,
  input: {
    clinicalNoteMode: string
    vitalSysHigh: number
    vitalSysLow: number
    vitalDiaHigh: number
    vitalGlucoseHigh: number
    vitalGlucoseLow: number
    vitalTempHighTenths: number
  },
): Promise<ClinicalSettingsRow | null> {
  // ADR-0003: só as colunas clínicas. O corte de RH e a sessão ficam de fora.
  const rows = await queryInTransaction<ClinicalSettingsRow>(
    tx,
    { facilityId },
    `UPDATE facility_settings
     SET clinical_note_mode = $2,
         vital_sys_high = $3,
         vital_sys_low = $4,
         vital_dia_high = $5,
         vital_glucose_high = $6,
         vital_glucose_low = $7,
         vital_temp_high_tenths = $8,
         updated_at = now()
     WHERE facility_id = $1
     RETURNING ${clinicalColumns}`,
    [
      input.clinicalNoteMode,
      input.vitalSysHigh,
      input.vitalSysLow,
      input.vitalDiaHigh,
      input.vitalGlucoseHigh,
      input.vitalGlucoseLow,
      input.vitalTempHighTenths,
    ],
  )
  return rows[0] ?? null
}

export async function readRhSettingsRow(facilityId: string): Promise<RhSettingsRow | null> {
  // ADR-0002: os campos de RH leem-se na facility_settings do lar da sessão.
  const rows = await query<RhSettingsRow>({ facilityId }, `SELECT ${rhColumns} FROM facility_settings WHERE facility_id = $1`)
  return rows.length === 1 ? rows[0]! : null
}

export async function lockRhSettings(tx: Transaction, facilityId: string): Promise<RhSettingsRow | null> {
  const rows = await queryInTransaction<RhSettingsRow>(
    tx,
    { facilityId },
    `SELECT ${rhColumns} FROM facility_settings WHERE facility_id = $1 FOR UPDATE`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function updateRhSettings(
  tx: Transaction,
  facilityId: string,
  input: {
    payrollCutoffDay: number
    scaleRetroactiveDays: number
    attendanceToleranceMin: number
    nightShiftStart: string
    nightShiftEnd: string
    overtimeDestination: string
  },
): Promise<RhSettingsRow | null> {
  // ADR-0007: grava o corte e o destino das horas extra. Não cria facility_settings.
  const rows = await queryInTransaction<RhSettingsRow>(
    tx,
    { facilityId },
    `UPDATE facility_settings
     SET payroll_cutoff_day = $2,
         scale_retroactive_days = $3,
         attendance_tolerance_min = $4,
         night_shift_start = $5::time,
         night_shift_end = $6::time,
         overtime_destination = $7,
         updated_at = now()
     WHERE facility_id = $1
     RETURNING ${rhColumns}`,
    [
      input.payrollCutoffDay,
      input.scaleRetroactiveDays,
      input.attendanceToleranceMin,
      input.nightShiftStart,
      input.nightShiftEnd,
      input.overtimeDestination,
    ],
  )
  return rows[0] ?? null
}

export async function listOvertimeRoleRows(facilityId: string): Promise<OvertimeRoleRow[]> {
  // ADR-0007: o seletor lista perfis do lar e as permissões rh.overtime.approve e rh.swap.view_all.
  return query<OvertimeRoleRow>(
    { facilityId },
    `SELECT r.id, r.name,
            EXISTS (
              SELECT 1
              FROM role_permissions rp
              WHERE rp.facility_id = r.facility_id
                AND rp.role_id = r.id
                AND rp.permission = 'rh.overtime.approve'
            ) AS approver,
            EXISTS (
              SELECT 1
              FROM role_permissions rp
              WHERE rp.facility_id = r.facility_id
                AND rp.role_id = r.id
                AND rp.permission = 'rh.swap.view_all'
            ) AS swap_viewer
     FROM roles r
     WHERE r.facility_id = $1
     ORDER BY r.name`,
  )
}

async function replaceSinglePermissionForRoles(
  tx: Transaction,
  facilityId: string,
  permission: 'rh.overtime.approve' | 'rh.swap.view_all',
  roleIds: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  const beforeRows = await queryInTransaction<{ role_id: string }>(
    tx,
    { facilityId },
    `SELECT role_id
     FROM role_permissions
     WHERE facility_id = $1 AND permission = $2
     ORDER BY role_id
     FOR UPDATE`,
    [permission],
  )
  if (roleIds.length > 0) {
    const owned = await queryInTransaction<{ id: string }>(
      tx,
      { facilityId },
      `SELECT id
       FROM roles
       WHERE facility_id = $1 AND id = ANY($2::uuid[])
       FOR UPDATE`,
      [roleIds],
    )
    if (owned.length !== roleIds.length) {
      return { before: beforeRows.map((row) => row.role_id), after: [] }
    }
  }
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM role_permissions
     WHERE facility_id = $1
       AND permission = $2
       AND NOT (role_id = ANY($3::uuid[]))`,
    [permission, roleIds],
  )
  if (roleIds.length > 0) {
    await queryInTransaction(
      tx,
      { facilityId },
      `INSERT INTO role_permissions (facility_id, role_id, permission)
       SELECT $1, ids.role_id, $2
       FROM unnest($3::uuid[]) AS ids(role_id)
       WHERE EXISTS (
         SELECT 1 FROM roles r WHERE r.facility_id = $1 AND r.id = ids.role_id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM role_permissions rp
         WHERE rp.facility_id = $1
           AND rp.role_id = ids.role_id
           AND rp.permission = $2
       )`,
      [permission, roleIds],
    )
  }
  const afterRows = await queryInTransaction<{ role_id: string }>(
    tx,
    { facilityId },
    `SELECT role_id
     FROM role_permissions
     WHERE facility_id = $1 AND permission = $2
     ORDER BY role_id`,
    [permission],
  )
  return {
    before: beforeRows.map((row) => row.role_id),
    after: afterRows.map((row) => row.role_id),
  }
}

export async function replaceOvertimeApprovers(
  tx: Transaction,
  facilityId: string,
  roleIds: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  return replaceSinglePermissionForRoles(tx, facilityId, 'rh.overtime.approve', roleIds)
}

export async function replaceSwapViewers(
  tx: Transaction,
  facilityId: string,
  roleIds: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  return replaceSinglePermissionForRoles(tx, facilityId, 'rh.swap.view_all', roleIds)
}

export type AccessRoleRow = {
  id: string
  code: string
  name: string
  is_system: boolean
  permissions: string[] | null
}

export type DeviceRow = {
  id: string
  device_kind: string
  label: string
  status: string
  last_seen_at: string | null
}

export type IntegrationRow = {
  id: string
  category: string
  provider: string
  environment: string
  enabled: boolean
  config_public_json: unknown
  secrets_hint: string | null
  has_secret: boolean
}

export type AuditRow = {
  id: string
  action: string
  entity_type: string
  entity_id: string | null
  reason: string | null
  created_at: string
}

const integrationPublicColumns = `
  id, category, provider, environment, enabled, config_public_json, secrets_hint,
  (secrets_ciphertext IS NOT NULL) AS has_secret
`

export async function listAccessRoleRows(facilityId: string): Promise<AccessRoleRow[]> {
  // ADR-0002: perfis e permissões do lar da sessão.
  return query<AccessRoleRow>(
    { facilityId },
    `SELECT r.id, r.code, r.name, r.is_system,
            COALESCE(array_agg(rp.permission ORDER BY rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
     FROM roles r
     LEFT JOIN role_permissions rp
       ON rp.facility_id = r.facility_id
      AND rp.role_id = r.id
     WHERE r.facility_id = $1
     GROUP BY r.id, r.code, r.name, r.is_system
     ORDER BY r.name`,
  )
}

export async function lockAccessRole(
  tx: Transaction,
  facilityId: string,
  roleId: string,
): Promise<Omit<AccessRoleRow, 'permissions'> | null> {
  const rows = await queryInTransaction<Omit<AccessRoleRow, 'permissions'>>(
    tx,
    { facilityId },
    `SELECT id, code, name, is_system
     FROM roles
     WHERE facility_id = $1 AND id = $2
     FOR UPDATE`,
    [roleId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockAdminRoleIds(tx: Transaction, facilityId: string): Promise<string[]> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT id
     FROM roles
     WHERE facility_id = $1 AND code = 'admin'
     FOR UPDATE`,
  )
  return rows.map((row) => row.id)
}

export async function insertAccessRole(
  tx: Transaction,
  facilityId: string,
  input: { code: string; name: string },
): Promise<Omit<AccessRoleRow, 'permissions'> | null> {
  const rows = await queryInTransaction<Omit<AccessRoleRow, 'permissions'>>(
    tx,
    { facilityId },
    `INSERT INTO roles (facility_id, code, name, is_system)
     VALUES ($1, $2, $3, FALSE)
     RETURNING id, code, name, is_system`,
    [input.code, input.name],
  )
  return rows[0] ?? null
}

export async function updateAccessRole(
  tx: Transaction,
  facilityId: string,
  roleId: string,
  input: { code: string; name: string },
): Promise<Omit<AccessRoleRow, 'permissions'> | null> {
  const rows = await queryInTransaction<Omit<AccessRoleRow, 'permissions'>>(
    tx,
    { facilityId },
    `UPDATE roles
     SET code = $3, name = $4
     WHERE facility_id = $1 AND id = $2
     RETURNING id, code, name, is_system`,
    [roleId, input.code, input.name],
  )
  return rows[0] ?? null
}

export async function deleteAccessRole(tx: Transaction, facilityId: string, roleId: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `DELETE FROM roles
     WHERE facility_id = $1 AND id = $2 AND is_system = FALSE
     RETURNING id`,
    [roleId],
  )
  return rows.length === 1
}

export async function replaceRolePermissions(
  tx: Transaction,
  facilityId: string,
  roleId: string,
  permissions: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  // ADR-0007: rh.overtime.approve e rh.swap.view_all não se alteram neste ecrã.
  const beforeRows = await queryInTransaction<{ permission: string }>(
    tx,
    { facilityId },
    `SELECT permission
     FROM role_permissions
     WHERE facility_id = $1 AND role_id = $2
     ORDER BY permission
     FOR UPDATE`,
    [roleId],
  )
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM role_permissions
     WHERE facility_id = $1
       AND role_id = $2
       AND permission <> 'rh.overtime.approve'
       AND permission <> 'rh.swap.view_all'`,
    [roleId],
  )
  if (permissions.length > 0) {
    await queryInTransaction(
      tx,
      { facilityId },
      `INSERT INTO role_permissions (facility_id, role_id, permission)
       SELECT $1, $2, item.permission
       FROM unnest($3::text[]) AS item(permission)
       WHERE item.permission <> 'rh.overtime.approve'
         AND item.permission <> 'rh.swap.view_all'`,
      [roleId, permissions],
    )
  }
  const afterRows = await queryInTransaction<{ permission: string }>(
    tx,
    { facilityId },
    `SELECT permission
     FROM role_permissions
     WHERE facility_id = $1 AND role_id = $2
     ORDER BY permission`,
    [roleId],
  )
  return {
    before: beforeRows.map((row) => row.permission),
    after: afterRows.map((row) => row.permission),
  }
}

export async function listDeviceRows(facilityId: string): Promise<DeviceRow[]> {
  // ADR-0002: aparelhos do lar da sessão. O token fica só como hash.
  return query<DeviceRow>(
    { facilityId },
    `SELECT id, device_kind, label, status,
            to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at
     FROM kiosk_devices
     WHERE facility_id = $1
     ORDER BY label, id`,
  )
}

export async function insertDevice(
  tx: Transaction,
  facilityId: string,
  input: { deviceKind: string; label: string; tokenHash: string },
): Promise<DeviceRow | null> {
  const rows = await queryInTransaction<DeviceRow>(
    tx,
    { facilityId },
    `INSERT INTO kiosk_devices (facility_id, device_kind, label, token_hash, status)
     VALUES ($1, $2, $3, $4, 'pending')
     RETURNING id, device_kind, label, status,
               to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at`,
    [input.deviceKind, input.label, input.tokenHash],
  )
  return rows[0] ?? null
}

export async function lockDevice(tx: Transaction, facilityId: string, deviceId: string): Promise<DeviceRow | null> {
  const rows = await queryInTransaction<DeviceRow>(
    tx,
    { facilityId },
    `SELECT id, device_kind, label, status,
            to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at
     FROM kiosk_devices
     WHERE facility_id = $1 AND id = $2
     FOR UPDATE`,
    [deviceId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function updateDeviceStatus(
  tx: Transaction,
  facilityId: string,
  deviceId: string,
  status: string,
): Promise<DeviceRow | null> {
  const rows = await queryInTransaction<DeviceRow>(
    tx,
    { facilityId },
    `UPDATE kiosk_devices
     SET status = $3
     WHERE facility_id = $1 AND id = $2
     RETURNING id, device_kind, label, status,
               to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at`,
    [deviceId, status],
  )
  return rows[0] ?? null
}

export async function findDevicesByTokenHash(tokenHash: string): Promise<
  Array<{ id: string; facility_id: string; device_kind: string; label: string; status: string }>
> {
  // ADR-0006: o código do aparelho identifica o lar. A consulta não usa LIMIT.
  const result = await getPool().query<{
    id: string
    facility_id: string
    device_kind: string
    label: string
    status: string
  }>(
    `SELECT id, facility_id, device_kind, label, status
     FROM kiosk_devices
     WHERE token_hash = $1`,
    [tokenHash],
  )
  return result.rows
}

export async function listIntegrationRows(facilityId: string): Promise<IntegrationRow[]> {
  // ADR-0005: a leitura não traz ciphertext, iv nem auth tag.
  return query<IntegrationRow>(
    { facilityId },
    `SELECT ${integrationPublicColumns}
     FROM facility_integrations
     WHERE facility_id = $1
     ORDER BY category`,
  )
}

export async function lockIntegration(
  tx: Transaction,
  facilityId: string,
  category: string,
): Promise<IntegrationRow | null> {
  const rows = await queryInTransaction<IntegrationRow>(
    tx,
    { facilityId },
    `SELECT ${integrationPublicColumns}
     FROM facility_integrations
     WHERE facility_id = $1 AND category = $2
     FOR UPDATE`,
    [category],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function upsertIntegration(
  tx: Transaction,
  facilityId: string,
  input: {
    category: string
    provider: string
    environment: string
    enabled: boolean
    configPublic: Record<string, string>
    ciphertext: Buffer | null
    iv: Buffer | null
    authTag: Buffer | null
    hint: string | null
  },
): Promise<IntegrationRow | null> {
  // ADR-0005: grava o segredo já cifrado com AES-256-GCM. Sem chave nova, mantém a anterior.
  const rows = await queryInTransaction<IntegrationRow>(
    tx,
    { facilityId },
    `INSERT INTO facility_integrations (
       facility_id, category, provider, environment, enabled, config_public_json,
       secrets_ciphertext, secrets_iv, secrets_auth_tag, secrets_hint, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, now())
     ON CONFLICT (facility_id, category) DO UPDATE SET
       provider = EXCLUDED.provider,
       environment = EXCLUDED.environment,
       enabled = EXCLUDED.enabled,
       config_public_json = EXCLUDED.config_public_json,
       secrets_ciphertext = COALESCE(EXCLUDED.secrets_ciphertext, facility_integrations.secrets_ciphertext),
       secrets_iv = COALESCE(EXCLUDED.secrets_iv, facility_integrations.secrets_iv),
       secrets_auth_tag = COALESCE(EXCLUDED.secrets_auth_tag, facility_integrations.secrets_auth_tag),
       secrets_hint = COALESCE(EXCLUDED.secrets_hint, facility_integrations.secrets_hint),
       updated_at = now()
     RETURNING ${integrationPublicColumns}`,
    [
      input.category,
      input.provider,
      input.environment,
      input.enabled,
      JSON.stringify(input.configPublic),
      input.ciphertext,
      input.iv,
      input.authTag,
      input.hint,
    ],
  )
  return rows[0] ?? null
}

export async function listAuditRows(facilityId: string): Promise<AuditRow[]> {
  // ADR-0002: a trilha lida é a do lar da sessão. Sem o JSON, para não ecoar segredos.
  return query<AuditRow>(
    { facilityId },
    `SELECT id, action, entity_type, entity_id::text, reason,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM audit_log
     WHERE facility_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 40`,
  )
}
