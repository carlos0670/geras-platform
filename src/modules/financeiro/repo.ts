import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import type { ContractRow } from './repo-contratos.ts'

export type ItemRow = {
  id: string
  sku: string | null
  name: string
  category: string
  unit: string
  current_qty: string
  min_qty: string
  avg_unit_cost_cents: string
  usage_scope: string
  default_charge_cents: string | null
  active: boolean
}

export type MovementRow = {
  id: string
  supply_item_id: string
  movement_type: string
  quantity_delta: string
  unit_cost_cents: string
  reason: string | null
  created_at: Date | string
}

export type SupplierRow = {
  id: string
  name: string
  tax_id: string | null
  phone: string | null
  email: string | null
  category: string | null
  active: boolean
}

export type RequestRow = {
  id: string
  supplier_id: string | null
  estimated_total_cents: string
  status: string
  notes: string | null
  item_count: string
}

export type RequestItemRow = {
  id: string
  purchase_request_id: string
  supply_item_id: string | null
  description: string
  quantity: string
  est_unit_cents: string
}

export type BillRow = {
  id: string
  supplier_id: string
  purchase_request_id: string | null
  maintenance_order_id: string | null
  category: string
  invoice_number: string
  issued_on: string
  due_on: string
  total_cents: string
  paid_cents: string
  status: string
}

export async function listItemRows(facilityId: string): Promise<ItemRow[]> {
  return query<ItemRow>(
    { facilityId },
    `SELECT id, sku, name, category, unit, current_qty::text AS current_qty, min_qty::text AS min_qty,
            avg_unit_cost_cents::text AS avg_unit_cost_cents, usage_scope,
            default_charge_cents::text AS default_charge_cents, active
     FROM supply_items
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function lockItem(tx: Transaction, facilityId: string, itemId: string): Promise<ItemRow | null> {
  const rows = await queryInTransaction<ItemRow>(
    tx,
    { facilityId },
    `SELECT id, sku, name, category, unit, current_qty::text AS current_qty, min_qty::text AS min_qty,
            avg_unit_cost_cents::text AS avg_unit_cost_cents, usage_scope,
            default_charge_cents::text AS default_charge_cents, active
     FROM supply_items
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [itemId],
  )
  return rows[0] ?? null
}

export async function insertItem(
  tx: Transaction,
  facilityId: string,
  input: {
    sku: string | null
    name: string
    category: string
    unit: string
    minQty: string
    active: boolean
    usageScope: string
    defaultChargeCents: number | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO supply_items (
       facility_id, sku, name, category, unit, current_qty, min_qty, avg_unit_cost_cents, active,
       usage_scope, default_charge_cents
     ) VALUES ($1, $2, $3, $4, $5, 0, $6::numeric, 0, $7, $8, $9)
     RETURNING id`,
    [input.sku, input.name, input.category, input.unit, input.minQty, input.active, input.usageScope, input.defaultChargeCents],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('artigo não gravado')
  return id
}

export async function updateItem(
  tx: Transaction,
  facilityId: string,
  itemId: string,
  input: {
    sku: string | null
    name: string
    category: string
    unit: string
    minQty: string
    active: boolean
    usageScope: string
    defaultChargeCents: number | null
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE supply_items
     SET sku = $3, name = $4, category = $5, unit = $6, min_qty = $7::numeric, active = $8,
         usage_scope = $9, default_charge_cents = $10
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [itemId, input.sku, input.name, input.category, input.unit, input.minQty, input.active, input.usageScope, input.defaultChargeCents],
  )
  return rows.length === 1
}

export async function applyItemBalance(
  tx: Transaction,
  facilityId: string,
  itemId: string,
  input: { quantity: string; avgUnitCents: number },
): Promise<void> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE supply_items
     SET current_qty = $3::numeric, avg_unit_cost_cents = $4
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [itemId, input.quantity, input.avgUnitCents],
  )
  if (rows.length !== 1) throw new Error('saldo não gravado')
}

export async function insertMovement(
  tx: Transaction,
  facilityId: string,
  input: {
    supplyItemId: string
    movementType: string
    quantityDelta: string
    unitCostCents: number
    supplierBillId: string | null
    maintenanceOrderId: string | null
    floorId: string | null
    residentId: string | null
    reason: string | null
    recordedBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO stock_movements (
       facility_id, supply_item_id, movement_type, quantity_delta, unit_cost_cents,
       supplier_bill_id, maintenance_order_id, floor_id, resident_id, reason, recorded_by
     ) VALUES ($1, $2::uuid, $3, $4::numeric, $5, $6::uuid, $7::uuid, $8::uuid, $9::uuid, $10, $11::uuid)
     RETURNING id`,
    [
      input.supplyItemId,
      input.movementType,
      input.quantityDelta,
      input.unitCostCents,
      input.supplierBillId,
      input.maintenanceOrderId,
      input.floorId,
      input.residentId,
      input.reason,
      input.recordedBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('movimento não gravado')
  return id
}

export async function listMovementRows(facilityId: string): Promise<MovementRow[]> {
  return query<MovementRow>(
    { facilityId },
    `SELECT id, supply_item_id, movement_type, quantity_delta::text AS quantity_delta,
            unit_cost_cents::text AS unit_cost_cents, reason, created_at
     FROM stock_movements
     WHERE facility_id = $1
     ORDER BY created_at DESC
     LIMIT 80`,
  )
}

export async function listSupplierRows(facilityId: string): Promise<SupplierRow[]> {
  return query<SupplierRow>(
    { facilityId },
    `SELECT id, name, tax_id, phone, email, category, active FROM suppliers WHERE facility_id = $1 AND active = TRUE ORDER BY name`,
  )
}

export async function insertSupplier(
  tx: Transaction,
  facilityId: string,
  input: { name: string; taxId: string | null; phone: string | null; email: string | null; category: string | null },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO suppliers (facility_id, name, tax_id, phone, email, category)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [input.name, input.taxId, input.phone, input.email, input.category],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('fornecedor não gravado')
  return id
}

export async function listRequestRows(facilityId: string): Promise<RequestRow[]> {
  return query<RequestRow>(
    { facilityId },
    `SELECT r.id, r.supplier_id, r.estimated_total_cents::text AS estimated_total_cents, r.status, r.notes,
            (SELECT COUNT(*)::text FROM purchase_request_items i
              WHERE i.facility_id = r.facility_id AND i.purchase_request_id = r.id) AS item_count
     FROM purchase_requests r
     WHERE r.facility_id = $1
     ORDER BY r.created_at DESC`,
  )
}

export async function listRequestItemRows(tx: Transaction, facilityId: string, requestId: string): Promise<RequestItemRow[]> {
  return queryInTransaction<RequestItemRow>(
    tx,
    { facilityId },
    `SELECT id, purchase_request_id, supply_item_id, description, quantity::text AS quantity,
            est_unit_cents::text AS est_unit_cents
     FROM purchase_request_items
     WHERE facility_id = $1 AND purchase_request_id = $2::uuid
     ORDER BY id`,
    [requestId],
  )
}

export async function lockRequest(tx: Transaction, facilityId: string, requestId: string): Promise<RequestRow | null> {
  const rows = await queryInTransaction<RequestRow>(
    tx,
    { facilityId },
    `SELECT id, supplier_id, estimated_total_cents::text AS estimated_total_cents, status, notes, '0' AS item_count
     FROM purchase_requests
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [requestId],
  )
  return rows[0] ?? null
}

export async function insertRequest(
  tx: Transaction,
  facilityId: string,
  input: { supplierId: string | null; estimatedCents: number; notes: string | null; requestedBy: string; status: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO purchase_requests (facility_id, supplier_id, requested_by, estimated_total_cents, status, notes)
     VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6)
     RETURNING id`,
    [input.supplierId, input.requestedBy, input.estimatedCents, input.status, input.notes],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('pedido não gravado')
  return id
}

export async function insertRequestItem(
  tx: Transaction,
  facilityId: string,
  input: { requestId: string; supplyItemId: string | null; description: string; quantity: string; estUnitCents: number },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO purchase_request_items (facility_id, purchase_request_id, supply_item_id, description, quantity, est_unit_cents)
     VALUES ($1, $2::uuid, $3::uuid, $4, $5::numeric, $6)`,
    [input.requestId, input.supplyItemId, input.description, input.quantity, input.estUnitCents],
  )
}

export async function setRequestStatus(
  tx: Transaction,
  facilityId: string,
  requestId: string,
  input: { status: string; approvedBy: string | null; note: string | null },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE purchase_requests
     SET status = $3,
         approved_by = COALESCE($4::uuid, approved_by),
         approved_at = CASE WHEN $4::uuid IS NULL THEN approved_at ELSE now() END,
         decision_note = COALESCE($5, decision_note),
         updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [requestId, input.status, input.approvedBy, input.note],
  )
  return rows.length === 1
}

export async function listBillRows(facilityId: string): Promise<BillRow[]> {
  return query<BillRow>(
    { facilityId },
    `SELECT id, supplier_id, purchase_request_id, maintenance_order_id, category, invoice_number,
            to_char(issued_on, 'YYYY-MM-DD') AS issued_on,
            to_char(due_on, 'YYYY-MM-DD') AS due_on,
            total_cents::text AS total_cents, paid_cents::text AS paid_cents, status
     FROM supplier_bills
     WHERE facility_id = $1
     ORDER BY due_on, invoice_number`,
  )
}

export async function lockBill(tx: Transaction, facilityId: string, billId: string): Promise<BillRow | null> {
  const rows = await queryInTransaction<BillRow>(
    tx,
    { facilityId },
    `SELECT id, supplier_id, purchase_request_id, maintenance_order_id, category, invoice_number,
            to_char(issued_on, 'YYYY-MM-DD') AS issued_on,
            to_char(due_on, 'YYYY-MM-DD') AS due_on,
            total_cents::text AS total_cents, paid_cents::text AS paid_cents, status
     FROM supplier_bills
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [billId],
  )
  return rows[0] ?? null
}

export async function insertBill(
  tx: Transaction,
  facilityId: string,
  input: {
    supplierId: string
    purchaseRequestId: string | null
    maintenanceOrderId: string | null
    category: string
    invoiceNumber: string
    issuedOn: string
    dueOn: string
    totalCents: number
    recordedBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO supplier_bills (
       facility_id, supplier_id, purchase_request_id, maintenance_order_id, category,
       invoice_number, issued_on, due_on, total_cents, paid_cents, status, recorded_by
     ) VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7::date, $8::date, $9, 0, 'aberta', $10::uuid)
     RETURNING id`,
    [
      input.supplierId,
      input.purchaseRequestId,
      input.maintenanceOrderId,
      input.category,
      input.invoiceNumber,
      input.issuedOn,
      input.dueOn,
      input.totalCents,
      input.recordedBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('conta não gravada')
  return id
}

export async function setBillSettlement(
  tx: Transaction,
  facilityId: string,
  billId: string,
  input: { paidCents: number; status: string },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE supplier_bills SET paid_cents = $3, status = $4 WHERE facility_id = $1 AND id = $2::uuid RETURNING id`,
    [billId, input.paidCents, input.status],
  )
  return rows.length === 1
}

export type PharmacyRow = {
  id: string
  resident_id: string
  item_name: string
  item_kind: string
  ownership: string
  unit: string
  current_qty: string
  min_qty: string
  expiry_date: string | null
  active: boolean
}

export async function listPharmacyRows(facilityId: string): Promise<PharmacyRow[]> {
  return query<PharmacyRow>(
    { facilityId },
    `SELECT id, resident_id, item_name, item_kind, ownership, unit,
            current_qty::text AS current_qty, min_qty::text AS min_qty,
            to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, active
     FROM resident_inventory
     WHERE facility_id = $1
     ORDER BY item_name`,
  )
}

export async function lockPharmacy(tx: Transaction, facilityId: string, inventoryId: string): Promise<PharmacyRow | null> {
  const rows = await queryInTransaction<PharmacyRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, item_name, item_kind, ownership, unit,
            current_qty::text AS current_qty, min_qty::text AS min_qty,
            to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, active
     FROM resident_inventory
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [inventoryId],
  )
  return rows[0] ?? null
}

export async function findPharmacy(
  tx: Transaction,
  facilityId: string,
  input: { residentId: string; itemName: string; ownership: string },
): Promise<PharmacyRow | null> {
  const rows = await queryInTransaction<PharmacyRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, item_name, item_kind, ownership, unit,
            current_qty::text AS current_qty, min_qty::text AS min_qty,
            to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date, active
     FROM resident_inventory
     WHERE facility_id = $1 AND resident_id = $2::uuid AND item_name = $3 AND ownership = $4 AND active
     FOR UPDATE`,
    [input.residentId, input.itemName, input.ownership],
  )
  return rows[0] ?? null
}

export async function insertPharmacy(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    itemName: string
    itemKind: string
    ownership: string
    unit: string
    minQty: string
    expiryDate: string | null
    notes: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO resident_inventory (
       facility_id, resident_id, item_name, item_kind, ownership, unit, min_qty, expiry_date, notes
     ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::numeric, $8::date, $9)
     RETURNING id`,
    [input.residentId, input.itemName, input.itemKind, input.ownership, input.unit, input.minQty, input.expiryDate, input.notes],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('stock do utente não gravado')
  return id
}

export async function applyPharmacyQty(tx: Transaction, facilityId: string, inventoryId: string, quantity: string): Promise<void> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_inventory
     SET current_qty = $3::numeric, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [inventoryId, quantity],
  )
  if (rows.length !== 1) throw new Error('saldo do utente não gravado')
}

export async function insertPharmacyMovement(
  tx: Transaction,
  facilityId: string,
  input: {
    inventoryId: string
    movementType: string
    quantityDelta: string
    billingMode: string
    unitCostCents: number
    supplierBillId: string | null
    residentChargeId: string | null
    reason: string | null
    recordedBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO resident_inventory_movements (
       facility_id, resident_inventory_id, movement_type, quantity_delta, billing_mode,
       unit_cost_cents, supplier_bill_id, resident_charge_id, reason, recorded_by
     ) VALUES ($1, $2::uuid, $3, $4::numeric, $5, $6, $7::uuid, $8::uuid, $9, $10::uuid)
     RETURNING id`,
    [
      input.inventoryId,
      input.movementType,
      input.quantityDelta,
      input.billingMode,
      input.unitCostCents,
      input.supplierBillId,
      input.residentChargeId,
      input.reason,
      input.recordedBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('movimento do utente não gravado')
  return id
}

export type { ContractRow, TemplateRow } from './repo-contratos.ts'
export { findActiveContract, insertContract, insertTemplate, listContractRows, listTemplateRows, lockContract, updateContract, updateTemplate } from './repo-contratos.ts'

export type { ChargeRow, InvoiceLineRow, InvoiceRow, RecurringChargeRow } from './repo-faturacao.ts'
export { cancelCharge, findActiveContractRowTx, hasBaseInvoiceForPeriodTx, insertCharge, insertInvoice, insertInvoiceLine, insertPayment, insertRecurringCharge, listChargeRows, listInvoiceIdsWithBaseLine, listInvoiceLineRows, listInvoiceLineRowsTx, listInvoiceRows, listRecurringChargeRows, listRecurringChargeRowsByIdsTx, lockInvoice, lockPendingCharges, lockPendingChargesByIds, lockRecurringCharge, markChargeInvoiced, markInvoiceIssued, markOverdueRows, nextInvoiceSeq, setInvoiceSettlement, setRecurringChargeState, touchInvoiceNotified, updateRecurringCharge } from './repo-faturacao.ts'
