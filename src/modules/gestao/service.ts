import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission, type Principal } from '../../core/auth/require-permission.ts'
import type { TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { createStorage } from '../../core/storage/index.ts'
import * as repo from './repo.ts'
import { inspectLogo, logoFileName } from './rules.ts'
import {
  createHolidaySchema,
  deleteHolidaySchema,
  updateFacilityBrandSchema,
  updateFacilityProfileSchema,
  uploadFacilityLogoSchema,
  type FacilityBrandInput,
} from './schemas.ts'
import type { FacilityHoliday, FacilityIdentity, HolidayScope } from './types.ts'

const LOGO_URL_SECONDS = 30 * 60

export type SessionActor = {
  token: string | null
}

function readSchema<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? 'dados inválidos')
  }
  return parsed.data
}

async function authorize(actor: SessionActor): Promise<Principal> {
  // ADR-0003: sessão, área work e permissão atómica antes de qualquer escrita.
  return requirePermission({
    token: actor.token,
    area: 'work',
    permission: 'config.facility.manage',
  })
}

function blank(value: string | null): string {
  return value ?? ''
}

function asScope(value: string): HolidayScope {
  if (value === 'nacional' || value === 'municipal' || value === 'lar') return value
  throw new Error('âmbito de feriado inválido')
}

function present(record: repo.FacilityRecord, logoUrl: string | null): FacilityIdentity {
  const row = record.facility
  const holidays: FacilityHoliday[] = record.holidays.map((holiday) => ({
    id: holiday.id,
    holidayDate: holiday.holiday_date,
    name: holiday.name,
    scope: asScope(holiday.scope),
  }))
  return {
    name: row.name,
    legalName: blank(row.legal_name),
    taxId: blank(row.tax_id),
    address: blank(row.address),
    postalCode: blank(row.postal_code),
    city: blank(row.city),
    municipality: blank(row.municipality),
    phone: blank(row.phone),
    email: blank(row.email),
    invoiceSeriesPrefix: row.invoice_series_prefix,
    launchOn: blank(row.launch_on),
    visitHoursStart: row.visit_hours_start,
    visitHoursEnd: row.visit_hours_end,
    brandPrimaryHex: row.brand_primary_hex,
    brandPrimaryDeepHex: row.brand_primary_deep_hex,
    brandSubtleHex: row.brand_subtle_hex,
    brandPaperHex: row.brand_paper_hex,
    logoUrl,
    holidays,
  }
}

async function signLogo(storageKey: string | null): Promise<string | null> {
  if (!storageKey) return null
  return createStorage().getSignedUrl(storageKey, LOGO_URL_SECONDS)
}

function profileSnapshot(row: repo.FacilityRow) {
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
  }
}

function brandSnapshot(row: repo.FacilityRow) {
  return {
    brandPrimaryHex: row.brand_primary_hex,
    brandPrimaryDeepHex: row.brand_primary_deep_hex,
    brandSubtleHex: row.brand_subtle_hex,
    brandPaperHex: row.brand_paper_hex,
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === '23505'
}

export async function getFacilityIdentity(ctx: TenantContext): Promise<FacilityIdentity> {
  // ADR-0002: o facility_id chega do contexto da sessão, não do cliente.
  const record = await repo.getFacilityIdentity(ctx)
  if (!record) throw new HttpError(404, 'lar não encontrado')
  return present(record, await signLogo(record.logoStorageKey))
}

export async function updateFacilityProfile(actor: SessionActor, input: unknown): Promise<FacilityIdentity> {
  const parsed = readSchema(updateFacilityProfileSchema, input)
  const principal = await authorize(actor)
  const ctx = { facilityId: principal.facilityId }
  await withTransaction(async (tx) => {
    // ADR-0004: o perfil e a auditoria gravam-se juntos ou não gravam.
    const before = await repo.readFacility(tx, ctx)
    if (!before) throw new HttpError(404, 'lar não encontrado')
    const after = await repo.updateFacilityProfile(tx, ctx, parsed)
    if (!after) throw new HttpError(404, 'lar não encontrado')
    await writeAudit(tx, {
      facilityId: principal.facilityId,
      actorStaffId: principal.staffId,
      action: 'facility.profile.update',
      entityType: 'facility',
      entityId: principal.facilityId,
      before: profileSnapshot(before),
      after: profileSnapshot(after),
    })
  })
  return getFacilityIdentity(ctx)
}

export async function updateFacilityBrand(actor: SessionActor, input: unknown): Promise<FacilityIdentity> {
  const parsed: FacilityBrandInput = readSchema(updateFacilityBrandSchema, input)
  const principal = await authorize(actor)
  const ctx = { facilityId: principal.facilityId }
  await withTransaction(async (tx) => {
    // ADR-0004
    const before = await repo.readFacility(tx, ctx)
    if (!before) throw new HttpError(404, 'lar não encontrado')
    const after = await repo.updateFacilityBrand(tx, ctx, parsed)
    if (!after) throw new HttpError(404, 'lar não encontrado')
    await writeAudit(tx, {
      facilityId: principal.facilityId,
      actorStaffId: principal.staffId,
      action: 'facility.brand.update',
      entityType: 'facility',
      entityId: principal.facilityId,
      before: brandSnapshot(before),
      after: brandSnapshot(after),
    })
  })
  return getFacilityIdentity(ctx)
}

export async function uploadFacilityLogo(actor: SessionActor, input: unknown): Promise<FacilityIdentity> {
  const parsed = readSchema(uploadFacilityLogoSchema, input)
  const principal = await authorize(actor)
  const inspected = inspectLogo(parsed.base64Data, parsed.mimeType)
  if (!inspected.ok) throw new HttpError(400, inspected.message)
  const ctx = { facilityId: principal.facilityId }
  const storageKey = `facilities/${principal.facilityId}/logo/${randomUUID()}.${inspected.extension}`
  const storage = createStorage()
  let stored = false
  try {
    await withTransaction(async (tx) => {
      // ADR-0004: anexo, ponteiro do logotipo e auditoria na mesma transação.
      const before = await repo.readFacility(tx, ctx)
      if (!before) throw new HttpError(404, 'lar não encontrado')
      await storage.put(storageKey, inspected.buffer)
      stored = true
      const attachmentId = await repo.insertFacilityLogo(tx, ctx, {
        storageKey,
        originalName: logoFileName(parsed.originalName),
        mimeType: inspected.mimeType,
        sizeBytes: inspected.buffer.length,
        uploadedBy: principal.staffId,
      })
      if (!attachmentId) throw new HttpError(404, 'lar não encontrado')
      await repo.setFacilityLogo(tx, ctx, attachmentId)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'facility.logo.upload',
        entityType: 'facility',
        entityId: principal.facilityId,
        before: { brandLogoAttachmentId: before.brand_logo_attachment_id },
        after: {
          brandLogoAttachmentId: attachmentId,
          storageKey,
          mimeType: inspected.mimeType,
          sizeBytes: inspected.buffer.length,
        },
      })
    })
  } catch (error) {
    if (stored) await storage.delete(storageKey).catch(() => undefined)
    throw error
  }
  return getFacilityIdentity(ctx)
}

export async function removeFacilityLogo(actor: SessionActor): Promise<FacilityIdentity> {
  const principal = await authorize(actor)
  const ctx = { facilityId: principal.facilityId }
  await withTransaction(async (tx) => {
    // ADR-0004
    const before = await repo.readFacility(tx, ctx)
    if (!before) throw new HttpError(404, 'lar não encontrado')
    if (!before.brand_logo_attachment_id) return
    await repo.clearFacilityLogo(tx, ctx)
    await writeAudit(tx, {
      facilityId: principal.facilityId,
      actorStaffId: principal.staffId,
      action: 'facility.logo.remove',
      entityType: 'facility',
      entityId: principal.facilityId,
      before: { brandLogoAttachmentId: before.brand_logo_attachment_id },
      after: { brandLogoAttachmentId: null },
    })
  })
  return getFacilityIdentity(ctx)
}

export async function createHoliday(actor: SessionActor, input: unknown): Promise<FacilityIdentity> {
  const parsed = readSchema(createHolidaySchema, input)
  const principal = await authorize(actor)
  const ctx = { facilityId: principal.facilityId }
  try {
    await withTransaction(async (tx) => {
      // ADR-0004
      let created: repo.HolidayRow | null
      try {
        created = await repo.insertHoliday(tx, ctx, parsed)
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Já existe um feriado nesta data.')
        throw error
      }
      if (!created) throw new HttpError(404, 'lar não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'facility.holiday.create',
        entityType: 'facility_holiday',
        entityId: created.id,
        before: null,
        after: {
          id: created.id,
          holidayDate: created.holiday_date,
          name: created.name,
          scope: created.scope,
        },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, 'Já existe um feriado nesta data.')
    throw error
  }
  return getFacilityIdentity(ctx)
}

export async function deleteHoliday(actor: SessionActor, id: unknown): Promise<FacilityIdentity> {
  const parsed = readSchema(deleteHolidaySchema, { id })
  const principal = await authorize(actor)
  const ctx = { facilityId: principal.facilityId }
  await withTransaction(async (tx) => {
    // ADR-0004
    const removed = await repo.deleteHoliday(tx, ctx, parsed.id)
    if (!removed) throw new HttpError(404, 'Feriado não encontrado.')
    await writeAudit(tx, {
      facilityId: principal.facilityId,
      actorStaffId: principal.staffId,
      action: 'facility.holiday.delete',
      entityType: 'facility_holiday',
      entityId: removed.id,
      before: {
        id: removed.id,
        holidayDate: removed.holiday_date,
        name: removed.name,
        scope: removed.scope,
      },
      after: null,
    })
  })
  return getFacilityIdentity(ctx)
}
