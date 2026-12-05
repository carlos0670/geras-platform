import { randomUUID } from 'node:crypto'
import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { loadEnv } from '../../config/env.ts'
import { createStorage } from '../../core/storage/index.ts'
import {
  deleteHoliday,
  insertExtra,
  insertFloor,
  insertFloorType,
  insertHoliday,
  insertLogoAttachment,
  insertPrice,
  insertResidentType,
  insertRoom,
  insertRoomType,
  listExtraRows,
  listFloorRows,
  listFloorTypeRows,
  listHolidayRows,
  listHolidayRowsInTransaction,
  listOvertimeRoleRows,
  listPriceRows,
  listResidentTypeRows,
  listRoomRows,
  listRoomTypeRows,
  lockClinicalSettings,
  lockExtra,
  lockFacilityIdentityRow,
  lockRhSettings,
  lockFloor,
  lockFloorLodging,
  lockFloorType,
  lockPrice,
  lockResidentType,
  lockRoom,
  lockRoomsOnFloor,
  lockRoomsOnFloorType,
  lockRoomType,
  readClinicalSettingsRow,
  readFacilityIdentityRow,
  readRhSettingsRow,
  replaceOvertimeApprovers,
  updateClinicalSettings,
  updateExtra,
  updateFacilityIdentity,
  updateRhSettings,
  updateFloor,
  updateFloorType,
  updatePrice,
  updateResidentType,
  updateRoom,
  updateRoomType,
  type ClinicalSettingsRow,
  type ExtraRow,
  type FacilityIdentityRow,
  type OvertimeRoleRow,
  type RhSettingsRow,
  type FloorRow,
  type FloorTypeRow,
  type FloorWriteRow,
  type HolidayRow,
  type PriceRow,
  type PriceWriteRow,
  type ResidentTypeRow,
  type RoomRow,
  type RoomTypeRow,
  type RoomWriteRow,
} from './repo.ts'
import {
  assertApproverRoleIds,
  assertAttendanceToleranceMin,
  assertCents,
  assertClinicalMode,
  assertIsoDate,
  assertNightWindow,
  assertOvertimeDestination,
  assertPayrollCutoffDay,
  assertResidentLodging,
  assertScaleRetroactiveDays,
  assertTaxRateBps,
  assertVitalThresholds,
  assertVisitWindow,
  blankToNull,
  centsFromDb,
  decodeLogo,
  holidayScopeOrNull,
  normalizeHex,
} from './rules.ts'
import {
  addHolidaySchema,
  clinicalNoteModeSchema,
  holidayScopeSchema,
  overtimeDestinationSchema,
  removeHolidaySchema,
  roomStatusSchema,
  saveClinicalSettingsSchema,
  saveExtraSchema,
  saveFacilityIdentitySchema,
  saveRhConfigSchema,
  saveFloorSchema,
  saveFloorTypeSchema,
  savePriceSchema,
  saveResidentTypeSchema,
  saveRoomSchema,
  saveRoomTypeSchema,
  type ClinicalNoteMode,
  type ClinicalSettings,
  type ExtraService,
  type FacilityHoliday,
  type FacilityIdentity,
  type Floor,
  type FloorType,
  type HolidayScope,
  type OvertimeDestination,
  type OvertimeRole,
  type PriceCell,
  type Pricing,
  type RhConfig,
  type ResidentType,
  type Room,
  type RoomStatus,
  type RoomType,
  type Spaces,
} from './schemas.ts'

const FACILITY_PERMISSION = 'config.facility.manage'

function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

async function authorize(token: string | null) {
  // ADR-0003: config.facility.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: FACILITY_PERMISSION,
  })
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === '23505'
}

function asScope(value: string): HolidayScope {
  const parsed = holidayScopeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function toHoliday(row: HolidayRow): FacilityHoliday {
  return {
    id: row.id,
    holidayDate: row.holiday_date,
    name: row.name,
    scope: asScope(row.scope),
  }
}

async function present(row: FacilityIdentityRow, holidays: HolidayRow[]): Promise<FacilityIdentity> {
  const logo =
    row.brand_logo_attachment_id && row.logo_storage_key
      ? {
          url: await createStorage().getSignedUrl(row.logo_storage_key, 20 * 60),
          originalName: row.logo_original_name ?? 'logótipo',
        }
      : null
  return {
    name: row.name,
    legalName: row.legal_name,
    taxId: row.tax_id,
    address: row.address,
    postalCode: row.postal_code,
    city: row.city,
    municipality: row.municipality,
    phone: row.phone,
    email: row.email,
    launchOn: row.launch_on,
    visitHoursStart: row.visit_hours_start,
    visitHoursEnd: row.visit_hours_end,
    colors: {
      primary: row.brand_primary_hex,
      primaryDeep: row.brand_primary_deep_hex,
      subtle: row.brand_subtle_hex,
      paper: row.brand_paper_hex,
    },
    logo,
    holidays: holidays.map(toHoliday),
  }
}

function auditIdentity(row: FacilityIdentityRow) {
  return {
    name: row.name,
    legalName: row.legal_name,
    taxId: row.tax_id,
    address: row.address,
    postalCode: row.postal_code,
    city: row.city,
    municipality: row.municipality,
    phone: row.phone,
    email: row.email,
    launchOn: row.launch_on,
    visitHoursStart: row.visit_hours_start,
    visitHoursEnd: row.visit_hours_end,
    colors: {
      primary: row.brand_primary_hex,
      primaryDeep: row.brand_primary_deep_hex,
      subtle: row.brand_subtle_hex,
      paper: row.brand_paper_hex,
    },
    logoAttachmentId: row.brand_logo_attachment_id,
  }
}

async function loadRow(facilityId: string): Promise<{ row: FacilityIdentityRow; holidays: HolidayRow[] }> {
  const row = await readFacilityIdentityRow(facilityId)
  if (!row) {
    // ADR-0002: sem a facility da sessão não há ficha.
    throw new HttpError(401, 'sessão inválida')
  }
  const holidays = await listHolidayRows(facilityId)
  return { row, holidays }
}

export async function readFacilityIdentity(token: string | null): Promise<FacilityIdentity> {
  const principal = await authorize(token)
  const loaded = await loadRow(principal.facilityId)
  return present(loaded.row, loaded.holidays)
}

export async function saveFacilityIdentity(token: string | null, input: unknown): Promise<FacilityIdentity> {
  const principal = await authorize(token)
  const data = parseInput(saveFacilityIdentitySchema, input)
  assertVisitWindow(data.visitHoursStart, data.visitHoursEnd)
  const launchOn = blankToNull(data.launchOn)
  if (launchOn) assertIsoDate(launchOn)
  const colors = {
    primary: normalizeHex(data.colors.primary),
    primaryDeep: normalizeHex(data.colors.primaryDeep),
    subtle: normalizeHex(data.colors.subtle),
    paper: normalizeHex(data.colors.paper),
  }
  let stagedKey: string | null = null
  try {
    await withTransaction(async (tx) => {
      const current = await lockFacilityIdentityRow(tx, principal.facilityId)
      if (!current) throw new HttpError(401, 'sessão inválida')
      let logoAttachmentId = current.brand_logo_attachment_id
      if (data.logo === null) {
        logoAttachmentId = null
      } else if (data.logo) {
        const decoded = decodeLogo(data.logo)
        const attachmentId = randomUUID()
        const storageKey = `${principal.facilityId}/facility-logo/${attachmentId}.${decoded.extension}`
        await createStorage().put(storageKey, decoded.bytes)
        stagedKey = storageKey
        await insertLogoAttachment(tx, {
          facilityId: principal.facilityId,
          attachmentId,
          storageDriver: loadEnv().storageDriver,
          storageKey,
          originalName: data.logo.originalName.replace(/[/\\]/g, '').trim(),
          mimeType: data.logo.mimeType,
          sizeBytes: decoded.bytes.length,
          staffId: principal.staffId,
        })
        logoAttachmentId = attachmentId
      }
      await updateFacilityIdentity(tx, principal.facilityId, {
        name: data.name,
        legalName: blankToNull(data.legalName),
        taxId: blankToNull(data.taxId),
        address: blankToNull(data.address),
        postalCode: blankToNull(data.postalCode),
        city: blankToNull(data.city),
        municipality: blankToNull(data.municipality),
        phone: blankToNull(data.phone),
        email: blankToNull(data.email),
        launchOn,
        visitHoursStart: data.visitHoursStart,
        visitHoursEnd: data.visitHoursEnd,
        ...colors,
        logoAttachmentId,
      })
      const saved = await lockFacilityIdentityRow(tx, principal.facilityId)
      if (!saved) throw new HttpError(401, 'sessão inválida')
      // ADR-0004: ficha, anexo e auditoria na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'facility.identity.update',
        entityType: 'facility',
        entityId: principal.facilityId,
        before: auditIdentity(current),
        after: auditIdentity(saved),
      })
    })
  } catch (error) {
    if (stagedKey) await createStorage().delete(stagedKey).catch(() => undefined)
    throw error
  }
  return readFacilityIdentity(token)
}

export async function addFacilityHoliday(token: string | null, input: unknown): Promise<FacilityHoliday[]> {
  const principal = await authorize(token)
  const data = parseInput(addHolidaySchema, input)
  assertIsoDate(data.holidayDate)
  if (!holidayScopeOrNull(data.scope)) throw new HttpError(400, 'dados inválidos')
  try {
    return await withTransaction(async (tx) => {
      const inserted = await insertHoliday(tx, principal.facilityId, data)
      if (!inserted) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o feriado e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'facility.holiday.create',
        entityType: 'facility_holiday',
        entityId: inserted.id,
        after: { holidayDate: inserted.holiday_date, name: inserted.name, scope: inserted.scope },
      })
      const rows = await listHolidayRowsInTransaction(tx, principal.facilityId)
      return rows.map(toHoliday)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(400, 'já existe um feriado nesta data')
    throw error
  }
}

export async function removeFacilityHoliday(token: string | null, input: unknown): Promise<FacilityHoliday[]> {
  const principal = await authorize(token)
  const data = parseInput(removeHolidaySchema, input)
  return withTransaction(async (tx) => {
    const removed = await deleteHoliday(tx, principal.facilityId, data.holidayId)
    if (!removed) throw new HttpError(400, 'feriado não encontrado')
    // ADR-0004: a remoção e a auditoria gravam-se juntas.
    await writeAudit(tx, {
      facilityId: principal.facilityId,
      actorStaffId: principal.staffId,
      action: 'facility.holiday.delete',
      entityType: 'facility_holiday',
      entityId: removed.id,
      before: { holidayDate: removed.holiday_date, name: removed.name, scope: removed.scope },
    })
    const rows = await listHolidayRowsInTransaction(tx, principal.facilityId)
    return rows.map(toHoliday)
  })
}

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

function asStatus(value: string): RoomStatus {
  const parsed = roomStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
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

function toRoomType(row: RoomTypeRow): RoomType {
  return { id: row.id, name: row.name, defaultCapacity: row.default_capacity }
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

const PRICING_PERMISSION = 'config.pricing.manage'

async function authorizePricing(token: string | null) {
  // ADR-0003: config.pricing.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: PRICING_PERMISSION,
  })
}

function uniquePricingMessage(error: unknown): string | null {
  if (!isUniqueViolation(error)) return null
  const table = (error as { table?: unknown }).table
  if (table === 'resident_types') return 'já existe um tipo de utente com este nome'
  if (table === 'pricing_matrix') return 'já existe um preço para este tipo de quarto e tipo de utente'
  if (table === 'extra_service_catalog') return 'já existe um extra com este nome'
  return 'dados inválidos'
}

function rethrowPricing(error: unknown): never {
  const unique = uniquePricingMessage(error)
  if (unique) throw new HttpError(400, unique)
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23503' || code === '23514') throw new HttpError(400, 'dados inválidos')
  }
  throw error
}

function toResidentType(row: ResidentTypeRow): ResidentType {
  return { id: row.id, name: row.name, description: row.description, active: row.active }
}

function toPrice(row: PriceRow): PriceCell {
  return {
    id: row.id,
    roomTypeId: row.room_type_id,
    roomTypeName: row.room_type_name,
    residentTypeId: row.resident_type_id,
    residentTypeName: row.resident_type_name,
    monthlyCents: centsFromDb(row.monthly_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
  }
}

function toExtra(row: ExtraRow): ExtraService {
  return {
    id: row.id,
    name: row.name,
    defaultCents: centsFromDb(row.default_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
    active: row.active,
  }
}

function residentAudit(row: ResidentTypeRow) {
  return { name: row.name, description: row.description, active: row.active }
}

function priceAudit(row: PriceWriteRow) {
  return {
    roomTypeId: row.room_type_id,
    residentTypeId: row.resident_type_id,
    monthlyCents: centsFromDb(row.monthly_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
  }
}

function extraAudit(row: ExtraRow) {
  return {
    name: row.name,
    defaultCents: centsFromDb(row.default_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
    active: row.active,
  }
}

async function loadPricing(facilityId: string): Promise<Pricing> {
  const [residentTypes, roomTypes, prices, extras] = await Promise.all([
    listResidentTypeRows(facilityId),
    listRoomTypeRows(facilityId),
    listPriceRows(facilityId),
    listExtraRows(facilityId),
  ])
  return {
    residentTypes: residentTypes.map(toResidentType),
    roomTypes: roomTypes.map(toRoomType),
    prices: prices.map(toPrice),
    extras: extras.map(toExtra),
  }
}

export async function readPricing(token: string | null): Promise<Pricing> {
  const principal = await authorizePricing(token)
  return loadPricing(principal.facilityId)
}

export async function saveResidentType(token: string | null, input: unknown): Promise<Pricing> {
  const principal = await authorizePricing(token)
  const data = parseInput(saveResidentTypeSchema, input)
  const description = blankToNull(data.description)
  try {
    await withTransaction(async (tx) => {
      const payload = { name: data.name, description, active: data.active }
      if (data.id) {
        const current = await lockResidentType(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'tipo de utente não encontrado')
        const saved = await updateResidentType(tx, principal.facilityId, data.id, payload)
        if (!saved) throw new HttpError(400, 'tipo de utente não encontrado')
        // ADR-0004: o tipo de utente e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'resident_type.update',
          entityType: 'resident_type',
          entityId: saved.id,
          before: residentAudit(current),
          after: residentAudit(saved),
        })
        return
      }
      const saved = await insertResidentType(tx, principal.facilityId, payload)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o tipo de utente e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'resident_type.create',
        entityType: 'resident_type',
        entityId: saved.id,
        after: residentAudit(saved),
      })
    })
  } catch (error) {
    rethrowPricing(error)
  }
  return readPricing(token)
}

export async function savePrice(token: string | null, input: unknown): Promise<Pricing> {
  const principal = await authorizePricing(token)
  const data = parseInput(savePriceSchema, input)
  // ADR-0005: a mensalidade entra na transação já como cêntimos inteiros.
  const monthlyCents = assertCents(data.monthlyCents)
  const taxRateBps = assertTaxRateBps(data.taxRateBps)
  const exemptionReason = blankToNull(data.exemptionReason)
  const payload = {
    roomTypeId: data.roomTypeId,
    residentTypeId: data.residentTypeId,
    monthlyCents,
    taxRateBps,
    exemptionReason,
  }
  try {
    await withTransaction(async (tx) => {
      const roomType = await lockRoomType(tx, principal.facilityId, data.roomTypeId)
      if (!roomType) throw new HttpError(400, 'tipo de quarto não encontrado')
      const residentType = await lockResidentType(tx, principal.facilityId, data.residentTypeId)
      if (!residentType) throw new HttpError(400, 'tipo de utente não encontrado')
      if (data.id) {
        const current = await lockPrice(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'preço não encontrado')
        const saved = await updatePrice(tx, principal.facilityId, data.id, payload)
        if (!saved) throw new HttpError(400, 'preço não encontrado')
        // ADR-0004: o preço e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'pricing_matrix.update',
          entityType: 'pricing_matrix',
          entityId: saved.id,
          before: priceAudit(current),
          after: priceAudit(saved),
        })
        return
      }
      const saved = await insertPrice(tx, principal.facilityId, payload)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o preço e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'pricing_matrix.create',
        entityType: 'pricing_matrix',
        entityId: saved.id,
        after: priceAudit(saved),
      })
    })
  } catch (error) {
    rethrowPricing(error)
  }
  return readPricing(token)
}

export async function saveExtra(token: string | null, input: unknown): Promise<Pricing> {
  const principal = await authorizePricing(token)
  const data = parseInput(saveExtraSchema, input)
  // ADR-0005: o extra entra na transação já como cêntimos inteiros.
  const defaultCents = assertCents(data.defaultCents)
  const taxRateBps = assertTaxRateBps(data.taxRateBps)
  const exemptionReason = blankToNull(data.exemptionReason)
  const payload = { name: data.name, defaultCents, taxRateBps, exemptionReason, active: data.active }
  try {
    await withTransaction(async (tx) => {
      if (data.id) {
        const current = await lockExtra(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'extra não encontrado')
        const saved = await updateExtra(tx, principal.facilityId, data.id, payload)
        if (!saved) throw new HttpError(400, 'extra não encontrado')
        // ADR-0004: o extra e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'extra_service.update',
          entityType: 'extra_service',
          entityId: saved.id,
          before: extraAudit(current),
          after: extraAudit(saved),
        })
        return
      }
      const saved = await insertExtra(tx, principal.facilityId, payload)
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o extra e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'extra_service.create',
        entityType: 'extra_service',
        entityId: saved.id,
        after: extraAudit(saved),
      })
    })
  } catch (error) {
    rethrowPricing(error)
  }
  return readPricing(token)
}

const CLINICAL_PERMISSION = 'config.clinical_mode.manage'
const RBAC_PERMISSION = 'config.rbac.manage'

async function authorizeClinical(token: string | null) {
  // ADR-0003: config.clinical_mode.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: CLINICAL_PERMISSION,
  })
}

async function authorizeRbac(token: string | null) {
  // ADR-0003: config.rbac.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: RBAC_PERMISSION,
  })
}

function rethrowClinicalRh(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23505' || code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

function asClinicalMode(value: string): ClinicalNoteMode {
  const parsed = clinicalNoteModeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'modo SOAP inválido')
  return parsed.data
}

function asDestination(value: string): OvertimeDestination {
  const parsed = overtimeDestinationSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'destino de horas extra inválido')
  return parsed.data
}

function clinicalAudit(row: ClinicalSettingsRow) {
  return {
    clinicalNoteMode: row.clinical_note_mode,
    vitalSysHigh: Number(row.vital_sys_high),
    vitalSysLow: Number(row.vital_sys_low),
    vitalDiaHigh: Number(row.vital_dia_high),
    vitalGlucoseHigh: Number(row.vital_glucose_high),
    vitalGlucoseLow: Number(row.vital_glucose_low),
    vitalTempHighTenths: Number(row.vital_temp_high_tenths),
  }
}

function toClinical(row: ClinicalSettingsRow): ClinicalSettings {
  const audit = clinicalAudit(row)
  const mode = assertClinicalMode(asClinicalMode(audit.clinicalNoteMode))
  const vitals = assertVitalThresholds({
    sysHigh: audit.vitalSysHigh,
    sysLow: audit.vitalSysLow,
    diaHigh: audit.vitalDiaHigh,
    glucoseHigh: audit.vitalGlucoseHigh,
    glucoseLow: audit.vitalGlucoseLow,
    tempHighTenths: audit.vitalTempHighTenths,
  })
  return {
    clinicalNoteMode: mode,
    vitalSysHigh: vitals.sysHigh,
    vitalSysLow: vitals.sysLow,
    vitalDiaHigh: vitals.diaHigh,
    vitalGlucoseHigh: vitals.glucoseHigh,
    vitalGlucoseLow: vitals.glucoseLow,
    vitalTempHighTenths: vitals.tempHighTenths,
  }
}

function rhAudit(row: RhSettingsRow) {
  return {
    payrollCutoffDay: Number(row.payroll_cutoff_day),
    scaleRetroactiveDays: Number(row.scale_retroactive_days),
    attendanceToleranceMin: Number(row.attendance_tolerance_min),
    nightShiftStart: row.night_shift_start,
    nightShiftEnd: row.night_shift_end,
    overtimeDestination: row.overtime_destination,
  }
}

function toRole(row: OvertimeRoleRow): OvertimeRole {
  return { id: row.id, name: row.name, approver: row.approver === true }
}

function sameRoleIds(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const wanted = new Set(right.map((id) => id.toLowerCase()))
  return left.every((id) => wanted.has(id.toLowerCase()))
}

async function loadClinical(facilityId: string): Promise<ClinicalSettings> {
  const row = await readClinicalSettingsRow(facilityId)
  if (!row) throw new HttpError(400, 'configuração do lar em falta')
  return toClinical(row)
}

async function loadRh(facilityId: string): Promise<RhConfig> {
  const row = await readRhSettingsRow(facilityId)
  if (!row) throw new HttpError(400, 'configuração do lar em falta')
  const audit = rhAudit(row)
  const night = assertNightWindow(audit.nightShiftStart, audit.nightShiftEnd)
  const roles = await listOvertimeRoleRows(facilityId)
  return {
    payrollCutoffDay: assertPayrollCutoffDay(audit.payrollCutoffDay),
    scaleRetroactiveDays: assertScaleRetroactiveDays(audit.scaleRetroactiveDays),
    attendanceToleranceMin: assertAttendanceToleranceMin(audit.attendanceToleranceMin),
    nightShiftStart: night.start,
    nightShiftEnd: night.end,
    overtimeDestination: assertOvertimeDestination(asDestination(audit.overtimeDestination)),
    roles: roles.map(toRole),
  }
}

export async function readClinicalSettings(token: string | null): Promise<ClinicalSettings> {
  const principal = await authorizeClinical(token)
  return loadClinical(principal.facilityId)
}

export async function saveClinicalSettings(token: string | null, input: unknown): Promise<ClinicalSettings> {
  const principal = await authorizeClinical(token)
  const data = parseInput(saveClinicalSettingsSchema, input)
  const clinicalNoteMode = assertClinicalMode(data.clinicalNoteMode)
  const vitals = assertVitalThresholds({
    sysHigh: data.vitalSysHigh,
    sysLow: data.vitalSysLow,
    diaHigh: data.vitalDiaHigh,
    glucoseHigh: data.vitalGlucoseHigh,
    glucoseLow: data.vitalGlucoseLow,
    tempHighTenths: data.vitalTempHighTenths,
  })
  try {
    await withTransaction(async (tx) => {
      const current = await lockClinicalSettings(tx, principal.facilityId)
      if (!current) throw new HttpError(400, 'configuração do lar em falta')
      const saved = await updateClinicalSettings(tx, principal.facilityId, {
        clinicalNoteMode,
        vitalSysHigh: vitals.sysHigh,
        vitalSysLow: vitals.sysLow,
        vitalDiaHigh: vitals.diaHigh,
        vitalGlucoseHigh: vitals.glucoseHigh,
        vitalGlucoseLow: vitals.glucoseLow,
        vitalTempHighTenths: vitals.tempHighTenths,
      })
      if (!saved) throw new HttpError(400, 'configuração do lar em falta')
      // ADR-0004: o modo SOAP, os limiares e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'clinical_settings.update',
        entityType: 'facility_settings',
        entityId: principal.facilityId,
        before: clinicalAudit(current),
        after: clinicalAudit(saved),
      })
    })
  } catch (error) {
    rethrowClinicalRh(error)
  }
  return readClinicalSettings(token)
}

export async function readRhConfig(token: string | null): Promise<RhConfig> {
  const principal = await authorizeRbac(token)
  return loadRh(principal.facilityId)
}

export async function saveRhConfig(token: string | null, input: unknown): Promise<RhConfig> {
  const principal = await authorizeRbac(token)
  const data = parseInput(saveRhConfigSchema, input)
  // ADR-0007: o ciclo usa o dia de corte gravado, entre 1 e 31.
  const payrollCutoffDay = assertPayrollCutoffDay(data.payrollCutoffDay)
  const scaleRetroactiveDays = assertScaleRetroactiveDays(data.scaleRetroactiveDays)
  const attendanceToleranceMin = assertAttendanceToleranceMin(data.attendanceToleranceMin)
  const night = assertNightWindow(data.nightShiftStart, data.nightShiftEnd)
  const overtimeDestination = assertOvertimeDestination(data.overtimeDestination)
  const approverRoleIds = assertApproverRoleIds(data.approverRoleIds)
  try {
    await withTransaction(async (tx) => {
      const current = await lockRhSettings(tx, principal.facilityId)
      if (!current) throw new HttpError(400, 'configuração do lar em falta')
      const saved = await updateRhSettings(tx, principal.facilityId, {
        payrollCutoffDay,
        scaleRetroactiveDays,
        attendanceToleranceMin,
        nightShiftStart: night.start,
        nightShiftEnd: night.end,
        overtimeDestination,
      })
      if (!saved) throw new HttpError(400, 'configuração do lar em falta')
      const grants = await replaceOvertimeApprovers(tx, principal.facilityId, approverRoleIds)
      if (!sameRoleIds(grants.after, approverRoleIds)) throw new HttpError(400, 'perfil não encontrado')
      // ADR-0004: o corte, o destino e os aprovadores gravam-se na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'rh_settings.update',
        entityType: 'facility_settings',
        entityId: principal.facilityId,
        before: rhAudit(current),
        after: rhAudit(saved),
      })
      // ADR-0007: só a permissão rh.overtime.approve muda, e fica auditada.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'overtime_approvers.update',
        entityType: 'role_permissions',
        entityId: principal.facilityId,
        before: { permission: 'rh.overtime.approve', roleIds: grants.before },
        after: { permission: 'rh.overtime.approve', roleIds: grants.after },
      })
    })
  } catch (error) {
    rethrowClinicalRh(error)
  }
  return readRhConfig(token)
}
