import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission, type Principal } from '../../core/auth/require-permission.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { isTransaction, withTransaction, type Transaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { listResidentsForTenant, readResidentFileForTenant, type ResidentFile } from '../clinica/service.ts'
import { readFinanceReference, type FinanceReference } from '../gestao/service.ts'
import { enqueueInvoiceNotice } from '../rececao/service.ts'
import { internalFiscalAdapter } from './adapters/fiscal.ts'
import { manualPaymentAdapter } from './adapters/payment-gateway.ts'
import {
  applyItemBalance,
  applyPharmacyQty,
  findPharmacy,
  insertPharmacy,
  insertPharmacyMovement,
  listPharmacyRows,
  cancelCharge,
  findActiveContract,
  findActiveContractRowTx,
  hasBaseInvoiceForPeriodTx,
  insertBill,
  insertCharge,
  insertContract,
  insertInvoice,
  insertInvoiceLine,
  insertItem,
  insertMovement,
  insertPayment,
  insertRecurringCharge,
  insertRequest,
  insertRequestItem,
  insertSupplier,
  insertTemplate,
  listBillRows,
  listChargeRows,
  listContractRows,
  listInvoiceIdsWithBaseLine,
  listInvoiceLineRowsTx,
  listInvoiceRows,
  listItemRows,
  listMovementRows,
  listRecurringChargeRows,
  listRecurringChargeRowsByIdsTx,
  listRequestItemRows,
  listRequestRows,
  listSupplierRows,
  listTemplateRows,
  lockBill,
  lockContract,
  lockInvoice,
  lockItem,
  lockPharmacy,
  lockPendingCharges,
  lockPendingChargesByIds,
  lockRecurringCharge,
  lockRequest,
  markChargeInvoiced,
  markInvoiceIssued,
  markOverdueRows,
  nextInvoiceSeq,
  setBillSettlement,
  setInvoiceSettlement,
  setRecurringChargeState,
  setRequestStatus,
  touchInvoiceNotified,
  updateContract,
  updateItem,
  updateRecurringCharge,
  updateTemplate,
  type ChargeRow,
  type ContractRow,
  type InvoiceRow,
  type ItemRow,
  type RecurringChargeRow,
} from './repo.ts'
import {
  assertCents,
  assertInvoiceTransition,
  assertIsoDate,
  assertMilli,
  assertPurchaseTransition,
  assertTaxRateBps,
  blankToNull,
  centsFromDb,
  dueOnFor,
  lineNetCents,
  milliToQty,
  monthChargeCents,
  qtyFromDb,
  statusAfterPayment,
  stockValueCents,
  taxCents,
  todayLisbon,
  weightedAverageCents,
} from './rules.ts'
import {
  adjustStockSchema,
  billCategorySchema,
  billStatusSchema,
  billingTimingSchema,
  chargeIdSchema,
  consumeStockSchema,
  contractStatusSchema,
  createPurchaseSchema,
  createResidentInvoiceSchema,
  creditNoteSchema,
  extrasModeSchema,
  invoiceIdSchema,
  issueResidentStockSchema,
  receiveResidentGoodsSchema,
  residentStockChangeSchema,
  invoiceStatusSchema,
  midMonthRuleSchema,
  payBillSchema,
  paymentMethodSchema,
  prepareDraftSchema,
  previewResidentInvoiceSchema,
  purchaseStatusSchema,
  registerBillSchema,
  registerDirectBillSchema,
  registerPaymentSchema,
  requestIdSchema,
  saveChargeSchema,
  saveContractSchema,
  saveItemSchema,
  saveRecurringChargeSchema,
  saveSupplierSchema,
  saveTemplateSchema,
  supplyCategorySchema,
  tenantPayableSchema,
  tenantStockIssueSchema,
  toggleRecurringChargeSchema,
  type BillLine,
  type BillStatus,
  type BillingBoard,
  type BillingTiming,
  type CashBoard,
  type ChargeLine,
  type ChargeStatus,
  type ContractBoard,
  type ContractLine,
  type ContractStatus,
  type ExtrasMode,
  type InvoicePreview,
  type InvoicePreviewLine,
  type InvoiceStatus,
  type InvoiceView,
  type MidMonthRule,
  type MaintenanceCatalog,
  type MovementLine,
  type PurchaseBoard,
  type PurchaseLine,
  type PurchaseStatus,
  type RecurringChargeLine,
  type StockBoard,
  type StockMovement,
  type SupplyCategory,
  type TemplateLine,
  type TenantPayableResult,
  type TenantStockResult,
} from './schemas.ts'

const ACTOR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type DraftLine = {
  kind: 'mensalidade' | 'extra'
  description: string
  quantity: string
  unitCents: number
  taxRateBps: number
  exemption: string | null
  totalCents: number
  chargeId: string | null
}

function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

async function authorize(token: string | null, permission: Permission): Promise<Principal> {
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: 'work', permission })
}

async function authorizeFirst(token: string | null, permissions: readonly Permission[]): Promise<Principal> {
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

function rethrow(error: unknown): never {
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

function asTiming(value: string): BillingTiming {
  const parsed = billingTimingSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asExtras(value: string): ExtrasMode {
  const parsed = extrasModeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asMid(value: string): MidMonthRule {
  const parsed = midMonthRuleSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asContractStatus(value: string): ContractStatus {
  const parsed = contractStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asInvoiceStatus(value: string): InvoiceStatus {
  const parsed = invoiceStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asPurchaseStatus(value: string): PurchaseStatus {
  const parsed = purchaseStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asCategory(value: string): SupplyCategory {
  const parsed = supplyCategorySchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asBillStatus(value: string): BillStatus {
  const parsed = billStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asMovement(value: string): StockMovement {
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

function asUsage(value: string): 'interno' | 'utente' | 'misto' {
  if (value === 'interno' || value === 'utente' || value === 'misto') return value
  throw new HttpError(400, 'dados inválidos')
}

function asChargeStatus(value: string): ChargeStatus {
  if (value === 'pendente' || value === 'faturado' || value === 'cancelado') return value
  throw new HttpError(400, 'dados inválidos')
}

function presentResident(resident: ResidentFile): boolean {
  return resident.status === 'ativo' || resident.status === 'internado'
}

function moneySum(values: number[]): number {
  return values.reduce((sum, value) => assertCents(sum + value), 0)
}

function monthStart(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
}

function monthEnd(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
}

function impliedRate(subtotalCents: number, taxAmount: number): number {
  if (subtotalCents <= 0 || taxAmount <= 0) return 0
  const product = taxAmount * 10_000
  if (!Number.isSafeInteger(product)) return 0
  return Math.min(10_000, Math.floor((product + Math.floor(subtotalCents / 2)) / subtotalCents))
}

function invoiceNumber(row: InvoiceRow): string | null {
  if (row.status === 'rascunho' || row.series === 'TMP') return null
  return `${row.series} ${row.ref_year}/${row.seq_number}`
}

function suggestion(resident: ResidentFile, reference: FinanceReference): { cents: number; bps: number } | null {
  if (!resident.roomId || !resident.residentTypeId) return null
  const room = reference.rooms.find((item) => item.id === resident.roomId)
  if (!room) return null
  const price = reference.prices.find(
    (item) => item.roomTypeId === room.roomTypeId && item.residentTypeId === resident.residentTypeId,
  )
  if (!price) return null
  return { cents: price.monthlyCents, bps: price.taxRateBps }
}

function toTemplate(row: { 
  id: string
  name: string
  billing_timing: string
  extras_billing_mode: string
  mid_month_rule: string
  default_due_day: number
  default_tax_rate_bps: number
  default_exemption_code: string | null
  active: boolean
}): TemplateLine {
  return {
    id: row.id,
    name: row.name,
    billingTiming: asTiming(row.billing_timing),
    extrasBillingMode: asExtras(row.extras_billing_mode),
    midMonthRule: asMid(row.mid_month_rule),
    defaultDueDay: row.default_due_day,
    defaultTaxRateBps: assertTaxRateBps(row.default_tax_rate_bps),
    defaultExemptionCode: row.default_exemption_code,
    active: row.active === true,
  }
}

function familyOf(resident: ResidentFile | undefined, familyId: string): string {
  return resident?.families.find((family) => family.id === familyId)?.fullName ?? 'Familiar'
}

async function directory(facilityId: string): Promise<{ residents: ResidentFile[]; reference: FinanceReference }> {
  const [board, reference] = await Promise.all([
    listResidentsForTenant({ facilityId }),
    readFinanceReference({ facilityId }),
  ])
  return { residents: board.residents, reference }
}

async function loadTemplates(facilityId: string): Promise<TemplateLine[]> {
  return (await listTemplateRows(facilityId)).map(toTemplate)
}

async function loadContracts(facilityId: string): Promise<ContractBoard> {
  const [{ residents, reference }, templates, rows] = await Promise.all([
    directory(facilityId),
    loadTemplates(facilityId),
    listContractRows(facilityId),
  ])
  const byId = new Map(residents.map((resident) => [resident.id, resident]))
  const templateName = new Map(templates.map((template) => [template.id, template.name]))
  const contracts: ContractLine[] = rows.map((row) => {
    const resident = byId.get(row.resident_id)
    return {
      id: row.id,
      residentName: resident?.fullName ?? 'Utente',
      familyName: familyOf(resident, row.financial_family_id),
      templateName: row.template_id ? (templateName.get(row.template_id) ?? null) : null,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      monthlyCents: centsFromDb(row.monthly_cents),
      manualOverride: row.is_manual_override === true,
      billingTiming: asTiming(row.billing_timing),
      extrasBillingMode: asExtras(row.extras_billing_mode),
      midMonthRule: asMid(row.mid_month_rule),
      dueDay: row.due_day,
      taxRateBps: assertTaxRateBps(row.tax_rate_bps),
      status: asContractStatus(row.status),
    }
  })
  return {
    templates,
    contracts,
    residents: residents.filter(presentResident).map((resident) => {
      const price = suggestion(resident, reference)
      const family = resident.families.find((item) => item.financialResponsible)
      return {
        id: resident.id,
        name: resident.fullName,
        stayRegime: resident.stayRegime,
        roomLabel: resident.roomLabel,
        typeName: resident.typeName,
        familyName: family?.fullName ?? null,
        suggestedCents: price?.cents ?? null,
        suggestedBps: price?.bps ?? null,
      }
    }),
  }
}

function chargeLine(row: ChargeRow, residentName: string): ChargeLine {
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

function recurringLine(row: RecurringChargeRow, residentName: string): RecurringChargeLine {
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

async function loadBilling(facilityId: string): Promise<BillingBoard> {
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

function toInvoice(row: InvoiceRow, resident: ResidentFile | undefined, hasBaseLine: boolean): InvoiceView {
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

async function loadStock(facilityId: string): Promise<StockBoard> {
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

async function loadPurchases(facilityId: string): Promise<PurchaseBoard> {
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

async function loadCash(facilityId: string): Promise<CashBoard> {
  const [billing, purchases, stock] = await Promise.all([
    loadBilling(facilityId),
    loadPurchases(facilityId),
    loadStock(facilityId),
  ])
  const openInvoices = billing.invoices.filter(
    (invoice) => invoice.docType === 'fatura' && (invoice.status === 'emitida' || invoice.status === 'paga_parcial' || invoice.status === 'em_atraso'),
  )
  const openBills = purchases.bills.filter((bill) => bill.status === 'aberta' || bill.status === 'paga_parcial' || bill.status === 'atrasada')
  return {
    receivableCents: moneySum(openInvoices.map((invoice) => invoice.totalCents - invoice.paidCents)),
    payableCents: moneySum(openBills.map((bill) => bill.totalCents - bill.paidCents)),
    stockCents: moneySum(stock.items.map((item) => stockValueCents(item.quantityMilli, item.avgUnitCents))),
    invoices: openInvoices.map((invoice) => ({
      number: invoice.number ?? 'Rascunho',
      residentName: invoice.residentName,
      dueOn: invoice.dueOn,
      openCents: invoice.totalCents - invoice.paidCents,
      status: invoice.status,
    })),
    bills: openBills.map((bill) => ({
      supplierName: bill.supplierName,
      invoiceNumber: bill.invoiceNumber,
      dueOn: bill.dueOn,
      openCents: bill.totalCents - bill.paidCents,
      status: bill.status,
    })),
  }
}

function contractTerms(row: ContractRow) {
  return {
    residentId: row.resident_id,
    familyId: row.financial_family_id,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    monthlyCents: centsFromDb(row.monthly_cents),
    timing: asTiming(row.billing_timing),
    extras: asExtras(row.extras_billing_mode),
    rule: asMid(row.mid_month_rule),
    dueDay: row.due_day,
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemption: row.exemption_reason,
    status: asContractStatus(row.status),
  }
}

function linesFromCharges(charges: ChargeRow[]): DraftLine[] {
  return charges.map((charge) => ({
    kind: 'extra' as const,
    description: charge.description,
    quantity: charge.quantity,
    unitCents: centsFromDb(charge.unit_cents),
    taxRateBps: assertTaxRateBps(charge.tax_rate_bps),
    exemption: charge.exemption_reason,
    totalCents: centsFromDb(charge.total_cents),
    chargeId: charge.id,
  }))
}

function draftTotals(lines: DraftLine[]): { subtotalCents: number; taxCents: number; totalCents: number } {
  const subtotalCents = moneySum(lines.map((line) => line.totalCents))
  const taxCentsSum = moneySum(lines.map((line) => (line.exemption ? 0 : taxCents(line.totalCents, line.taxRateBps))))
  return { subtotalCents, taxCents: taxCentsSum, totalCents: assertCents(subtotalCents + taxCentsSum) }
}

async function composeDraft(
  tx: Transaction,
  facilityId: string,
  contract: ContractRow,
  refYear: number,
  refMonth: number,
  kind: 'mensalidade' | 'extras',
): Promise<{ lines: DraftLine[]; dueOn: string }> {
  const terms = contractTerms(contract)
  if (terms.status !== 'ativo') throw new HttpError(400, 'o contrato não está ativo')
  const lines: DraftLine[] = []
  if (kind === 'mensalidade') {
    const net = monthChargeCents(terms.monthlyCents, refYear, refMonth, terms.startsOn, terms.endsOn, terms.rule)
    if (net > 0) {
      lines.push({
        kind: 'mensalidade',
        description: `Mensalidade ${String(refMonth).padStart(2, '0')}/${refYear}`,
        quantity: milliToQty(1000),
        unitCents: net,
        taxRateBps: terms.taxRateBps,
        exemption: terms.exemption,
        totalCents: net,
        chargeId: null,
      })
    }
  }
  const before = kind === 'extras' || terms.extras === 'fatura_separada' ? null : monthStart(refYear, refMonth)
  if (kind === 'extras' || terms.extras === 'mes_seguinte') {
    const charges = await lockPendingCharges(tx, facilityId, terms.residentId, kind === 'extras' ? null : before)
    if (kind === 'mensalidade' && terms.extras === 'fatura_separada') {
      // a mensalidade não leva extras quando o modelo os separa
    } else {
      lines.push(...linesFromCharges(charges))
    }
  }
  if (lines.length === 0) throw new HttpError(400, 'sem valor a faturar')
  return { lines, dueOn: dueOnFor(refYear, refMonth, terms.dueDay, terms.timing) }
}

async function writeDraft(
  tx: Transaction,
  facilityId: string,
  actorId: string,
  series: string,
  contract: ContractRow,
  refYear: number,
  refMonth: number,
  kind: 'mensalidade' | 'extras',
): Promise<string> {
  const draft = await composeDraft(tx, facilityId, contract, refYear, refMonth, kind)
  const totals = draftTotals(draft.lines)
  const seq = await nextInvoiceSeq(tx, facilityId, 'TMP', refYear)
  const invoiceId = await insertInvoice(tx, facilityId, {
    contractId: contract.id,
    residentId: contract.resident_id,
    financialFamilyId: contract.financial_family_id,
    docType: 'fatura',
    originalInvoiceId: null,
    series: 'TMP',
    seqNumber: seq,
    refYear,
    refMonth,
    issuedOn: null,
    dueOn: draft.dueOn,
    subtotalCents: totals.subtotalCents,
    taxCents: totals.taxCents,
    totalCents: totals.totalCents,
    status: 'rascunho',
    fiscalExternalId: null,
    createdBy: actorId,
  })
  for (const line of draft.lines) {
    const lineId = await insertInvoiceLine(tx, facilityId, {
      invoiceId,
      lineKind: line.kind,
      description: line.description,
      quantity: line.quantity,
      unitCents: line.unitCents,
      taxRateBps: line.exemption ? 0 : line.taxRateBps,
      exemptionReason: line.exemption,
      totalCents: line.totalCents,
    })
    if (line.chargeId) {
      const marked = await markChargeInvoiced(tx, facilityId, line.chargeId, lineId)
      if (!marked) throw new HttpError(400, 'o extra já foi faturado')
    }
  }
  await writeAudit(tx, {
    facilityId,
    actorStaffId: actorId,
    action: 'invoice.draft',
    entityType: 'invoice',
    entityId: invoiceId,
    after: { refYear, refMonth, kind, totalCents: totals.totalCents, series },
  })
  return invoiceId
}

async function issueLocked(
  tx: Transaction,
  facilityId: string,
  actorId: string,
  invoice: InvoiceRow,
  series: string,
): Promise<void> {
  assertInvoiceTransition(asInvoiceStatus(invoice.status), 'emitida')
  const seq = await nextInvoiceSeq(tx, facilityId, series, invoice.ref_year)
  const fiscal = await internalFiscalAdapter.register({
    series,
    seqNumber: seq,
    totalCents: centsFromDb(invoice.total_cents),
  })
  const issuedOn = todayLisbon()
  const saved = await markInvoiceIssued(tx, facilityId, invoice.id, {
    series,
    seqNumber: seq,
    issuedOn,
    fiscalExternalId: fiscal.externalId,
  })
  if (!saved) throw new HttpError(400, 'a fatura já não é rascunho')
  await writeAudit(tx, {
    facilityId,
    actorStaffId: actorId,
    action: 'invoice.issue',
    entityType: 'invoice',
    entityId: invoice.id,
    after: { series, seqNumber: seq, issuedOn, totalCents: centsFromDb(invoice.total_cents) },
  })
}

async function moveStock(
  tx: Transaction,
  facilityId: string,
  actorId: string,
  item: ItemRow,
  input: {
    deltaMilli: number
    movementType: StockMovement
    unitCostCents: number
    supplierBillId: string | null
    maintenanceOrderId: string | null
    floorId: string | null
    residentId?: string | null
    reason: string | null
    reaverage: boolean
  },
): Promise<string> {
  const current = qtyFromDb(item.current_qty)
  const next = current + input.deltaMilli
  if (!Number.isSafeInteger(next) || next < 0) throw new HttpError(400, 'stock insuficiente')
  const avg = input.reaverage
    ? weightedAverageCents(current, centsFromDb(item.avg_unit_cost_cents), input.deltaMilli, input.unitCostCents)
    : centsFromDb(item.avg_unit_cost_cents)
  const movementId = await insertMovement(tx, facilityId, {
    supplyItemId: item.id,
    movementType: input.movementType,
    quantityDelta: milliToQty(input.deltaMilli),
    unitCostCents: input.unitCostCents,
    supplierBillId: input.supplierBillId,
    maintenanceOrderId: input.maintenanceOrderId,
    floorId: input.floorId,
    residentId: input.residentId ?? null,
    reason: input.reason,
    recordedBy: actorId,
  })
  await applyItemBalance(tx, facilityId, item.id, { quantity: milliToQty(next), avgUnitCents: avg })
  return movementId
}

export async function readTemplates(token: string | null): Promise<TemplateLine[]> {
  const principal = await authorize(token, 'financeiro.contract_template.manage')
  return loadTemplates(principal.facilityId)
}

export async function saveTemplate(token: string | null, input: unknown): Promise<TemplateLine[]> {
  const principal = await authorize(token, 'financeiro.contract_template.manage')
  const data = parseInput(saveTemplateSchema, input)
  const exemption = blankToNull(data.defaultExemptionCode)
  const payload = {
    name: data.name,
    billingTiming: data.billingTiming,
    extrasBillingMode: data.extrasBillingMode,
    midMonthRule: data.midMonthRule,
    defaultDueDay: data.defaultDueDay,
    defaultTaxRateBps: data.defaultTaxRateBps,
    defaultExemptionCode: exemption,
    active: data.active,
  }
  try {
    await withTransaction(async (tx) => {
      const id = data.id
        ? (await updateTemplate(tx, principal.facilityId, data.id, payload)) ? data.id : null
        : await insertTemplate(tx, principal.facilityId, payload)
      if (!id) throw new HttpError(400, 'modelo não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'contract_template.save',
        entityType: 'contract_template',
        entityId: id,
        after: payload,
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadTemplates(principal.facilityId)
}

export async function readContracts(token: string | null): Promise<ContractBoard> {
  const principal = await authorize(token, 'financeiro.contract.manage')
  return loadContracts(principal.facilityId)
}

export async function saveContract(token: string | null, input: unknown): Promise<ContractBoard> {
  const principal = await authorize(token, 'financeiro.contract.manage')
  const data = parseInput(saveContractSchema, input)
  const facilityId = principal.facilityId
  const { residents, reference } = await directory(facilityId)
  const resident = residents.find((item) => item.id === data.residentId)
  if (!resident || !presentResident(resident)) throw new HttpError(400, 'utente não encontrado')
  const family = resident.families.find((item) => item.financialResponsible)
  if (!family) throw new HttpError(400, 'falta o responsável financeiro')
  const templates = await loadTemplates(facilityId)
  if (data.templateId && !templates.some((template) => template.id === data.templateId)) {
    throw new HttpError(400, 'modelo não encontrado')
  }
  const endsOn = blankToNull(data.endsOn)
  const startsOn = assertIsoDate(data.startsOn)
  if (endsOn) assertIsoDate(endsOn)
  if (endsOn && endsOn < startsOn) throw new HttpError(400, 'a data de fim é anterior ao início')
  if (data.status === 'encerrado' && !endsOn) throw new HttpError(400, 'indique a data de fim')
  let monthlyCents = data.monthlyCents
  let taxRateBps = data.taxRateBps
  let exemption = blankToNull(data.exemptionReason)
  const directStay = resident.stayRegime === 'centro_dia' || resident.stayRegime === 'fim_de_semana'
  if (data.manualOverride) {
    if (!blankToNull(data.overrideReason)) throw new HttpError(400, 'indique o motivo do valor manual')
  } else if (!directStay) {
    const price = suggestion(resident, reference)
    if (!price) throw new HttpError(400, 'não há preço na matriz para este quarto e tipo')
    monthlyCents = price.cents
    taxRateBps = price.bps
    const room = reference.rooms.find((item) => item.id === resident.roomId)
    const cell = reference.prices.find(
      (item) => item.roomTypeId === room?.roomTypeId && item.residentTypeId === resident.residentTypeId,
    )
    exemption = cell?.exemptionReason ?? null
  }
  if (data.status === 'ativo' && (await findActiveContract(facilityId, resident.id, data.id))) {
    throw new HttpError(400, 'o utente já tem um contrato ativo')
  }
  const payload = {
    templateId: data.templateId,
    financialFamilyId: family.id,
    startsOn,
    endsOn,
    monthlyCents,
    manualOverride: data.manualOverride,
    overrideReason: data.manualOverride ? data.overrideReason.trim() : null,
    billingTiming: data.billingTiming,
    extrasBillingMode: data.extrasBillingMode,
    midMonthRule: data.midMonthRule,
    dueDay: data.dueDay,
    taxRateBps,
    exemptionReason: exemption,
    status: data.status,
  }
  try {
    await withTransaction(async (tx) => {
      let id = data.id
      if (id) {
        const current = await lockContract(tx, facilityId, id)
        if (!current || current.resident_id !== resident.id) throw new HttpError(400, 'contrato não encontrado')
        const saved = await updateContract(tx, facilityId, id, payload)
        if (!saved) throw new HttpError(400, 'contrato não encontrado')
      } else {
        id = await insertContract(tx, facilityId, { residentId: resident.id, ...payload })
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'contract.save',
        entityType: 'resident_contract',
        entityId: id,
        after: { residentId: resident.id, monthlyCents, status: data.status, manualOverride: data.manualOverride },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadContracts(facilityId)
}

export async function readBilling(token: string | null): Promise<BillingBoard> {
  const principal = await authorizeFirst(token, [
    'financeiro.invoice.view',
    'financeiro.invoice.issue',
    'financeiro.charge.manage',
    'financeiro.whatsapp.notify',
  ])
  return loadBilling(principal.facilityId)
}

export async function saveCharge(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.charge.manage')
  const data = parseInput(saveChargeSchema, input)
  const facilityId = principal.facilityId
  const resident = await readResidentFileForTenant({ facilityId }, data.residentId)
  if (!resident || !presentResident(resident)) throw new HttpError(400, 'utente não encontrado')
  const reference = await readFinanceReference({ facilityId })
  if (data.catalogItemId && !reference.extras.some((extra) => extra.id === data.catalogItemId)) {
    throw new HttpError(400, 'extra não encontrado')
  }
  const totalCents = lineNetCents(data.quantityMilli, data.unitCents)
  const exemption = blankToNull(data.exemptionReason)
  try {
    await withTransaction(async (tx) => {
      const id = await insertCharge(tx, facilityId, {
        residentId: resident.id,
        catalogItemId: data.catalogItemId,
        chargeDate: assertIsoDate(data.chargeDate),
        description: data.description,
        quantity: milliToQty(data.quantityMilli),
        unitCents: data.unitCents,
        taxRateBps: exemption ? 0 : data.taxRateBps,
        exemptionReason: exemption,
        totalCents,
        createdBy: principal.staffId,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'charge.create',
        entityType: 'resident_charge',
        entityId: id,
        after: { description: data.description, totalCents },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function cancelOpenCharge(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.charge.manage')
  const data = parseInput(chargeIdSchema, input)
  try {
    await withTransaction(async (tx) => {
      const saved = await cancelCharge(tx, principal.facilityId, data.chargeId)
      if (!saved) throw new HttpError(400, 'o extra já não está pendente')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'charge.cancel',
        entityType: 'resident_charge',
        entityId: data.chargeId,
        after: { status: 'cancelado' },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(principal.facilityId)
}

export async function saveRecurringCharge(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.charge.manage')
  const data = parseInput(saveRecurringChargeSchema, input)
  const facilityId = principal.facilityId
  const resident = await readResidentFileForTenant({ facilityId }, data.residentId)
  if (!resident || !presentResident(resident)) throw new HttpError(400, 'utente não encontrado')
  const reference = await readFinanceReference({ facilityId })
  if (data.catalogItemId && !reference.extras.some((extra) => extra.id === data.catalogItemId)) {
    throw new HttpError(400, 'extra não encontrado')
  }
  const startsOn = assertIsoDate(data.startsOn)
  const endsOn = blankToNull(data.endsOn)
  if (endsOn) assertIsoDate(endsOn)
  if (endsOn && endsOn < startsOn) throw new HttpError(400, 'a data de fim é anterior ao início')
  const exemption = blankToNull(data.exemptionReason)
  const rate = exemption ? 0 : data.taxRateBps
  const quantity = milliToQty(data.quantityMilli)
  try {
    await withTransaction(async (tx) => {
      let id = data.id ?? null
      if (id) {
        const current = await lockRecurringCharge(tx, facilityId, id)
        if (!current) throw new HttpError(400, 'cobrança recorrente não encontrada')
        const saved = await updateRecurringCharge(tx, facilityId, id, {
          catalogItemId: data.catalogItemId,
          description: data.description,
          quantity,
          unitCents: data.unitCents,
          taxRateBps: rate,
          exemptionReason: exemption,
          startsOn,
          endsOn,
        })
        if (!saved) throw new HttpError(400, 'cobrança recorrente não encontrada')
      } else {
        id = await insertRecurringCharge(tx, facilityId, {
          residentId: resident.id,
          catalogItemId: data.catalogItemId,
          description: data.description,
          quantity,
          unitCents: data.unitCents,
          taxRateBps: rate,
          exemptionReason: exemption,
          startsOn,
          endsOn,
          createdBy: principal.staffId,
        })
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: data.id ? 'recurring_charge.update' : 'recurring_charge.create',
        entityType: 'resident_recurring_charge',
        entityId: id,
        after: { residentId: resident.id, description: data.description, unitCents: data.unitCents, taxRateBps: rate },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function toggleRecurringCharge(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.charge.manage')
  const data = parseInput(toggleRecurringChargeSchema, input)
  const facilityId = principal.facilityId
  const explicitEndsOn = data.endsOn !== undefined ? blankToNull(data.endsOn) : undefined
  if (explicitEndsOn) assertIsoDate(explicitEndsOn)
  try {
    await withTransaction(async (tx) => {
      const current = await lockRecurringCharge(tx, facilityId, data.recurringChargeId)
      if (!current) throw new HttpError(400, 'cobrança recorrente não encontrada')
      const today = todayLisbon()
      const defaultPauseEnd = today < current.starts_on ? current.starts_on : today
      const nextEndsOn =
        explicitEndsOn !== undefined ? explicitEndsOn : data.active ? null : (current.ends_on ?? defaultPauseEnd)
      if (nextEndsOn && nextEndsOn < current.starts_on) {
        throw new HttpError(400, 'a data de fim é anterior ao início')
      }
      const saved = await setRecurringChargeState(tx, facilityId, current.id, {
        active: data.active,
        endsOn: nextEndsOn,
      })
      if (!saved) throw new HttpError(400, 'cobrança recorrente não encontrada')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: data.active ? 'recurring_charge.activate' : 'recurring_charge.pause',
        entityType: 'resident_recurring_charge',
        entityId: current.id,
        before: { active: current.active, endsOn: current.ends_on },
        after: { active: data.active, endsOn: nextEndsOn },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function previewResidentInvoice(token: string | null, input: unknown): Promise<InvoicePreview> {
  const principal = await authorizeFirst(token, ['financeiro.invoice.view', 'financeiro.invoice.issue'])
  const data = parseInput(previewResidentInvoiceSchema, input)
  const facilityId = principal.facilityId
  const [resident, contracts, recurringRows, chargeRows, invoices, baseInvoiceIds] = await Promise.all([
    readResidentFileForTenant({ facilityId }, data.residentId),
    listContractRows(facilityId),
    listRecurringChargeRows(facilityId),
    listChargeRows(facilityId),
    listInvoiceRows(facilityId),
    listInvoiceIdsWithBaseLine(facilityId),
  ])
  if (!resident) throw new HttpError(400, 'utente não encontrado')
  const responsible = resident.families.find((item) => item.financialResponsible) ?? null
  const activeContract = contracts.find((row) => row.resident_id === resident.id && row.status === 'ativo') ?? null
  const baseSet = new Set(baseInvoiceIds)
  const alreadyInvoicedBase = invoices.some(
    (inv) =>
      inv.resident_id === resident.id &&
      inv.ref_year === data.refYear &&
      inv.ref_month === data.refMonth &&
      inv.doc_type === 'fatura' &&
      inv.status !== 'anulada' &&
      baseSet.has(inv.id),
  )
  let baseItem: InvoicePreview['baseItem'] = null
  let dueOn = dueOnFor(data.refYear, data.refMonth, 8, 'antecipada')
  if (activeContract) {
    const terms = contractTerms(activeContract)
    dueOn = dueOnFor(data.refYear, data.refMonth, terms.dueDay, terms.timing)
    if (!alreadyInvoicedBase) {
      const net = monthChargeCents(terms.monthlyCents, data.refYear, data.refMonth, terms.startsOn, terms.endsOn, terms.rule)
      if (net > 0) {
        const tax = terms.exemption ? 0 : taxCents(net, terms.taxRateBps)
        baseItem = {
          contractId: activeContract.id,
          description: `Mensalidade ${String(data.refMonth).padStart(2, '0')}/${data.refYear}`,
          unitCents: net,
          taxRateBps: terms.exemption ? 0 : terms.taxRateBps,
          exemptionReason: terms.exemption,
          netCents: net,
          taxCents: tax,
          totalCents: assertCents(net + tax),
        }
      }
    }
  }
  const periodStart = monthStart(data.refYear, data.refMonth)
  const periodEnd = monthEnd(data.refYear, data.refMonth)
  const recurringItems: InvoicePreviewLine[] = recurringRows
    .filter(
      (row) =>
        row.resident_id === resident.id &&
        row.active === true &&
        row.starts_on <= periodEnd &&
        (row.ends_on === null || row.ends_on >= periodStart),
    )
    .map((row) => {
      const quantityMilli = qtyFromDb(row.quantity)
      const unitCents = centsFromDb(row.unit_cents)
      const netCents = lineNetCents(quantityMilli, unitCents)
      const bps = row.exemption_reason ? 0 : assertTaxRateBps(row.tax_rate_bps)
      const tax = taxCents(netCents, bps)
      return {
        id: row.id,
        description: row.description,
        quantityMilli,
        unitCents,
        taxRateBps: bps,
        exemptionReason: row.exemption_reason,
        netCents,
        taxCents: tax,
        totalCents: assertCents(netCents + tax),
      }
    })
  const extraItems: InvoicePreview['extraItems'] = chargeRows
    .filter((row) => row.resident_id === resident.id && row.status === 'pendente')
    .map((row) => {
      const netCents = centsFromDb(row.total_cents)
      const bps = row.exemption_reason ? 0 : assertTaxRateBps(row.tax_rate_bps)
      const tax = taxCents(netCents, bps)
      return {
        id: row.id,
        chargeDate: row.charge_date,
        description: row.description,
        quantityMilli: qtyFromDb(row.quantity),
        unitCents: centsFromDb(row.unit_cents),
        taxRateBps: bps,
        exemptionReason: row.exemption_reason,
        netCents,
        taxCents: tax,
        totalCents: assertCents(netCents + tax),
      }
    })
  return {
    residentId: resident.id,
    residentName: resident.fullName,
    stayRegime: resident.stayRegime,
    responsible: responsible
      ? { name: responsible.fullName, taxId: responsible.taxId, billingAddress: responsible.billingAddress }
      : null,
    refYear: data.refYear,
    refMonth: data.refMonth,
    dueOn,
    hasActiveContract: activeContract !== null,
    alreadyInvoicedBase,
    baseItem,
    recurringItems,
    extraItems,
  }
}

export async function createResidentInvoice(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(createResidentInvoiceSchema, input)
  const facilityId = principal.facilityId
  const [resident, reference] = await Promise.all([
    readResidentFileForTenant({ facilityId }, data.residentId),
    readFinanceReference({ facilityId }),
  ])
  if (!resident) throw new HttpError(400, 'utente não encontrado')
  const responsible = resident.families.find((item) => item.financialResponsible)
  if (!responsible) throw new HttpError(400, 'falta o responsável financeiro')
  const periodStart = monthStart(data.refYear, data.refMonth)
  const periodEnd = monthEnd(data.refYear, data.refMonth)
  const uniqueRecurringIds = [...new Set(data.recurringChargeIds)]
  const uniqueChargeIds = [...new Set(data.chargeIds)]
  try {
    await withTransaction(async (tx) => {
      const contract = await findActiveContractRowTx(tx, facilityId, resident.id)
      const lines: DraftLine[] = []
      let dueOn = dueOnFor(data.refYear, data.refMonth, 8, 'antecipada')
      if (contract) {
        const terms = contractTerms(contract)
        dueOn = dueOnFor(data.refYear, data.refMonth, terms.dueDay, terms.timing)
      }
      if (data.includeBase) {
        if (!contract) throw new HttpError(400, 'o utente não tem contrato ativo')
        if (await hasBaseInvoiceForPeriodTx(tx, facilityId, resident.id, data.refYear, data.refMonth)) {
          throw new HttpError(400, 'a mensalidade deste mês já foi faturada')
        }
        const terms = contractTerms(contract)
        const net = monthChargeCents(terms.monthlyCents, data.refYear, data.refMonth, terms.startsOn, terms.endsOn, terms.rule)
        if (net > 0) {
          lines.push({
            kind: 'mensalidade',
            description: `Mensalidade ${String(data.refMonth).padStart(2, '0')}/${data.refYear}`,
            quantity: milliToQty(1000),
            unitCents: net,
            taxRateBps: terms.taxRateBps,
            exemption: terms.exemption,
            totalCents: net,
            chargeId: null,
          })
        }
      }
      if (uniqueRecurringIds.length > 0) {
        const recurringRows = await listRecurringChargeRowsByIdsTx(tx, facilityId, resident.id, uniqueRecurringIds)
        const valid = recurringRows.filter(
          (row) => row.starts_on <= periodEnd && (row.ends_on === null || row.ends_on >= periodStart),
        )
        if (valid.length !== uniqueRecurringIds.length) {
          throw new HttpError(400, 'cobrança recorrente inválida ou inativa')
        }
        for (const row of valid) {
          lines.push({
            kind: 'extra',
            description: row.description,
            quantity: row.quantity,
            unitCents: centsFromDb(row.unit_cents),
            taxRateBps: assertTaxRateBps(row.tax_rate_bps),
            exemption: row.exemption_reason,
            totalCents: lineNetCents(qtyFromDb(row.quantity), centsFromDb(row.unit_cents)),
            chargeId: null,
          })
        }
      }
      if (uniqueChargeIds.length > 0) {
        const pendingCharges = await lockPendingChargesByIds(tx, facilityId, resident.id, uniqueChargeIds)
        if (pendingCharges.length !== uniqueChargeIds.length) {
          throw new HttpError(400, 'extra já faturado ou inválido')
        }
        lines.push(...linesFromCharges(pendingCharges))
      }
      if (lines.length === 0) throw new HttpError(400, 'sem valor a faturar')
      const totals = draftTotals(lines)
      const seq = await nextInvoiceSeq(tx, facilityId, 'TMP', data.refYear)
      const invoiceId = await insertInvoice(tx, facilityId, {
        contractId: contract?.id ?? null,
        residentId: resident.id,
        financialFamilyId: responsible.id,
        docType: 'fatura',
        originalInvoiceId: null,
        series: 'TMP',
        seqNumber: seq,
        refYear: data.refYear,
        refMonth: data.refMonth,
        issuedOn: null,
        dueOn,
        subtotalCents: totals.subtotalCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        status: 'rascunho',
        fiscalExternalId: null,
        createdBy: principal.staffId,
      })
      for (const line of lines) {
        const lineId = await insertInvoiceLine(tx, facilityId, {
          invoiceId,
          lineKind: line.kind,
          description: line.description,
          quantity: line.quantity,
          unitCents: line.unitCents,
          taxRateBps: line.exemption ? 0 : line.taxRateBps,
          exemptionReason: line.exemption,
          totalCents: line.totalCents,
        })
        if (line.chargeId) {
          const marked = await markChargeInvoiced(tx, facilityId, line.chargeId, lineId)
          if (!marked) throw new HttpError(400, 'o extra já foi faturado')
        }
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'invoice.draft',
        entityType: 'invoice',
        entityId: invoiceId,
        after: {
          residentId: resident.id,
          refYear: data.refYear,
          refMonth: data.refMonth,
          totalCents: totals.totalCents,
          mode: data.mode,
          selectedCharges: uniqueChargeIds.length,
          selectedRecurring: uniqueRecurringIds.length,
        },
      })
      if (data.mode === 'emitida') {
        const locked = await lockInvoice(tx, facilityId, invoiceId)
        if (!locked) throw new HttpError(400, 'fatura não encontrada')
        await issueLocked(tx, facilityId, principal.staffId, locked, reference.invoiceSeriesPrefix)
      }
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function prepareDraft(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(prepareDraftSchema, input)
  const facilityId = principal.facilityId
  const reference = await readFinanceReference({ facilityId })
  try {
    await withTransaction(async (tx) => {
      const contract = await lockContract(tx, facilityId, data.contractId)
      if (!contract) throw new HttpError(400, 'contrato não encontrado')
      await writeDraft(tx, facilityId, principal.staffId, reference.invoiceSeriesPrefix, contract, data.refYear, data.refMonth, data.kind)
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function issueInvoice(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(invoiceIdSchema, input)
  const facilityId = principal.facilityId
  const reference = await readFinanceReference({ facilityId })
  try {
    await withTransaction(async (tx) => {
      const invoice = await lockInvoice(tx, facilityId, data.invoiceId)
      if (!invoice) throw new HttpError(400, 'fatura não encontrada')
      await listInvoiceLineRowsTx(tx, facilityId, invoice.id)
      await issueLocked(tx, facilityId, principal.staffId, invoice, reference.invoiceSeriesPrefix)
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function issueFromContract(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(prepareDraftSchema, input)
  const facilityId = principal.facilityId
  const reference = await readFinanceReference({ facilityId })
  try {
    await withTransaction(async (tx) => {
      const contract = await lockContract(tx, facilityId, data.contractId)
      if (!contract) throw new HttpError(400, 'contrato não encontrado')
      const invoiceId = await writeDraft(
        tx,
        facilityId,
        principal.staffId,
        reference.invoiceSeriesPrefix,
        contract,
        data.refYear,
        data.refMonth,
        data.kind,
      )
      const invoice = await lockInvoice(tx, facilityId, invoiceId)
      if (!invoice) throw new HttpError(400, 'fatura não encontrada')
      await issueLocked(tx, facilityId, principal.staffId, invoice, reference.invoiceSeriesPrefix)
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function registerPayment(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(registerPaymentSchema, input)
  const facilityId = principal.facilityId
  try {
    await withTransaction(async (tx) => {
      const invoice = await lockInvoice(tx, facilityId, data.invoiceId)
      if (!invoice || invoice.doc_type !== 'fatura') throw new HttpError(400, 'fatura não encontrada')
      const status = asInvoiceStatus(invoice.status)
      const total = centsFromDb(invoice.total_cents)
      const paid = centsFromDb(invoice.paid_cents)
      const nextPaid = assertCents(paid + data.amountCents)
      if (nextPaid > total) throw new HttpError(400, 'o valor excede o em aberto')
      const nextStatus = statusAfterPayment(total, nextPaid)
      assertInvoiceTransition(status, nextStatus)
      const reference = await manualPaymentAdapter.reference({ totalCents: data.amountCents, dueOn: invoice.due_on })
      const paymentId = await insertPayment(tx, facilityId, {
        invoiceId: invoice.id,
        amountCents: data.amountCents,
        method: data.method,
        notes: blankToNull(data.notes),
        recordedBy: principal.staffId,
      })
      const saved = await setInvoiceSettlement(tx, facilityId, invoice.id, { paidCents: nextPaid, status: nextStatus })
      if (!saved) throw new HttpError(400, 'fatura não encontrada')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'invoice.pay',
        entityType: 'payment',
        entityId: paymentId,
        after: { invoiceId: invoice.id, amountCents: data.amountCents, status: nextStatus, reference },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function issueCreditNote(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(creditNoteSchema, input)
  const facilityId = principal.facilityId
  const reference = await readFinanceReference({ facilityId })
  try {
    await withTransaction(async (tx) => {
      const invoice = await lockInvoice(tx, facilityId, data.invoiceId)
      if (!invoice || invoice.doc_type !== 'fatura') throw new HttpError(400, 'fatura não encontrada')
      assertInvoiceTransition(asInvoiceStatus(invoice.status), 'anulada')
      const lines = await listInvoiceLineRowsTx(tx, facilityId, invoice.id)
      const seq = await nextInvoiceSeq(tx, facilityId, reference.invoiceSeriesPrefix, invoice.ref_year)
      const fiscal = await internalFiscalAdapter.register({
        series: reference.invoiceSeriesPrefix,
        seqNumber: seq,
        totalCents: centsFromDb(invoice.total_cents),
      })
      const creditId = await insertInvoice(tx, facilityId, {
        contractId: invoice.contract_id,
        residentId: invoice.resident_id,
        financialFamilyId: invoice.financial_family_id,
        docType: 'nota_credito',
        originalInvoiceId: invoice.id,
        series: reference.invoiceSeriesPrefix,
        seqNumber: seq,
        refYear: invoice.ref_year,
        refMonth: invoice.ref_month,
        issuedOn: todayLisbon(),
        dueOn: invoice.due_on,
        subtotalCents: centsFromDb(invoice.subtotal_cents),
        taxCents: centsFromDb(invoice.tax_cents),
        totalCents: centsFromDb(invoice.total_cents),
        status: 'emitida',
        fiscalExternalId: fiscal.externalId,
        createdBy: principal.staffId,
      })
      for (const line of lines) {
        await insertInvoiceLine(tx, facilityId, {
          invoiceId: creditId,
          lineKind: 'acerto',
          description: line.description,
          quantity: line.quantity,
          unitCents: centsFromDb(line.unit_cents),
          taxRateBps: line.tax_rate_bps,
          exemptionReason: line.exemption_reason,
          totalCents: centsFromDb(line.total_cents),
        })
      }
      const saved = await setInvoiceSettlement(tx, facilityId, invoice.id, {
        paidCents: centsFromDb(invoice.paid_cents),
        status: 'anulada',
      })
      if (!saved) throw new HttpError(400, 'fatura não encontrada')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'invoice.credit',
        entityType: 'invoice',
        entityId: creditId,
        reason: data.reason,
        after: { originalInvoiceId: invoice.id, totalCents: centsFromDb(invoice.total_cents) },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function notifyInvoice(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.whatsapp.notify')
  const data = parseInput(invoiceIdSchema, input)
  const facilityId = principal.facilityId
  const board = await loadBilling(facilityId)
  const invoice = board.invoices.find((item) => item.id === data.invoiceId)
  if (!invoice || !invoice.number) throw new HttpError(400, 'fatura não encontrada')
  if (invoice.status === 'rascunho' || invoice.status === 'anulada') throw new HttpError(400, 'a fatura não pode ser avisada')
  if (!invoice.phone) throw new HttpError(400, 'o familiar não tem telefone')
  const phone = invoice.phone
  const body = `Fatura ${invoice.number} de ${invoice.residentName}, vencimento ${invoice.dueOn}.`
  try {
    await withTransaction(async (tx) => {
      if (!isTransaction(tx)) throw new Error('transação em falta')
      const outboxId = await enqueueInvoiceNotice(tx, { facilityId }, { phone, body })
      await touchInvoiceNotified(tx, facilityId, invoice.id)
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'invoice.notify',
        entityType: 'invoice',
        entityId: invoice.id,
        after: { outboxId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function syncOverdue(token: string | null): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const today = todayLisbon()
  try {
    await withTransaction(async (tx) => {
      const count = await markOverdueRows(tx, principal.facilityId, today)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'invoice.overdue',
        entityType: 'invoice',
        after: { count, today },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(principal.facilityId)
}

export async function readStock(token: string | null): Promise<StockBoard> {
  const principal = await authorizeFirst(token, ['financeiro.stock.view', 'financeiro.stock.consume', 'financeiro.stock.manage'])
  return loadStock(principal.facilityId)
}

export async function saveItem(token: string | null, input: unknown): Promise<StockBoard> {
  const principal = await authorize(token, 'financeiro.stock.manage')
  const data = parseInput(saveItemSchema, input)
  const payload = {
    sku: blankToNull(data.sku),
    name: data.name,
    category: data.category,
    unit: data.unit,
    minQty: milliToQty(assertMilli(data.minMilli, true)),
    active: data.active,
    usageScope: data.usageScope ?? 'interno',
    defaultChargeCents: data.defaultChargeCents ?? null,
  }
  try {
    await withTransaction(async (tx) => {
      const id = data.id
        ? (await updateItem(tx, principal.facilityId, data.id, payload)) ? data.id : null
        : await insertItem(tx, principal.facilityId, payload)
      if (!id) throw new HttpError(400, 'artigo não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'stock.item',
        entityType: 'supply_item',
        entityId: id,
        after: { name: data.name, minMilli: data.minMilli, active: data.active },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStock(principal.facilityId)
}

async function issueStock(
  tx: Transaction,
  facilityId: string,
  actorId: string,
  input: {
    supplyItemId: string
    quantityMilli: number
    movementType: 'saida_operacao' | 'saida_manutencao'
    floorId: string | null
    maintenanceOrderId: string | null
    reason: string
  },
  floors: ReadonlyArray<{ id: string }>,
): Promise<{ movementId: string; costCents: number }> {
  if (input.movementType === 'saida_operacao') {
    if (!input.floorId || !floors.some((floor) => floor.id === input.floorId)) throw new HttpError(400, 'indique o piso')
  }
  const item = await lockItem(tx, facilityId, input.supplyItemId)
  if (!item || item.active !== true) throw new HttpError(400, 'artigo não encontrado')
  const unitCostCents = centsFromDb(item.avg_unit_cost_cents)
  const movementId = await moveStock(tx, facilityId, actorId, item, {
    deltaMilli: -input.quantityMilli,
    movementType: input.movementType,
    unitCostCents,
    supplierBillId: null,
    maintenanceOrderId: input.maintenanceOrderId,
    floorId: input.floorId,
    reason: input.reason,
    reaverage: false,
  })
  await writeAudit(tx, {
    facilityId,
    actorStaffId: actorId,
    action: input.movementType === 'saida_manutencao' ? 'stock.maintenance' : 'stock.consume',
    entityType: 'stock_movement',
    entityId: movementId,
    reason: input.reason,
    after: { supplyItemId: item.id, quantityMilli: input.quantityMilli },
  })
  // ADR-0005: o custo da baixa é quantidade × custo médio, em cêntimos.
  return { movementId, costCents: lineNetCents(input.quantityMilli, unitCostCents) }
}

export async function consumeStock(token: string | null, input: unknown): Promise<StockBoard> {
  const principal = await authorize(token, 'financeiro.stock.consume')
  const data = parseInput(consumeStockSchema, input)
  const facilityId = principal.facilityId
  const reference = await readFinanceReference({ facilityId })
  try {
    await withTransaction(async (tx) => {
      await issueStock(
        tx,
        facilityId,
        principal.staffId,
        {
          supplyItemId: data.supplyItemId,
          quantityMilli: data.quantityMilli,
          movementType: 'saida_operacao',
          floorId: data.floorId,
          maintenanceOrderId: null,
          reason: data.reason,
        },
        reference.floors,
      )
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStock(facilityId)
}

export async function adjustStock(token: string | null, input: unknown): Promise<StockBoard> {
  const principal = await authorize(token, 'financeiro.stock.manage')
  const data = parseInput(adjustStockSchema, input)
  const facilityId = principal.facilityId
  try {
    await withTransaction(async (tx) => {
      const item = await lockItem(tx, facilityId, data.supplyItemId)
      if (!item) throw new HttpError(400, 'artigo não encontrado')
      const movementId = await moveStock(tx, facilityId, principal.staffId, item, {
        deltaMilli: data.quantityDeltaMilli,
        movementType: 'ajuste_inventario',
        unitCostCents: centsFromDb(item.avg_unit_cost_cents),
        supplierBillId: null,
        maintenanceOrderId: null,
        floorId: null,
        residentId: null,
        reason: data.reason,
        reaverage: false,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'stock.adjust',
        entityType: 'stock_movement',
        entityId: movementId,
        reason: data.reason,
        after: { quantityDeltaMilli: data.quantityDeltaMilli },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStock(facilityId)
}

async function requireResident(facilityId: string, residentId: string): Promise<void> {
  const file = await readResidentFileForTenant({ facilityId }, residentId)
  if (!file) throw new HttpError(400, 'utente não encontrado')
}

export async function issueResidentStock(token: string | null, input: unknown): Promise<StockBoard> {
  const principal = await authorize(token, 'financeiro.stock.consume')
  const data = parseInput(issueResidentStockSchema, input)
  // ADR-0003: lançar na conta do utente exige a permissão da cobrança, antes da transação.
  if (data.chargeAccount === true) await authorize(token, 'financeiro.charge.manage')
  const facilityId = principal.facilityId
  await requireResident(facilityId, data.residentId)
  try {
    await withTransaction(async (tx) => {
      const item = await lockItem(tx, facilityId, data.supplyItemId)
      if (!item || item.active !== true) throw new HttpError(400, 'artigo não encontrado')
      const scope = asUsage(item.usage_scope)
      if (scope === 'interno') throw new HttpError(400, 'este artigo não sai para utentes')
      const movementId = await moveStock(tx, facilityId, principal.staffId, item, {
        deltaMilli: -data.quantityMilli,
        movementType: 'saida_utente',
        unitCostCents: centsFromDb(item.avg_unit_cost_cents),
        supplierBillId: null,
        maintenanceOrderId: null,
        floorId: null,
        residentId: data.residentId,
        reason: data.reason,
        reaverage: false,
      })
      let chargeId: string | null = null
      if (data.chargeAccount) {
        const unit = item.default_charge_cents === null ? centsFromDb(item.avg_unit_cost_cents) : centsFromDb(item.default_charge_cents)
        chargeId = await insertCharge(tx, facilityId, {
          residentId: data.residentId,
          catalogItemId: null,
          chargeDate: todayLisbon(),
          description: item.name,
          quantity: milliToQty(data.quantityMilli),
          unitCents: unit,
          taxRateBps: 0,
          exemptionReason: 'Apoio social',
          totalCents: lineNetCents(data.quantityMilli, unit),
          createdBy: principal.staffId,
        })
      }
      // ADR-0008: a saída para o utente e o lançamento na conta gravam-se juntos.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'stock.resident',
        entityType: 'stock_movement',
        entityId: movementId,
        reason: data.reason,
        after: { residentId: data.residentId, quantityMilli: data.quantityMilli, chargeId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStock(facilityId)
}

export async function receiveResidentGoods(token: string | null, input: unknown): Promise<StockBoard> {
  const principal = await authorize(token, 'financeiro.stock.manage')
  const data = parseInput(receiveResidentGoodsSchema, input)
  const facilityId = principal.facilityId
  await requireResident(facilityId, data.residentId)
  if (data.ownership === 'farmacia_lar' && !data.supplierId) throw new HttpError(400, 'indique o fornecedor')
  if (data.ownership === 'farmacia_lar' && !data.invoiceNumber.trim()) throw new HttpError(400, 'indique a fatura')
  const billing = data.ownership === 'familia' ? 'sem_cobranca' : data.chargeAccount ? (data.ownership === 'farmacia_utente' ? 'reembolso_utente' : 'fatura_lar') : 'sem_cobranca'
  // ADR-0003: a conta a pagar e o lançamento na conta pedem a permissão própria, antes da transação.
  if (data.ownership === 'farmacia_lar') await authorize(token, 'financeiro.bill.manage')
  if (billing !== 'sem_cobranca') await authorize(token, 'financeiro.charge.manage')
  try {
    await withTransaction(async (tx) => {
      const current = await findPharmacy(tx, facilityId, {
        residentId: data.residentId,
        itemName: data.itemName,
        ownership: data.ownership,
      })
      const inventoryId = current
        ? current.id
        : await insertPharmacy(tx, facilityId, {
            residentId: data.residentId,
            itemName: data.itemName,
            itemKind: data.itemKind,
            ownership: data.ownership,
            unit: data.unit,
            minQty: milliToQty(data.minMilli),
            expiryDate: data.expiryDate || null,
            notes: blankToNull(data.notes),
          })
      const held = current ? qtyFromDb(current.current_qty) : 0
      const next = held + data.quantityMilli
      if (!Number.isSafeInteger(next) || next < 0) throw new HttpError(400, 'quantidade inválida')
      let supplierBillId: string | null = null
      if (data.ownership === 'farmacia_lar' && data.supplierId) {
        supplierBillId = await insertBill(tx, facilityId, {
          supplierId: data.supplierId,
          purchaseRequestId: null,
          maintenanceOrderId: null,
          category: 'insumos',
          invoiceNumber: data.invoiceNumber.trim(),
          issuedOn: todayLisbon(),
          dueOn: todayLisbon(),
          totalCents: lineNetCents(data.quantityMilli, data.unitCostCents),
          recordedBy: principal.staffId,
        })
      }
      let chargeId: string | null = null
      if (billing !== 'sem_cobranca') {
        chargeId = await insertCharge(tx, facilityId, {
          residentId: data.residentId,
          catalogItemId: null,
          chargeDate: todayLisbon(),
          description: data.itemName,
          quantity: milliToQty(data.quantityMilli),
          unitCents: data.unitCostCents,
          taxRateBps: 0,
          exemptionReason: 'Apoio social',
          totalCents: lineNetCents(data.quantityMilli, data.unitCostCents),
          createdBy: principal.staffId,
        })
      }
      const movementId = await insertPharmacyMovement(tx, facilityId, {
        inventoryId,
        movementType: data.ownership === 'familia' ? 'entrada_familia' : 'entrada_farmacia',
        quantityDelta: milliToQty(data.quantityMilli),
        billingMode: billing,
        unitCostCents: data.unitCostCents,
        supplierBillId,
        residentChargeId: chargeId,
        reason: blankToNull(data.notes),
        recordedBy: principal.staffId,
      })
      await applyPharmacyQty(tx, facilityId, inventoryId, milliToQty(next))
      // ADR-0008: entrada, conta a pagar e conta do utente gravam-se juntas.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'pharmacy.receive',
        entityType: 'resident_inventory_movement',
        entityId: movementId,
        after: { ownership: data.ownership, billing, supplierBillId, chargeId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStock(facilityId)
}

export async function changeResidentStock(token: string | null, input: unknown): Promise<StockBoard> {
  const principal = await authorize(token, 'financeiro.stock.manage')
  const data = parseInput(residentStockChangeSchema, input)
  const facilityId = principal.facilityId
  const delta = data.kind === 'consumo_utente' ? -Math.abs(data.quantityMilli) : data.quantityMilli
  try {
    await withTransaction(async (tx) => {
      const row = await lockPharmacy(tx, facilityId, data.inventoryId)
      if (!row || row.active !== true) throw new HttpError(400, 'artigo do utente não encontrado')
      const next = qtyFromDb(row.current_qty) + delta
      if (!Number.isSafeInteger(next) || next < 0) throw new HttpError(400, 'stock insuficiente')
      const movementId = await insertPharmacyMovement(tx, facilityId, {
        inventoryId: row.id,
        movementType: data.kind,
        quantityDelta: milliToQty(delta),
        billingMode: 'sem_cobranca',
        unitCostCents: 0,
        supplierBillId: null,
        residentChargeId: null,
        reason: data.reason,
        recordedBy: principal.staffId,
      })
      await applyPharmacyQty(tx, facilityId, row.id, milliToQty(next))
      // ADR-0008: consumo e acerto do utente não apagam movimentos.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: data.kind === 'consumo_utente' ? 'pharmacy.consume' : 'pharmacy.adjust',
        entityType: 'resident_inventory_movement',
        entityId: movementId,
        reason: data.reason,
        after: { quantityDeltaMilli: delta },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStock(facilityId)
}

export async function readResidentPharmacyForTenant(ctx: TenantContext, residentId: string): Promise<StockBoard['pharmacy']> {
  const facilityId = requireFacilityId(ctx)
  const board = await loadStock(facilityId)
  return board.pharmacy.filter((line) => line.residentId === residentId)
}

export async function recordStockIssueForTenant(
  ctx: TenantContext & { actorStaffId: string },
  input: unknown,
): Promise<TenantStockResult> {
  // ADR-0003: instalações validam a permissão própria antes de chamar a baixa.
  // ADR-0002: o movimento fica no lar do contexto.
  const facilityId = requireFacilityId(ctx)
  if (!ACTOR.test(ctx.actorStaffId)) throw new HttpError(400, 'dados inválidos')
  const data = parseInput(tenantStockIssueSchema, input)
  const reference = await readFinanceReference({ facilityId })
  try {
    const issued = await withTransaction(async (tx) =>
      issueStock(
        tx,
        facilityId,
        ctx.actorStaffId,
        {
          supplyItemId: data.supplyItemId,
          quantityMilli: data.quantityMilli,
          movementType: data.movementType,
          floorId: data.floorId,
          maintenanceOrderId: data.maintenanceOrderId,
          reason: data.reason,
        },
        reference.floors,
      ),
    )
    const item = (await listItemRows(facilityId)).find((row) => row.id === data.supplyItemId)
    return {
      movementId: issued.movementId,
      quantityMilli: item ? qtyFromDb(item.current_qty) : 0,
      costCents: issued.costCents,
    }
  } catch (error) {
    rethrow(error)
  }
}

export async function readMaintenanceCatalog(ctx: TenantContext): Promise<MaintenanceCatalog> {
  // ADR-0001: leitura pública por facilityId, para quem já validou a permissão da ordem.
  // ADR-0002: artigos e fornecedores ficam no lar do contexto.
  // ADR-0005: o custo médio sai em cêntimos, sem permissão de faturação.
  const facilityId = requireFacilityId(ctx)
  const [items, suppliers] = await Promise.all([listItemRows(facilityId), listSupplierRows(facilityId)])
  return {
    items: items
      .filter((row) => row.active === true)
      .map((row) => ({
        id: row.id,
        name: row.name,
        unit: row.unit,
        quantityMilli: qtyFromDb(row.current_qty),
        avgUnitCents: centsFromDb(row.avg_unit_cost_cents),
      })),
    suppliers: suppliers.map((row) => ({ id: row.id, name: row.name })),
  }
}

export async function readPurchases(token: string | null): Promise<PurchaseBoard> {
  const principal = await authorizeFirst(token, [
    'financeiro.purchase.request',
    'financeiro.purchase.approve',
    'financeiro.bill.manage',
  ])
  return loadPurchases(principal.facilityId)
}

export async function saveSupplier(token: string | null, input: unknown): Promise<PurchaseBoard> {
  const principal = await authorize(token, 'financeiro.purchase.request')
  const data = parseInput(saveSupplierSchema, input)
  const email = blankToNull(data.email)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'dados inválidos')
  try {
    await withTransaction(async (tx) => {
      const id = await insertSupplier(tx, principal.facilityId, {
        name: data.name,
        taxId: blankToNull(data.taxId),
        phone: blankToNull(data.phone),
        email,
        category: blankToNull(data.category),
      })
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'supplier.save',
        entityType: 'supplier',
        entityId: id,
        after: { name: data.name },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadPurchases(principal.facilityId)
}

export async function createPurchase(token: string | null, input: unknown): Promise<PurchaseBoard> {
  const principal = await authorize(token, 'financeiro.purchase.request')
  const data = parseInput(createPurchaseSchema, input)
  const facilityId = principal.facilityId
  const board = await loadPurchases(facilityId)
  if (data.supplierId && !board.suppliers.some((supplier) => supplier.id === data.supplierId)) {
    throw new HttpError(400, 'fornecedor não encontrado')
  }
  for (const item of data.items) {
    if (item.supplyItemId && !board.items.some((known) => known.id === item.supplyItemId)) {
      throw new HttpError(400, 'artigo não encontrado')
    }
  }
  const estimatedCents = moneySum(data.items.map((item) => lineNetCents(item.quantityMilli, item.estUnitCents)))
  try {
    await withTransaction(async (tx) => {
      const id = await insertRequest(tx, facilityId, {
        supplierId: data.supplierId,
        estimatedCents,
        notes: blankToNull(data.notes),
        requestedBy: principal.staffId,
        status: 'rascunho',
      })
      for (const item of data.items) {
        await insertRequestItem(tx, facilityId, {
          requestId: id,
          supplyItemId: item.supplyItemId,
          description: item.description,
          quantity: milliToQty(item.quantityMilli),
          estUnitCents: item.estUnitCents,
        })
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'purchase.create',
        entityType: 'purchase_request',
        entityId: id,
        after: { estimatedCents, items: data.items.length },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadPurchases(facilityId)
}

async function moveRequest(
  token: string | null,
  permission: Permission,
  input: unknown,
  to: PurchaseStatus,
  action: string,
): Promise<PurchaseBoard> {
  const principal = await authorize(token, permission)
  const data = parseInput(requestIdSchema, input)
  try {
    await withTransaction(async (tx) => {
      const request = await lockRequest(tx, principal.facilityId, data.requestId)
      if (!request) throw new HttpError(400, 'pedido não encontrado')
      assertPurchaseTransition(asPurchaseStatus(request.status), to)
      const approved = to === 'aprovado' || to === 'rejeitado'
      const saved = await setRequestStatus(tx, principal.facilityId, request.id, {
        status: to,
        approvedBy: approved ? principal.staffId : null,
        note: blankToNull(data.note),
      })
      if (!saved) throw new HttpError(400, 'pedido não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action,
        entityType: 'purchase_request',
        entityId: request.id,
        reason: blankToNull(data.note),
        after: { status: to },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadPurchases(principal.facilityId)
}

export function submitPurchase(token: string | null, input: unknown): Promise<PurchaseBoard> {
  return moveRequest(token, 'financeiro.purchase.request', input, 'pendente_aprovacao', 'purchase.submit')
}

export function approvePurchase(token: string | null, input: unknown): Promise<PurchaseBoard> {
  return moveRequest(token, 'financeiro.purchase.approve', input, 'aprovado', 'purchase.approve')
}

export function rejectPurchase(token: string | null, input: unknown): Promise<PurchaseBoard> {
  return moveRequest(token, 'financeiro.purchase.approve', input, 'rejeitado', 'purchase.reject')
}

export function cancelPurchase(token: string | null, input: unknown): Promise<PurchaseBoard> {
  return moveRequest(token, 'financeiro.purchase.request', input, 'cancelado', 'purchase.cancel')
}

export async function registerSupplierBill(token: string | null, input: unknown): Promise<PurchaseBoard> {
  const principal = await authorize(token, 'financeiro.bill.manage')
  const data = parseInput(registerBillSchema, input)
  const facilityId = principal.facilityId
  if (data.dueOn < data.issuedOn) throw new HttpError(400, 'o vencimento é anterior à data')
  try {
    await withTransaction(async (tx) => {
      const request = await lockRequest(tx, facilityId, data.requestId)
      if (!request) throw new HttpError(400, 'pedido não encontrado')
      assertPurchaseTransition(asPurchaseStatus(request.status), 'faturado')
      if (!request.supplier_id) throw new HttpError(400, 'indique o fornecedor')
      const items = await listRequestItemRows(tx, facilityId, request.id)
      let totalCents = 0
      const valued = items.map((item) => {
        const net = lineNetCents(qtyFromDb(item.quantity), centsFromDb(item.est_unit_cents))
        totalCents = assertCents(totalCents + net)
        return { item, net }
      })
      const billCategory = data.category ?? 'insumos'
      const billId = await insertBill(tx, facilityId, {
        supplierId: request.supplier_id,
        purchaseRequestId: request.id,
        maintenanceOrderId: null,
        category: billCategory,
        invoiceNumber: data.invoiceNumber,
        issuedOn: assertIsoDate(data.issuedOn),
        dueOn: assertIsoDate(data.dueOn),
        totalCents,
        recordedBy: principal.staffId,
      })
      for (const { item, net } of valued) {
        if (!item.supply_item_id) continue
        const stock = await lockItem(tx, facilityId, item.supply_item_id)
        if (!stock) throw new HttpError(400, 'artigo não encontrado')
        await moveStock(tx, facilityId, principal.staffId, stock, {
          deltaMilli: qtyFromDb(item.quantity),
          movementType: 'entrada_compra',
          unitCostCents: centsFromDb(item.est_unit_cents),
          supplierBillId: billId,
          maintenanceOrderId: null,
          floorId: null,
          reason: `Compra ${data.invoiceNumber}`,
          reaverage: true,
        })
      }
      const saved = await setRequestStatus(tx, facilityId, request.id, { status: 'faturado', approvedBy: null, note: null })
      if (!saved) throw new HttpError(400, 'pedido não encontrado')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'purchase.bill',
        entityType: 'supplier_bill',
        entityId: billId,
        after: { requestId: request.id, totalCents, invoiceNumber: data.invoiceNumber, category: billCategory },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadPurchases(facilityId)
}

export async function registerDirectBill(token: string | null, input: unknown): Promise<PurchaseBoard> {
  const principal = await authorize(token, 'financeiro.bill.manage')
  const data = parseInput(registerDirectBillSchema, input)
  const facilityId = principal.facilityId
  if (data.dueOn < data.issuedOn) throw new HttpError(400, 'o vencimento é anterior à data')
  const suppliers = await listSupplierRows(facilityId)
  if (!suppliers.some((supplier) => supplier.id === data.supplierId)) throw new HttpError(400, 'fornecedor não encontrado')
  try {
    await withTransaction(async (tx) => {
      const billId = await insertBill(tx, facilityId, {
        supplierId: data.supplierId,
        purchaseRequestId: null,
        maintenanceOrderId: null,
        category: data.category,
        invoiceNumber: data.invoiceNumber,
        issuedOn: assertIsoDate(data.issuedOn),
        dueOn: assertIsoDate(data.dueOn),
        totalCents: data.totalCents,
        recordedBy: principal.staffId,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'bill.direct',
        entityType: 'supplier_bill',
        entityId: billId,
        reason: blankToNull(data.notes ?? ''),
        after: {
          supplierId: data.supplierId,
          category: data.category,
          invoiceNumber: data.invoiceNumber,
          totalCents: data.totalCents,
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadPurchases(facilityId)
}

export async function paySupplierBill(token: string | null, input: unknown): Promise<PurchaseBoard> {
  const principal = await authorize(token, 'financeiro.bill.manage')
  const data = parseInput(payBillSchema, input)
  const facilityId = principal.facilityId
  try {
    await withTransaction(async (tx) => {
      const bill = await lockBill(tx, facilityId, data.billId)
      if (!bill) throw new HttpError(400, 'conta não encontrada')
      const status = asBillStatus(bill.status)
      if (status !== 'aberta' && status !== 'paga_parcial' && status !== 'atrasada') {
        throw new HttpError(400, 'a conta não está em aberto')
      }
      const total = centsFromDb(bill.total_cents)
      const paid = centsFromDb(bill.paid_cents)
      const nextPaid = assertCents(paid + data.amountCents)
      if (nextPaid > total) throw new HttpError(400, 'o valor excede o em aberto')
      const nextStatus = nextPaid === total ? 'paga' : 'paga_parcial'
      const saved = await setBillSettlement(tx, facilityId, bill.id, { paidCents: nextPaid, status: nextStatus })
      if (!saved) throw new HttpError(400, 'conta não encontrada')
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'bill.pay',
        entityType: 'supplier_bill',
        entityId: bill.id,
        before: { paidCents: paid, status },
        after: { paidCents: nextPaid, status: nextStatus },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadPurchases(facilityId)
}

export async function openPayableForTenant(
  ctx: TenantContext & { actorStaffId: string },
  input: unknown,
): Promise<TenantPayableResult> {
  // ADR-0003: instalações validam a permissão própria antes de abrir a conta.
  // ADR-0002: a conta a pagar fica no lar do contexto.
  const facilityId = requireFacilityId(ctx)
  if (!ACTOR.test(ctx.actorStaffId)) throw new HttpError(400, 'dados inválidos')
  const data = parseInput(tenantPayableSchema, input)
  if (!billCategorySchema.safeParse(data.category).success) throw new HttpError(400, 'dados inválidos')
  if (data.dueOn < data.issuedOn) throw new HttpError(400, 'o vencimento é anterior à data')
  const suppliers = await listSupplierRows(facilityId)
  if (!suppliers.some((supplier) => supplier.id === data.supplierId)) throw new HttpError(400, 'fornecedor não encontrado')
  try {
    const billId = await withTransaction(async (tx) => {
      const id = await insertBill(tx, facilityId, {
        supplierId: data.supplierId,
        purchaseRequestId: null,
        maintenanceOrderId: data.maintenanceOrderId,
        category: data.category,
        invoiceNumber: data.invoiceNumber,
        issuedOn: assertIsoDate(data.issuedOn),
        dueOn: assertIsoDate(data.dueOn),
        totalCents: data.totalCents,
        recordedBy: ctx.actorStaffId,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.actorStaffId,
        action: 'payable.open',
        entityType: 'supplier_bill',
        entityId: id,
        after: { totalCents: data.totalCents, category: data.category, invoiceNumber: data.invoiceNumber },
      })
      return id
    })
    return { billId }
  } catch (error) {
    rethrow(error)
  }
}

export async function readCashflow(token: string | null): Promise<CashBoard> {
  const principal = await authorize(token, 'financeiro.cashflow.view')
  return loadCash(principal.facilityId)
}

export type { BillingBoard, CashBoard, ContractBoard, PurchaseBoard, StockBoard, TenantPayableResult, TenantStockResult }
