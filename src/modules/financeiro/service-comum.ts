import { HttpError } from '../../core/auth/http-error.ts'
import { listSecondAuthorizers } from '../../core/auth/dual-authorization.ts'
import { requirePermission, type Principal } from '../../core/auth/require-permission.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { listResidentsForTenant, type ResidentFile } from '../clinica/service.ts'
import { readFinanceReference, readStaffNamesReference, type FinanceReference } from '../gestao/service.ts'
import {
  listAccountingClosingLineRows,
  listAccountingClosingRows,
  listChargeRows,
  listContractRows,
  listInvoiceIdsWithBaseLine,
  listInvoiceRows,
  listRecurringChargeRows,
  type AccountingClosingLineRow,
  type AccountingClosingRow,
  type ChargeRow,
  type InvoiceRow,
  type RecurringChargeRow,
  listPharmacyRows,
  listBillRows,
  listItemRows,
  listMovementRows,
  listRequestRows,
  listSupplierRows,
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
  type AccountingClosingLine,
  type AccountingClosingStatus,
  type AccountingClosingView,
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
  billStatusSchema,
  purchaseStatusSchema,
  supplyCategorySchema,
  type BillLine,
  type BillStatus,
  type MovementLine,
  type PurchaseBoard,
  type PurchaseLine,
  type PurchaseStatus,
  type StockBoard,
  type StockMovement,
  type SupplyCategory,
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
  if (value === 'pendente' || value === 'faturado' || value === 'fechado' || value === 'cancelado') return value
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


function asClosingStatus(value: string): AccountingClosingStatus {
  if (value === 'em_revisao' || value === 'fechado' || value === 'exportado') return value
  throw new HttpError(400, 'dados inválidos')
}

function asClosingKind(value: string): AccountingClosingLine['kind'] {
  if (value === 'mensalidade' || value === 'recorrente' || value === 'extra' || value === 'acerto') return value
  throw new HttpError(400, 'dados inválidos')
}

function instant(value: Date | string | null): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function closingLine(row: AccountingClosingLineRow): AccountingClosingLine {
  return {
    id: row.id,
    kind: asClosingKind(row.line_kind),
    description: row.description,
    quantityMilli: qtyFromDb(row.quantity),
    unitCents: centsFromDb(row.unit_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
    netCents: centsFromDb(row.net_cents),
    taxCents: centsFromDb(row.tax_cents),
    totalCents: centsFromDb(row.total_cents),
    chargeDate: row.charge_date,
  }
}

function toClosing(
  row: AccountingClosingRow,
  resident: ResidentFile | undefined,
  lines: AccountingClosingLine[],
  staffNames: Map<string, string>,
): AccountingClosingView {
  const family = resident?.families.find((item) => item.id === row.financial_family_id)
  const totalCents = centsFromDb(row.total_cents)
  const paidCents = centsFromDb(row.paid_cents)
  const sumKind = (kind: AccountingClosingLine['kind']) =>
    moneySum(lines.filter((line) => line.kind === kind).map((line) => line.totalCents))
  return {
    id: row.id,
    residentId: row.resident_id,
    residentName: resident?.fullName ?? 'Utente',
    responsibleName: family?.fullName ?? 'Responsável financeiro',
    responsibleTaxId: family?.taxId ?? null,
    responsibleAddress: family?.billingAddress ?? null,
    refYear: row.ref_year,
    refMonth: row.ref_month,
    status: asClosingStatus(row.status),
    dueOn: row.due_on,
    subtotalCents: centsFromDb(row.subtotal_cents),
    taxCents: centsFromDb(row.tax_cents),
    totalCents,
    paidCents,
    openCents: Math.max(0, totalCents - paidCents),
    baseCents: sumKind('mensalidade'),
    recurringCents: sumKind('recorrente'),
    extrasCents: moneySum(lines.filter((line) => line.kind === 'extra' || line.kind === 'acerto').map((line) => line.totalCents)),
    closedByName: row.closed_by ? (staffNames.get(row.closed_by) ?? 'Colaborador') : null,
    closedAt: instant(row.closed_at),
    exportedByName: row.exported_by ? (staffNames.get(row.exported_by) ?? 'Colaborador') : null,
    exportedAt: instant(row.exported_at),
    exportBatchId: row.export_batch_id,
    reopenedCount: Number(row.reopened_count ?? 0),
    lastReopenedByName: row.last_reopened_by ? (staffNames.get(row.last_reopened_by) ?? 'Colaborador') : null,
    lastReopenedAt: instant(row.last_reopened_at),
    lastReopenReason: row.last_reopen_reason,
    lines,
  }
}

export async function loadBilling(facilityId: string): Promise<BillingBoard> {
  const [{ residents, reference }, contracts, charges, recurring, invoices, baseInvoiceIds, closingRows, closingLineRows, closingAuthorizers] = await Promise.all([
    directory(facilityId),
    listContractRows(facilityId),
    listChargeRows(facilityId),
    listRecurringChargeRows(facilityId),
    listInvoiceRows(facilityId),
    listInvoiceIdsWithBaseLine(facilityId),
    listAccountingClosingRows(facilityId),
    listAccountingClosingLineRows(facilityId),
    listSecondAuthorizers({ facilityId, permission: 'financeiro.invoice.issue' }),
  ])
  const byId = new Map(residents.map((resident) => [resident.id, resident]))
  const baseSet = new Set(baseInvoiceIds)
  const staffNames = await readStaffNamesReference(
    { facilityId },
    closingRows.flatMap((row) => [row.closed_by ?? '', row.exported_by ?? '', row.last_reopened_by ?? '']),
  )
  const linesByClosing = new Map<string, AccountingClosingLine[]>()
  for (const row of closingLineRows) {
    const list = linesByClosing.get(row.closing_id) ?? []
    list.push(closingLine(row))
    linesByClosing.set(row.closing_id, list)
  }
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
    closings: closingRows.map((row) => toClosing(row, byId.get(row.resident_id), linesByClosing.get(row.id) ?? [], staffNames)),
    closingAuthorizers,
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

export function asPurchaseStatus(value: string): PurchaseStatus {
  const parsed = purchaseStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asCategory(value: string): SupplyCategory {
  const parsed = supplyCategorySchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asBillStatus(value: string): BillStatus {
  const parsed = billStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function asMovement(value: string): StockMovement {
  if (
    value === 'entrada_compra' ||
    value === 'saida_operacao' ||
    value === 'saida_manutencao' ||
    value === 'saida_utente' ||
    value === 'ajuste_inventario'
  ) {
    return value
  }
  throw new HttpError(400, 'dados inválidos')
}

export function asUsage(value: string): 'interno' | 'utente' | 'misto' {
  if (value === 'interno' || value === 'utente' || value === 'misto') return value
  throw new HttpError(400, 'dados inválidos')
}

export async function loadStock(facilityId: string): Promise<StockBoard> {
  const [items, movements, reference, pharmacy, people, suppliers] = await Promise.all([
    listItemRows(facilityId),
    listMovementRows(facilityId),
    readFinanceReference({ facilityId }),
    listPharmacyRows(facilityId),
    listResidentsForTenant({ facilityId }),
    listSupplierRows(facilityId),
  ])
  const names = new Map(items.map((item) => [item.id, item.name]))
  const residentName = new Map(people.residents.map((resident) => [resident.id, resident.fullName]))
  return {
    items: items.map((item) => {
      const quantityMilli = qtyFromDb(item.current_qty)
      const minMilli = qtyFromDb(item.min_qty)
      return {
        id: item.id,
        name: item.name,
        category: asCategory(item.category),
        unit: item.unit,
        quantityMilli,
        minMilli,
        avgUnitCents: centsFromDb(item.avg_unit_cost_cents),
        usageScope: asUsage(item.usage_scope),
        defaultChargeCents: item.default_charge_cents === null ? null : centsFromDb(item.default_charge_cents),
        low: item.active === true && quantityMilli <= minMilli,
        active: item.active === true,
      }
    }),
    floors: reference.floors.map((floor) => ({ id: floor.id, name: `${floor.code} · ${floor.name}` })),
    residents: people.residents.map((resident) => ({ id: resident.id, name: resident.fullName })),
    suppliers: suppliers.filter((supplier) => supplier.active).map((supplier) => ({ id: supplier.id, name: supplier.name })),
    pharmacy: pharmacy.map((row) => {
      const quantityMilli = qtyFromDb(row.current_qty)
      const minMilli = qtyFromDb(row.min_qty)
      const kind = row.item_kind === 'medicacao' || row.item_kind === 'higiene' || row.item_kind === 'outros' ? row.item_kind : 'outros'
      const ownership = row.ownership === 'familia' || row.ownership === 'farmacia_utente' || row.ownership === 'farmacia_lar' ? row.ownership : 'familia'
      return {
        id: row.id,
        residentId: row.resident_id,
        residentName: residentName.get(row.resident_id) ?? 'Utente',
        itemName: row.item_name,
        itemKind: kind,
        ownership,
        unit: row.unit,
        quantityMilli,
        minMilli,
        expiryDate: row.expiry_date,
        low: row.active === true && quantityMilli <= minMilli,
        active: row.active === true,
      }
    }),
    movements: movements.map((row): MovementLine => ({
      id: row.id,
      itemName: names.get(row.supply_item_id) ?? 'Artigo',
      movementType: asMovement(row.movement_type),
      quantityMilli: qtyFromDb(row.quantity_delta),
      unitCostCents: centsFromDb(row.unit_cost_cents),
      reason: row.reason,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
    })),
  }
}

export async function loadPurchases(facilityId: string): Promise<PurchaseBoard> {
  const [suppliers, items, requests, bills] = await Promise.all([
    listSupplierRows(facilityId),
    listItemRows(facilityId),
    listRequestRows(facilityId),
    listBillRows(facilityId),
  ])
  const supplierName = new Map(suppliers.map((supplier) => [supplier.id, supplier.name]))
  return {
    suppliers: suppliers.map((supplier) => ({
      id: supplier.id,
      name: supplier.name,
      taxId: supplier.tax_id,
      phone: supplier.phone,
      email: supplier.email,
      category: supplier.category,
    })),
    items: items.filter((item) => item.active).map((item) => ({ id: item.id, name: item.name })),
    requests: requests.map((row): PurchaseLine => ({
      id: row.id,
      supplierName: row.supplier_id ? (supplierName.get(row.supplier_id) ?? null) : null,
      estimatedCents: centsFromDb(row.estimated_total_cents),
      status: asPurchaseStatus(row.status),
      notes: row.notes,
      itemCount: Number(row.item_count),
    })),
    bills: bills.map((row): BillLine => ({
      id: row.id,
      supplierName: supplierName.get(row.supplier_id) ?? 'Fornecedor',
      purchaseRequestId: row.purchase_request_id,
      maintenanceOrderId: row.maintenance_order_id,
      invoiceNumber: row.invoice_number,
      issuedOn: row.issued_on,
      dueOn: row.due_on,
      totalCents: centsFromDb(row.total_cents),
      paidCents: centsFromDb(row.paid_cents),
      status: asBillStatus(row.status),
      category: row.category,
    })),
  }
}
