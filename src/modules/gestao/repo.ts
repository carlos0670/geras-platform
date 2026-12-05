import type { QueryResultRow } from 'pg'
import { loadEnv } from '../../config/env.ts'
import { query, queryInTransaction, type TenantContext } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import type { FacilityBrandInput, FacilityProfileInput, HolidayInput } from './schemas.ts'
import type { HolidayScope } from './types.ts'

export type FacilityRow = {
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
  brand_logo_attachment_id: string | null
  brand_primary_hex: string
  brand_primary_deep_hex: string
  brand_subtle_hex: string
  brand_paper_hex: string
}

export type HolidayRow = {
  id: string
  holiday_date: string
  name: string
  scope: HolidayScope
}

export type FacilityRecord = {
  facility: FacilityRow
  holidays: HolidayRow[]
  logoStorageKey: string | null
}

type SqlRunner = <T extends QueryResultRow>(sql: string, params?: readonly unknown[]) => Promise<T[]>

const FACILITY_SQL = `
  SELECT name,
         legal_name,
         tax_id,
         address,
         postal_code,
         city,
         municipality,
         phone,
         email,
         invoice_series_prefix,
         to_char(launch_on, 'YYYY-MM-DD') AS launch_on,
         to_char(visit_hours_start, 'HH24:MI') AS visit_hours_start,
         to_char(visit_hours_end, 'HH24:MI') AS visit_hours_end,
         brand_logo_attachment_id::text AS brand_logo_attachment_id,
         brand_primary_hex,
         brand_primary_deep_hex,
         brand_subtle_hex,
         brand_paper_hex
  FROM facilities
  WHERE id = $1
`

const HOLIDAY_SQL = `
  SELECT id::text AS id,
         to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date,
         name,
         scope
  FROM facility_holidays
  WHERE facility_id = $1
  ORDER BY holiday_date ASC
`

function textOrNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

async function oneFacility(run: SqlRunner): Promise<FacilityRow | null> {
  // ADR-0002: facilities só pela id da sessão já validada.
  const rows = await run<FacilityRow>(FACILITY_SQL)
  return rows[0] ?? null
}

async function holidayRows(run: SqlRunner): Promise<HolidayRow[]> {
  // ADR-0002
  return run<HolidayRow>(HOLIDAY_SQL)
}

function poolRun(ctx: TenantContext): SqlRunner {
  return (sql, params = []) => query(ctx, sql, params)
}

function txRun(tx: Transaction, ctx: TenantContext): SqlRunner {
  return (sql, params = []) => queryInTransaction(tx, ctx, sql, params)
}

export async function readFacility(tx: Transaction, ctx: TenantContext): Promise<FacilityRow | null> {
  return oneFacility(txRun(tx, ctx))
}

export async function getFacilityIdentity(ctx: TenantContext): Promise<FacilityRecord | null> {
  const run = poolRun(ctx)
  const facility = await oneFacility(run)
  if (!facility) return null
  const holidays = await holidayRows(run)
  let logoStorageKey: string | null = null
  if (facility.brand_logo_attachment_id) {
    // ADR-0002
    const logos = await run<{ storage_key: string }>(
      `SELECT storage_key
       FROM attachments
       WHERE facility_id = $1 AND id = $2 AND entity_type = 'facility_logo'`,
      [facility.brand_logo_attachment_id],
    )
    logoStorageKey = logos[0]?.storage_key ?? null
  }
  return { facility, holidays, logoStorageKey }
}

export async function updateFacilityProfile(
  tx: Transaction,
  ctx: TenantContext,
  input: FacilityProfileInput,
): Promise<FacilityRow | null> {
  // ADR-0002: o id é o facility_id da sessão, nunca um valor do body.
  const rows = await queryInTransaction<FacilityRow>(
    tx,
    ctx,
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
         launch_on = $12,
         visit_hours_start = $13,
         visit_hours_end = $14,
         updated_at = now()
     WHERE id = $1
     RETURNING name,
               legal_name,
               tax_id,
               address,
               postal_code,
               city,
               municipality,
               phone,
               email,
               invoice_series_prefix,
               to_char(launch_on, 'YYYY-MM-DD') AS launch_on,
               to_char(visit_hours_start, 'HH24:MI') AS visit_hours_start,
               to_char(visit_hours_end, 'HH24:MI') AS visit_hours_end,
               brand_logo_attachment_id::text AS brand_logo_attachment_id,
               brand_primary_hex,
               brand_primary_deep_hex,
               brand_subtle_hex,
               brand_paper_hex`,
    [
      input.name,
      textOrNull(input.legalName),
      textOrNull(input.taxId),
      textOrNull(input.address),
      textOrNull(input.postalCode),
      textOrNull(input.city),
      textOrNull(input.municipality),
      textOrNull(input.phone),
      textOrNull(input.email),
      input.invoiceSeriesPrefix,
      textOrNull(input.launchOn),
      input.visitHoursStart,
      input.visitHoursEnd,
    ],
  )
  return rows[0] ?? null
}

export async function updateFacilityBrand(
  tx: Transaction,
  ctx: TenantContext,
  input: FacilityBrandInput,
): Promise<FacilityRow | null> {
  // ADR-0002
  const rows = await queryInTransaction<FacilityRow>(
    tx,
    ctx,
    `UPDATE facilities
     SET brand_primary_hex = $2,
         brand_primary_deep_hex = $3,
         brand_subtle_hex = $4,
         brand_paper_hex = $5,
         updated_at = now()
     WHERE id = $1
     RETURNING name,
               legal_name,
               tax_id,
               address,
               postal_code,
               city,
               municipality,
               phone,
               email,
               invoice_series_prefix,
               to_char(launch_on, 'YYYY-MM-DD') AS launch_on,
               to_char(visit_hours_start, 'HH24:MI') AS visit_hours_start,
               to_char(visit_hours_end, 'HH24:MI') AS visit_hours_end,
               brand_logo_attachment_id::text AS brand_logo_attachment_id,
               brand_primary_hex,
               brand_primary_deep_hex,
               brand_subtle_hex,
               brand_paper_hex`,
    [
      input.brandPrimaryHex.toLowerCase(),
      input.brandPrimaryDeepHex.toLowerCase(),
      input.brandSubtleHex.toLowerCase(),
      input.brandPaperHex.toLowerCase(),
    ],
  )
  return rows[0] ?? null
}

export async function insertFacilityLogo(
  tx: Transaction,
  ctx: TenantContext,
  input: {
    storageKey: string
    originalName: string
    mimeType: string
    sizeBytes: number
    uploadedBy: string
  },
): Promise<string | null> {
  // ADR-0002: facility_id e entity_id são o lar da sessão.
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    ctx,
    `INSERT INTO attachments (
       facility_id, storage_driver, storage_key, original_name, mime_type, size_bytes,
       entity_type, entity_id, uploaded_by
     ) VALUES ($1, $2, $3, $4, $5, $6, 'facility_logo', $1, $7)
     RETURNING id::text AS id`,
    [loadEnv().storageDriver, input.storageKey, input.originalName, input.mimeType, input.sizeBytes, input.uploadedBy],
  )
  return rows[0]?.id ?? null
}

export async function setFacilityLogo(
  tx: Transaction,
  ctx: TenantContext,
  attachmentId: string,
): Promise<void> {
  // ADR-0002
  await queryInTransaction(
    tx,
    ctx,
    `UPDATE facilities
     SET brand_logo_attachment_id = $2, updated_at = now()
     WHERE id = $1`,
    [attachmentId],
  )
}

export async function clearFacilityLogo(tx: Transaction, ctx: TenantContext): Promise<void> {
  // ADR-0002
  await queryInTransaction(
    tx,
    ctx,
    `UPDATE facilities
     SET brand_logo_attachment_id = NULL, updated_at = now()
     WHERE id = $1`,
  )
}

export async function insertHoliday(
  tx: Transaction,
  ctx: TenantContext,
  input: HolidayInput,
): Promise<HolidayRow | null> {
  // ADR-0002
  const rows = await queryInTransaction<HolidayRow>(
    tx,
    ctx,
    `INSERT INTO facility_holidays (facility_id, holiday_date, name, scope)
     VALUES ($1, $2, $3, $4)
     RETURNING id::text AS id,
               to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date,
               name,
               scope`,
    [input.holidayDate, input.name, input.scope],
  )
  return rows[0] ?? null
}

export async function deleteHoliday(
  tx: Transaction,
  ctx: TenantContext,
  id: string,
): Promise<HolidayRow | null> {
  // ADR-0002: o id só apaga o feriado deste lar.
  const rows = await queryInTransaction<HolidayRow>(
    tx,
    ctx,
    `DELETE FROM facility_holidays
     WHERE facility_id = $1 AND id = $2
     RETURNING id::text AS id,
               to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date,
               name,
               scope`,
    [id],
  )
  return rows[0] ?? null
}
