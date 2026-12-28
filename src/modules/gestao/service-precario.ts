import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import {
  insertExtra,
  insertPrice,
  insertResidentType,
  listExtraRows,
  listPriceRows,
  listResidentTypeRows,
  listRoomTypeRows,
  lockExtra,
  lockPrice,
  lockResidentType,
  lockRoomType,
  updateExtra,
  updatePrice,
  updateResidentType,
  type ExtraRow,
  type PriceWriteRow,
  type ResidentTypeRow,
} from './repo.ts'
import { assertCents, assertTaxRateBps, blankToNull, centsFromDb } from './rules.ts'
import {
  saveExtraSchema,
  savePriceSchema,
  saveResidentTypeSchema,
  type Pricing,
  type ResidentType,
} from './schemas.ts'
import {
  parseInput,
  isUniqueViolation,
  toRoomType,
  toPrice,
  toExtra,
} from './service-comum.ts'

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
    isRecurringDefault: row.is_recurring_default === true,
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
  const payload = {
    name: data.name,
    defaultCents,
    taxRateBps,
    exemptionReason,
    isRecurringDefault: data.isRecurringDefault ?? false,
    active: data.active,
  }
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
