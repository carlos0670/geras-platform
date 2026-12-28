import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission, type Principal } from '../../core/auth/require-permission.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { listResidentsForTenant, type ResidentFile } from '../clinica/service.ts'
import { readFinanceReference, type FinanceReference } from '../gestao/service.ts'
import {
  listChargeRows,
  listContractRows,
  listInvoiceIdsWithBaseLine,
  listInvoiceRows,
  listRecurringChargeRows,
  type ChargeRow,
  type InvoiceRow,
  type RecurringChargeRow,
} from './repo.ts'
import {
  assertCents,
  assertTaxRateBps,
  centsFromDb,
  lineNetCents,
  qtyFromDb,
  taxCents,
} from './rules.ts'
import {
  billingTimingSchema,
  contractStatusSchema,
  extrasModeSchema,
  invoiceStatusSchema,
  midMonthRuleSchema,
  type BillingBoard,
  type BillingTiming,
  type ChargeLine,
  type ChargeStatus,
  type ContractStatus,
  type ExtrasMode,
  type InvoiceStatus,
  type InvoiceView,
  type MidMonthRule,
  type RecurringChargeLine,
} from './schemas.ts'

export function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export async function authorize(token: string | null, permission: Permission): Promise<Principal> {
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: 'work', permission })
}

export async function authorizeFirst(token: string | null, permissions: readonly Permission[]): Promise<Principal> {
  let denied: unknown
  for (const permission of permissions) {
    try {
      return await authorize(token, permission)
    } catch (error) {
      denied = error
      if (!(error instanceof HttpError) || error.status === 401) throw error
    }
  }
  if (denied instanceof HttpError) throw denied
  throw new HttpError(403, 'permissão recusada')
}

export function rethrow(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    const table = (error as { table?: unknown }).table
    if (code === '23505' && table === 'contract_templates') throw new HttpError(400, 'já existe um modelo com este nome')
    if (code === '23505' && table === 'supply_items') throw new HttpError(400, 'já existe um artigo com este nome')
    if (code === '23505' && table === 'invoices') throw new HttpError(400, 'a numeração da fatura falhou')
    if (code === '23505' || code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

export function asTiming(value: string): BillingTiming {
  const parsed = billingTimingSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asExtras(value: string): ExtrasMode {
  const parsed = extrasModeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asMid(value: string): MidMonthRule {
  const parsed = midMonthRuleSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asContractStatus(value: string): ContractStatus {
  const parsed = contractStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asInvoiceStatus(value: string): InvoiceStatus {
  const parsed = invoiceStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asChargeStatus(value: string): ChargeStatus {
  if (value === 'pendente' || value === 'faturado' || value === 'cancelado') return value
  throw new HttpError(400, 'dados inválidos')
}

export function presentResident(resident: ResidentFile): boolean {
  return resident.status === 'ativo' || resident.status === 'internado'
}

export function moneySum(values: number[]): number {
  return values.reduce((sum, value) => assertCents(sum + value), 0)
}

export function impliedRate(subtotalCents: number, taxAmount: number): number {
  if (subtotalCents <= 0 || taxAmount <= 0) return 0
  const product = taxAmount * 10_000
  if (!Number.isSafeInteger(product)) return 0
  return Math.min(10_000, Math.floor((product + Math.floor(subtotalCents / 2)) / subtotalCents))
}

export function invoiceNumber(row: InvoiceRow): string | null {
  if (row.status === 'rascunho' || row.series === 'TMP') return null
  return `${row.series} ${row.ref_year}/${row.seq_number}`
}

export async function directory(facilityId: string): Promise<{ residents: ResidentFile[]; reference: FinanceReference }> {
  const [board, reference] = await Promise.all([
    listResidentsForTenant({ facilityId }),
    readFinanceReference({ facilityId }),
  ])
  return { residents: board.residents, reference }
}

export function chargeLine(row: ChargeRow, residentName: string): ChargeLine {
  return {
    id: row.id,
    residentId: row.resident_id,
    residentName,
    description: row.description,
    chargeDate: row.charge_date,
    quantityMilli: qtyFromDb(row.quantity),
    unitCents: centsFromDb(row.unit_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    totalCents: centsFromDb(row.total_cents),
    status: asChargeStatus(row.status),
  }
}

export function recurringLine(row: RecurringChargeRow, residentName: string): RecurringChargeLine {
  const quantityMilli = qtyFromDb(row.quantity)
  const unitCents = centsFromDb(row.unit_cents)
  return {
    id: row.id,
    residentId: row.resident_id,
    residentName,
    catalogItemId: row.catalog_item_id,
    description: row.description,
    quantityMilli,
    unitCents,
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
    totalCents: lineNetCents(quantityMilli, unitCents),
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    active: row.active === true,
  }
}

export async function loadBilling(facilityId: string): Promise<BillingBoard> {
  const [{ residents, reference }, contracts, charges, recurring, invoices, baseInvoiceIds] = await Promise.all([
    directory(facilityId),
    listContractRows(facilityId),
    listChargeRows(facilityId),
    listRecurringChargeRows(facilityId),
    listInvoiceRows(facilityId),
    listInvoiceIdsWithBaseLine(facilityId),
  ])
  const byId = new Map(residents.map((resident) => [resident.id, resident]))
  const baseSet = new Set(baseInvoiceIds)
  return {
    contracts: contracts.map((row) => ({
      id: row.id,
      residentId: row.resident_id,
      residentName: byId.get(row.resident_id)?.fullName ?? 'Utente',
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      dueDay: row.due_day,
      billingTiming: asTiming(row.billing_timing),
      midMonthRule: asMid(row.mid_month_rule),
      monthlyCents: centsFromDb(row.monthly_cents),
      taxRateBps: assertTaxRateBps(row.tax_rate_bps),
      exemptionReason: row.exemption_reason,
      status: asContractStatus(row.status),
    })),
    charges: charges.map((row) => chargeLine(row, byId.get(row.resident_id)?.fullName ?? 'Utente')),
    recurringCharges: recurring.map((row) => recurringLine(row, byId.get(row.resident_id)?.fullName ?? 'Utente')),
    invoices: invoices.map((row) => toInvoice(row, byId.get(row.resident_id), baseSet.has(row.id))),
    extras: reference.extras
      .filter((extra) => extra.active)
      .map((extra) => ({
        id: extra.id,
        name: extra.name,
        defaultCents: extra.defaultCents,
        taxRateBps: extra.taxRateBps,
        exemptionReason: extra.exemptionReason,
        isRecurringDefault: extra.isRecurringDefault,
      })),
    residents: residents.filter(presentResident).map((resident) => ({
      id: resident.id,
      name: resident.fullName,
      stayRegime: resident.stayRegime,
      financialResponsibleName: resident.families.find((item) => item.financialResponsible)?.fullName ?? null,
    })),
  }
}

export function toInvoice(row: InvoiceRow, resident: ResidentFile | undefined, hasBaseLine: boolean): InvoiceView {
  const family = resident?.families.find((item) => item.id === row.financial_family_id)
  return {
    id: row.id,
    number: invoiceNumber(row),
    residentId: row.resident_id,
    residentName: resident?.fullName ?? 'Utente',
    familyName: family?.fullName ?? 'Familiar',
    docType: row.doc_type === 'nota_credito' ? 'nota_credito' : 'fatura',
    refYear: row.ref_year,
    refMonth: row.ref_month,
    issuedOn: row.issued_on,
    dueOn: row.due_on,
    subtotalCents: centsFromDb(row.subtotal_cents),
    taxCents: centsFromDb(row.tax_cents),
    totalCents: centsFromDb(row.total_cents),
    paidCents: centsFromDb(row.paid_cents),
    status: asInvoiceStatus(row.status),
    taxRateBps: impliedRate(centsFromDb(row.subtotal_cents), centsFromDb(row.tax_cents)),
    phone: family?.phone ?? null,
    hasBaseLine,
  }
}
