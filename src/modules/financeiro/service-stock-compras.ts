import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction, type Transaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { readResidentFileForTenant } from '../clinica/service.ts'
import { readFinanceReference } from '../gestao/service.ts'
import {
  applyItemBalance,
  applyPharmacyQty,
  findPharmacy,
  insertPharmacy,
  insertPharmacyMovement,
  insertBill,
  insertCharge,
  insertItem,
  insertMovement,
  insertRequest,
  insertRequestItem,
  insertSupplier,
  listItemRows,
  listMaintenanceOrderProviderRows,
  listRequestItemRows,
  listSupplierRows,
  lockBill,
  lockItem,
  lockPharmacy,
  lockRequest,
  setBillSettlement,
  setRequestStatus,
  updateItem,
  type ItemRow,
} from './repo.ts'
import {
  assertCents,
  assertIsoDate,
  assertMilli,
  assertPurchaseTransition,
  blankToNull,
  centsFromDb,
  lineNetCents,
  milliToQty,
  qtyFromDb,
  todayLisbon,
  weightedAverageCents,
} from './rules.ts'
import {
  adjustStockSchema,
  billCategorySchema,
  consumeStockSchema,
  createPurchaseSchema,
  issueResidentStockSchema,
  receiveResidentGoodsSchema,
  residentStockChangeSchema,
  payBillSchema,
  registerBillSchema,
  registerDirectBillSchema,
  requestIdSchema,
  saveItemSchema,
  saveSupplierSchema,
  tenantPayableSchema,
  tenantStockIssueSchema,
  type MaintenanceCatalog,
  type PurchaseBoard,
  type PurchaseStatus,
  type StockBoard,
  type StockMovement,
  type TenantPayableResult,
  type TenantStockResult,
} from './schemas.ts'
import {
  parseInput,
  authorize,
  authorizeFirst,
  rethrow,
  moneySum,
  invoiceNumber,
  asPurchaseStatus,
  asBillStatus,
  asUsage,
  loadStock,
  loadPurchases,
} from './service-comum.ts'

const ACTOR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

export async function readMaintenanceOrderProviders(ctx: TenantContext): Promise<Record<string, string>> {
  const facilityId = requireFacilityId(ctx)
  const rows = await listMaintenanceOrderProviderRows(facilityId)
  return Object.fromEntries(rows.map((row) => [row.maintenance_order_id, row.provider_name]))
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
