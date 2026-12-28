import { randomUUID } from 'node:crypto'
import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { hashToken } from '../../core/auth/token.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { loadEnv } from '../../config/env.ts'
import { createStorage } from '../../core/storage/index.ts'
import {
  deleteHoliday,
  findDevicesByTokenHash,
  insertHoliday,
  insertLogoAttachment,
  insertOwnedAttachment,
  readAttachmentKey,
  listAccessRoleRows,
  listAuditRows,
  listExtraRows,
  listFloorRows,
  listHolidayRows,
  listHolidayRowsInTransaction,
  listPriceRows,
  listResidentTypeRows,
  listRoomRows,
  lockFacilityIdentityRow,
  readClinicalSettingsRow,
  readFacilityIdentityRow,
  updateFacilityIdentity,
  type FacilityIdentityRow,
  type HolidayRow,
} from './repo.ts'
import {
  assertIsoDate,
  assertVisitWindow,
  blankToNull,
  decodeLogo,
  holidayScopeOrNull,
  normalizeHex,
  normalizeInvoiceSeries,
} from './rules.ts'
import {
  addHolidaySchema,
  holidayScopeSchema,
  removeHolidaySchema,
  saveFacilityIdentitySchema,
  type AuditTrail,
  type ClinicalReference,
  type FacilityHoliday,
  type FacilityIdentity,
  type FinanceReference,
  type HolidayScope,
  type RhReference,
  type StructureReference,
} from './schemas.ts'
import {
  parseInput,
  permissionList,
  isUniqueViolation,
  asStatus,
  toPrice,
  toExtra,
  toClinical,
  loadRh,
} from './service-comum.ts'

const FACILITY_PERMISSION = 'config.facility.manage'

async function authorize(token: string | null) {
  // ADR-0003: config.facility.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: FACILITY_PERMISSION,
  })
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
    invoiceSeriesPrefix: row.invoice_series_prefix,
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
    invoiceSeriesPrefix: row.invoice_series_prefix,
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
  const invoiceSeriesPrefix = normalizeInvoiceSeries(data.invoiceSeriesPrefix)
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
        invoiceSeriesPrefix,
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

const AUDIT_PERMISSION = 'config.audit.view'

async function authorizeAudit(token: string | null) {
  // ADR-0003: config.audit.view valida-se antes de ler a trilha.
  return requirePermission({
    token,
    area: 'work',
    permission: AUDIT_PERMISSION,
  })
}

async function loadAudit(facilityId: string): Promise<AuditTrail> {
  const rows = await listAuditRows(facilityId)
  return {
    entries: rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      reason: row.reason,
      createdAt: row.created_at,
    })),
  }
}

export async function readAuditTrail(token: string | null): Promise<AuditTrail> {
  const principal = await authorizeAudit(token)
  return loadAudit(principal.facilityId)
}

export async function readClinicalReference(ctx: TenantContext): Promise<ClinicalReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão clínica.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  const facilityId = requireFacilityId(ctx)
  const [settings, rooms, types] = await Promise.all([
    readClinicalSettingsRow(facilityId),
    listRoomRows(facilityId),
    listResidentTypeRows(facilityId),
  ])
  if (!settings) throw new HttpError(400, 'configuração do lar em falta')
  const clinical = toClinical(settings)
  return {
    clinicalNoteMode: clinical.clinicalNoteMode,
    vitalSysHigh: clinical.vitalSysHigh,
    vitalSysLow: clinical.vitalSysLow,
    vitalDiaHigh: clinical.vitalDiaHigh,
    vitalGlucoseHigh: clinical.vitalGlucoseHigh,
    vitalGlucoseLow: clinical.vitalGlucoseLow,
    vitalTempHighTenths: clinical.vitalTempHighTenths,
    rooms: rooms.map((row) => ({
      id: row.id,
      floorCode: row.floor_code,
      floorName: row.floor_name,
      allowsResidents: row.allows_residents === true,
      roomTypeName: row.room_type_name,
      code: row.code,
      capacity: Number(row.capacity),
      status: asStatus(row.status),
    })),
    residentTypes: types.map((row) => ({
      id: row.id,
      name: row.name,
      active: row.active === true,
    })),
  }
}

export async function readRhReference(ctx: TenantContext): Promise<RhReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão de RH.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  const facilityId = requireFacilityId(ctx)
  const [config, holidays, roles] = await Promise.all([
    loadRh(facilityId),
    listHolidayRows(facilityId),
    listAccessRoleRows(facilityId),
  ])
  return {
    payrollCutoffDay: config.payrollCutoffDay,
    scaleRetroactiveDays: config.scaleRetroactiveDays,
    attendanceToleranceMin: config.attendanceToleranceMin,
    nightShiftStart: config.nightShiftStart,
    nightShiftEnd: config.nightShiftEnd,
    overtimeDestination: config.overtimeDestination,
    holidays: holidays.map((row) => ({ date: row.holiday_date, name: row.name })),
    roles: roles.map((row) => {
      // ADR-0003: cuidador sai das permissões atómicas, já carregadas por listAccessRoleRows.
      const perms = new Set(permissionList(row.permissions))
      return {
        id: row.id,
        name: row.name,
        admin: row.code === 'admin',
        caregiver: perms.has('pda.record.create') && !perms.has('clinica.nursing.view'),
      }
    }),
  }
}

export async function readFinanceReference(ctx: TenantContext): Promise<FinanceReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão financeira.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  // ADR-0005: a série, a matriz e os extras saem em inteiros, sem permissão config.*.
  const facilityId = requireFacilityId(ctx)
  const [identity, rooms, floors, prices, extras] = await Promise.all([
    readFacilityIdentityRow(facilityId),
    listRoomRows(facilityId),
    listFloorRows(facilityId),
    listPriceRows(facilityId),
    listExtraRows(facilityId),
  ])
  if (!identity) throw new HttpError(400, 'configuração do lar em falta')
  return {
    invoiceSeriesPrefix: normalizeInvoiceSeries(identity.invoice_series_prefix),
    rooms: rooms.map((row) => ({
      id: row.id,
      roomTypeId: row.room_type_id,
      roomTypeName: row.room_type_name,
      code: row.code,
      floorName: row.floor_name,
    })),
    floors: floors.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    prices: prices.map(toPrice),
    extras: extras.map(toExtra),
  }
}

export async function readStructureReference(ctx: TenantContext): Promise<StructureReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão de instalações.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  const facilityId = requireFacilityId(ctx)
  const [floors, rooms] = await Promise.all([listFloorRows(facilityId), listRoomRows(facilityId)])
  return {
    floors: floors.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      allowsResidents: row.allows_residents === true,
      sortOrder: Number(row.sort_order),
    })),
    rooms: rooms.map((row) => ({
      id: row.id,
      floorId: row.floor_id,
      floorCode: row.floor_code,
      floorName: row.floor_name,
      allowsResidents: row.allows_residents === true,
      roomTypeName: row.room_type_name,
      code: row.code,
      capacity: Number(row.capacity),
      status: asStatus(row.status),
    })),
  }
}

export type AuthorizedKiosk = {
  facilityId: string
  deviceId: string
  label: string
}

export async function readAuthorizedKiosk(rawToken: string): Promise<AuthorizedKiosk | null> {
  // ADR-0006: só um aparelho PDA autorizado abre o quiosque. O bloqueio não fica no aparelho.
  // ADR-0002: o lar sai da linha do aparelho, nunca de um identificador no corpo.
  const token = rawToken.trim()
  if (token.length < 20 || token.length > 200) return null
  const rows = await findDevicesByTokenHash(hashToken(token))
  if (rows.length !== 1) return null
  const row = rows[0]!
  if (row.status !== 'authorized' || row.device_kind !== 'pda') return null
  return { facilityId: requireFacilityId({ facilityId: row.facility_id }), deviceId: row.id, label: row.label }
}

const DOCUMENT_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
} as const

export async function storeOwnedDocument(
  ctx: TenantContext & { actorStaffId: string },
  input: { originalName: string; mimeType: string; contentBase64: string; ownerId: string; entityType: string },
): Promise<{ attachmentId: string; url: string }> {
  const facilityId = requireFacilityId(ctx)
  const extension = DOCUMENT_MIME[input.mimeType as keyof typeof DOCUMENT_MIME]
  if (!extension) throw new HttpError(400, 'ficheiro não aceite')
  const bytes = Buffer.from(input.contentBase64, 'base64')
  if (bytes.length < 1 || bytes.length > 1_500_000) throw new HttpError(400, 'ficheiro não aceite')
  const attachmentId = randomUUID()
  const storageKey = `${facilityId}/documents/${attachmentId}.${extension}`
  await createStorage().put(storageKey, bytes)
  await withTransaction(async (tx) => {
    await insertOwnedAttachment(tx, {
      facilityId,
      attachmentId,
      storageDriver: loadEnv().storageDriver,
      storageKey,
      originalName: input.originalName.replace(/[/\\]/g, '').trim() || 'comprovativo',
      mimeType: input.mimeType,
      sizeBytes: bytes.length,
      staffId: ctx.actorStaffId,
      entityType: input.entityType,
      entityId: input.ownerId,
    })
  })
  return { attachmentId, url: await createStorage().getSignedUrl(storageKey, 20 * 60) }
}

export async function readOwnedDocumentUrl(ctx: TenantContext, attachmentId: string): Promise<string | null> {
  const facilityId = requireFacilityId(ctx)
  const row = await readAttachmentKey(facilityId, attachmentId)
  if (!row) return null
  try {
    return await createStorage().getSignedUrl(row.storage_key, 20 * 60)
  } catch {
    return null
  }
}

export type { ClinicalReference, FinanceReference, RhReference, StructureReference } from './schemas.ts'
export { readAccessProfiles, removeAccessProfile, saveAccessProfile } from './service-acessos.ts'
export { readSpaces, saveFloor, saveFloorType, saveRoom, saveRoomType } from './service-espacos.ts'
export { readPricing, saveExtra, savePrice, saveResidentType } from './service-precario.ts'
export { readClinicalSettings, readRhConfig, saveClinicalSettings, saveRhConfig } from './service-config-clinica-rh.ts'
export { readDevices, readIntegrations, registerDevice, saveIntegration, setDeviceStatus } from './service-aparelhos-integracoes.ts'
