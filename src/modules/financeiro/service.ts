import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction, type Transaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { listResidentsForTenant, readResidentFileForTenant, type ResidentFile } from '../clinica/service.ts'
import { readFinanceReference, type FinanceReference } from '../gestao/service.ts'
import {
  applyItemBalance,
  applyPharmacyQty,
  findPharmacy,
  insertPharmacy,
  insertPharmacyMovement,
  listPharmacyRows,
  findActiveContract,
  insertBill,
  insertCharge,
  insertContract,
  insertItem,
  insertMovement,
  insertRequest,
  insertRequestItem,
  insertSupplier,
  insertTemplate,
  listBillRows,
  listContractRows,
  listItemRows,
  listMovementRows,
  listRequestItemRows,
  listRequestRows,
  listSupplierRows,
  listTemplateRows,
  lockBill,
  lockContract,
  lockItem,
  lockPharmacy,
  lockRequest,
  setBillSettlement,
  setRequestStatus,
  updateContract,
  updateItem,
  updateTemplate,
  type ItemRow,
} from './repo.ts'
import {
  assertCents,
  assertIsoDate,
  assertMilli,
  assertPurchaseTransition,
  assertTaxRateBps,
  blankToNull,
  centsFromDb,
  lineNetCents,
  milliToQty,
  qtyFromDb,
  stockValueCents,
  todayLisbon,
  weightedAverageCents,
} from './rules.ts'
import {
  adjustStockSchema,
  billCategorySchema,
  billStatusSchema,
  consumeStockSchema,
  createPurchaseSchema,
  issueResidentStockSchema,
  receiveResidentGoodsSchema,
  residentStockChangeSchema,
  payBillSchema,
  purchaseStatusSchema,
  registerBillSchema,
  registerDirectBillSchema,
  requestIdSchema,
  saveContractSchema,
  saveItemSchema,
  saveSupplierSchema,
  saveTemplateSchema,
  supplyCategorySchema,
  tenantPayableSchema,
  tenantStockIssueSchema,
  type BillLine,
  type BillStatus,
  type BillingBoard,
  type CashBoard,
  type ContractBoard,
  type ContractLine,
  type MaintenanceCatalog,
  type MovementLine,
  type PurchaseBoard,
  type PurchaseLine,
  type PurchaseStatus,
  type StockBoard,
  type StockMovement,
  type SupplyCategory,
  type TemplateLine,
  type TenantPayableResult,
  type TenantStockResult,
} from './schemas.ts'
import {
  parseInput,
  authorize,
  authorizeFirst,
  rethrow,
  asTiming,
  asExtras,
  asMid,
  asContractStatus,
  presentResident,
  moneySum,
  invoiceNumber,
  directory,
  loadBilling,
} from './service-comum.ts'

const ACTOR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
export { cancelOpenCharge, createResidentInvoice, issueCreditNote, issueFromContract, issueInvoice, notifyInvoice, prepareDraft, previewResidentInvoice, readBilling, registerPayment, saveCharge, saveRecurringCharge, syncOverdue, toggleRecurringCharge } from './service-faturacao.ts'
