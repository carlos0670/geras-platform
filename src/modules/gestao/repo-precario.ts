import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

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
