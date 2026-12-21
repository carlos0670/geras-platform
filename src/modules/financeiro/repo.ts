import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type TemplateRow = {
  id: string
  name: string
  billing_timing: string
  extras_billing_mode: string
  mid_month_rule: string
  default_due_day: number
  default_tax_rate_bps: number
  default_exemption_code: string | null
  active: boolean
}

export type ContractRow = {
  id: string
  resident_id: string
  template_id: string | null
  financial_family_id: string
  starts_on: string
  ends_on: string | null
  monthly_cents: string
  is_manual_override: boolean
  override_reason: string | null
  billing_timing: string
  extras_billing_mode: string
  mid_month_rule: string
  due_day: number
  tax_rate_bps: number
  exemption_reason: string | null
  status: string
}

export type ChargeRow = {
  id: string
  resident_id: string
  charge_date: string
  description: string
  quantity: string
  unit_cents: string
  tax_rate_bps: number
  exemption_reason: string | null
  total_cents: string
  status: string
}

export type InvoiceRow = {
  id: string
  contract_id: string | null
  resident_id: string
  financial_family_id: string
  doc_type: string
  original_invoice_id: string | null
  series: string
  seq_number: number
  ref_year: number
  ref_month: number
  issued_on: string | null
  due_on: string
  subtotal_cents: string
  tax_cents: string
  total_cents: string
  paid_cents: string
  status: string
}

export type InvoiceLineRow = {
  id: string
  invoice_id: string
  line_kind: string
  description: string
  quantity: string
  unit_cents: string
  tax_rate_bps: number
  exemption_reason: string | null
  total_cents: string
}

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

export type RecurringChargeRow = {
  id: string
  resident_id: string
  catalog_item_id: string | null
  description: string
  quantity: string
  unit_cents: string
  tax_rate_bps: number
  exemption_reason: string | null
  starts_on: string
  ends_on: string | null
  active: boolean
}

const templateColumns = `
  id, name, billing_timing, extras_billing_mode, mid_month_rule, default_due_day,
  default_tax_rate_bps, default_exemption_code, active
`

export async function listTemplateRows(facilityId: string): Promise<TemplateRow[]> {
  return query<TemplateRow>(
    { facilityId },
    `SELECT ${templateColumns}
     FROM contract_templates
     WHERE facility_id = $1
     ORDER BY name`,
  )
}

export async function insertTemplate(
  tx: Transaction,
  facilityId: string,
  input: {
    name: string
    billingTiming: string
    extrasBillingMode: string
    midMonthRule: string
    defaultDueDay: number
    defaultTaxRateBps: number
    defaultExemptionCode: string | null
    active: boolean
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO contract_templates (
       facility_id, name, billing_timing, extras_billing_mode, mid_month_rule,
       default_due_day, default_tax_rate_bps, default_exemption_code, active
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      input.name,
      input.billingTiming,
      input.extrasBillingMode,
      input.midMonthRule,
      input.defaultDueDay,
      input.defaultTaxRateBps,
      input.defaultExemptionCode,
      input.active,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('modelo não gravado')
  return id
}

export async function updateTemplate(
  tx: Transaction,
  facilityId: string,
  templateId: string,
  input: {
    name: string
    billingTiming: string
    extrasBillingMode: string
    midMonthRule: string
    defaultDueDay: number
    defaultTaxRateBps: number
    defaultExemptionCode: string | null
    active: boolean
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE contract_templates
     SET name = $3, billing_timing = $4, extras_billing_mode = $5, mid_month_rule = $6,
         default_due_day = $7, default_tax_rate_bps = $8, default_exemption_code = $9, active = $10
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [
      templateId,
      input.name,
      input.billingTiming,
      input.extrasBillingMode,
      input.midMonthRule,
      input.defaultDueDay,
      input.defaultTaxRateBps,
      input.defaultExemptionCode,
      input.active,
    ],
  )
  return rows.length === 1
}

export async function listContractRows(facilityId: string): Promise<ContractRow[]> {
  return query<ContractRow>(
    { facilityId },
    `SELECT id, resident_id, template_id, financial_family_id,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
            monthly_cents::text AS monthly_cents, is_manual_override, override_reason,
            billing_timing, extras_billing_mode, mid_month_rule, due_day, tax_rate_bps,
            exemption_reason, status
     FROM resident_contracts
     WHERE facility_id = $1
     ORDER BY starts_on DESC, id`,
  )
}

export async function findActiveContract(facilityId: string, residentId: string, exceptId: string | null): Promise<boolean> {
  const rows = await query<{ id: string }>(
    { facilityId },
    `SELECT id FROM resident_contracts
     WHERE facility_id = $1 AND resident_id = $2::uuid AND status = 'ativo'
       AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [residentId, exceptId],
  )
  return rows.length > 0
}

export async function lockContract(tx: Transaction, facilityId: string, contractId: string): Promise<ContractRow | null> {
  const rows = await queryInTransaction<ContractRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, template_id, financial_family_id,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
            monthly_cents::text AS monthly_cents, is_manual_override, override_reason,
            billing_timing, extras_billing_mode, mid_month_rule, due_day, tax_rate_bps,
            exemption_reason, status
     FROM resident_contracts
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [contractId],
  )
  return rows[0] ?? null
}

export async function insertContract(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    templateId: string | null
    financialFamilyId: string
    startsOn: string
    endsOn: string | null
    monthlyCents: number
    manualOverride: boolean
    overrideReason: string | null
    billingTiming: string
    extrasBillingMode: string
    midMonthRule: string
    dueDay: number
    taxRateBps: number
    exemptionReason: string | null
    status: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO resident_contracts (
       facility_id, resident_id, template_id, financial_family_id, starts_on, ends_on,
       monthly_cents, is_manual_override, override_reason, billing_timing, extras_billing_mode,
       mid_month_rule, due_day, tax_rate_bps, exemption_reason, status
     ) VALUES (
       $1, $2::uuid, $3::uuid, $4::uuid, $5::date, $6::date,
       $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
     )
     RETURNING id`,
    [
      input.residentId,
      input.templateId,
      input.financialFamilyId,
      input.startsOn,
      input.endsOn,
      input.monthlyCents,
      input.manualOverride,
      input.overrideReason,
      input.billingTiming,
      input.extrasBillingMode,
      input.midMonthRule,
      input.dueDay,
      input.taxRateBps,
      input.exemptionReason,
      input.status,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('contrato não gravado')
  return id
}

export async function updateContract(
  tx: Transaction,
  facilityId: string,
  contractId: string,
  input: {
    templateId: string | null
    financialFamilyId: string
    startsOn: string
    endsOn: string | null
    monthlyCents: number
    manualOverride: boolean
    overrideReason: string | null
    billingTiming: string
    extrasBillingMode: string
    midMonthRule: string
    dueDay: number
    taxRateBps: number
    exemptionReason: string | null
    status: string
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_contracts
     SET template_id = $3::uuid, financial_family_id = $4::uuid, starts_on = $5::date, ends_on = $6::date,
         monthly_cents = $7, is_manual_override = $8, override_reason = $9, billing_timing = $10,
         extras_billing_mode = $11, mid_month_rule = $12, due_day = $13, tax_rate_bps = $14,
         exemption_reason = $15, status = $16, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [
      contractId,
      input.templateId,
      input.financialFamilyId,
      input.startsOn,
      input.endsOn,
      input.monthlyCents,
      input.manualOverride,
      input.overrideReason,
      input.billingTiming,
      input.extrasBillingMode,
      input.midMonthRule,
      input.dueDay,
      input.taxRateBps,
      input.exemptionReason,
      input.status,
    ],
  )
  return rows.length === 1
}

export async function listChargeRows(facilityId: string): Promise<ChargeRow[]> {
  return query<ChargeRow>(
    { facilityId },
    `SELECT id, resident_id, to_char(charge_date, 'YYYY-MM-DD') AS charge_date, description,
            quantity::text AS quantity, unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason,
            total_cents::text AS total_cents, status
     FROM resident_charges
     WHERE facility_id = $1
     ORDER BY charge_date DESC, id`,
  )
}

export async function lockPendingCharges(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  beforeDate: string | null,
): Promise<ChargeRow[]> {
  return queryInTransaction<ChargeRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, to_char(charge_date, 'YYYY-MM-DD') AS charge_date, description,
            quantity::text AS quantity, unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason,
            total_cents::text AS total_cents, status
     FROM resident_charges
     WHERE facility_id = $1 AND resident_id = $2::uuid AND status = 'pendente'
       AND ($3::date IS NULL OR charge_date < $3::date)
     ORDER BY charge_date, id
     FOR UPDATE`,
    [residentId, beforeDate],
  )
}

export async function insertCharge(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    catalogItemId: string | null
    chargeDate: string
    description: string
    quantity: string
    unitCents: number
    taxRateBps: number
    exemptionReason: string | null
    totalCents: number
    createdBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO resident_charges (
       facility_id, resident_id, catalog_item_id, charge_date, description, quantity,
       unit_cents, tax_rate_bps, exemption_reason, total_cents, status, created_by
     ) VALUES ($1, $2::uuid, $3::uuid, $4::date, $5, $6::numeric, $7, $8, $9, $10, 'pendente', $11::uuid)
     RETURNING id`,
    [
      input.residentId,
      input.catalogItemId,
      input.chargeDate,
      input.description,
      input.quantity,
      input.unitCents,
      input.taxRateBps,
      input.exemptionReason,
      input.totalCents,
      input.createdBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('extra não gravado')
  return id
}

export async function cancelCharge(tx: Transaction, facilityId: string, chargeId: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_charges
     SET status = 'cancelado'
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'pendente'
     RETURNING id`,
    [chargeId],
  )
  return rows.length === 1
}

export async function findActiveContractRowTx(
  tx: Transaction,
  facilityId: string,
  residentId: string,
): Promise<ContractRow | null> {
  const rows = await queryInTransaction<ContractRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, template_id, financial_family_id,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
            monthly_cents::text AS monthly_cents, is_manual_override, override_reason,
            billing_timing, extras_billing_mode, mid_month_rule, due_day, tax_rate_bps,
            exemption_reason, status
     FROM resident_contracts
     WHERE facility_id = $1 AND resident_id = $2::uuid AND status = 'ativo'
     LIMIT 1
     FOR UPDATE`,
    [residentId],
  )
  return rows[0] ?? null
}

export async function lockPendingChargesByIds(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  chargeIds: readonly string[],
): Promise<ChargeRow[]> {
  if (chargeIds.length === 0) return []
  return queryInTransaction<ChargeRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, to_char(charge_date, 'YYYY-MM-DD') AS charge_date, description,
            quantity::text AS quantity, unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason,
            total_cents::text AS total_cents, status
     FROM resident_charges
     WHERE facility_id = $1 AND resident_id = $2::uuid AND status = 'pendente' AND id = ANY($3::uuid[])
     ORDER BY charge_date, id
     FOR UPDATE`,
    [residentId, chargeIds],
  )
}

export async function listRecurringChargeRows(facilityId: string): Promise<RecurringChargeRow[]> {
  return query<RecurringChargeRow>(
    { facilityId },
    `SELECT id, resident_id, catalog_item_id, description, quantity::text AS quantity,
            unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
            active
     FROM resident_recurring_charges
     WHERE facility_id = $1
     ORDER BY active DESC, starts_on DESC, description`,
  )
}

export async function listRecurringChargeRowsByIdsTx(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  ids: readonly string[],
): Promise<RecurringChargeRow[]> {
  if (ids.length === 0) return []
  return queryInTransaction<RecurringChargeRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, catalog_item_id, description, quantity::text AS quantity,
            unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
            active
     FROM resident_recurring_charges
     WHERE facility_id = $1 AND resident_id = $2::uuid AND id = ANY($3::uuid[]) AND active = TRUE
     ORDER BY starts_on, id
     FOR UPDATE`,
    [residentId, ids],
  )
}

export async function lockRecurringCharge(
  tx: Transaction,
  facilityId: string,
  recurringId: string,
): Promise<RecurringChargeRow | null> {
  const rows = await queryInTransaction<RecurringChargeRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, catalog_item_id, description, quantity::text AS quantity,
            unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
            active
     FROM resident_recurring_charges
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [recurringId],
  )
  return rows[0] ?? null
}

export async function insertRecurringCharge(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    catalogItemId: string | null
    description: string
    quantity: string
    unitCents: number
    taxRateBps: number
    exemptionReason: string | null
    startsOn: string
    endsOn: string | null
    createdBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO resident_recurring_charges (
       facility_id, resident_id, catalog_item_id, description, quantity, unit_cents,
       tax_rate_bps, exemption_reason, starts_on, ends_on, active, created_by
     ) VALUES ($1, $2::uuid, $3::uuid, $4, $5::numeric, $6, $7, $8, $9::date, $10::date, TRUE, $11::uuid)
     RETURNING id`,
    [
      input.residentId,
      input.catalogItemId,
      input.description,
      input.quantity,
      input.unitCents,
      input.taxRateBps,
      input.exemptionReason,
      input.startsOn,
      input.endsOn,
      input.createdBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('cobrança recorrente não gravada')
  return id
}

export async function updateRecurringCharge(
  tx: Transaction,
  facilityId: string,
  recurringId: string,
  input: {
    catalogItemId: string | null
    description: string
    quantity: string
    unitCents: number
    taxRateBps: number
    exemptionReason: string | null
    startsOn: string
    endsOn: string | null
  },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_recurring_charges
     SET catalog_item_id = $3::uuid, description = $4, quantity = $5::numeric,
         unit_cents = $6, tax_rate_bps = $7, exemption_reason = $8,
         starts_on = $9::date, ends_on = $10::date
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [
      recurringId,
      input.catalogItemId,
      input.description,
      input.quantity,
      input.unitCents,
      input.taxRateBps,
      input.exemptionReason,
      input.startsOn,
      input.endsOn,
    ],
  )
  return rows.length === 1
}

export async function setRecurringChargeState(
  tx: Transaction,
  facilityId: string,
  recurringId: string,
  input: { active: boolean; endsOn: string | null },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_recurring_charges
     SET active = $3, ends_on = $4::date
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [recurringId, input.active, input.endsOn],
  )
  return rows.length === 1
}

export async function listInvoiceIdsWithBaseLine(facilityId: string): Promise<string[]> {
  const rows = await query<{ invoice_id: string }>(
    { facilityId },
    `SELECT DISTINCT invoice_id
     FROM invoice_lines
     WHERE facility_id = $1 AND line_kind = 'mensalidade'`,
  )
  return rows.map((row) => row.invoice_id)
}

export async function hasBaseInvoiceForPeriodTx(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  refYear: number,
  refMonth: number,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT i.id
     FROM invoices i
     JOIN invoice_lines l ON l.invoice_id = i.id AND l.facility_id = i.facility_id
     WHERE i.facility_id = $1
       AND i.resident_id = $2::uuid
       AND i.ref_year = $3
       AND i.ref_month = $4
       AND i.doc_type = 'fatura'
       AND i.status <> 'anulada'
       AND l.line_kind = 'mensalidade'
     LIMIT 1`,
    [residentId, refYear, refMonth],
  )
  return rows.length > 0
}

export async function markChargeInvoiced(
  tx: Transaction,
  facilityId: string,
  chargeId: string,
  invoiceLineId: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_charges
     SET status = 'faturado', invoice_line_id = $3::uuid
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'pendente'
     RETURNING id`,
    [chargeId, invoiceLineId],
  )
  return rows.length === 1
}

export async function listInvoiceRows(facilityId: string): Promise<InvoiceRow[]> {
  return query<InvoiceRow>(
    { facilityId },
    `SELECT id, contract_id, resident_id, financial_family_id, doc_type, original_invoice_id,
            series, seq_number, ref_year, ref_month,
            to_char(issued_on, 'YYYY-MM-DD') AS issued_on,
            to_char(due_on, 'YYYY-MM-DD') AS due_on,
            subtotal_cents::text AS subtotal_cents, tax_cents::text AS tax_cents,
            total_cents::text AS total_cents, paid_cents::text AS paid_cents, status
     FROM invoices
     WHERE facility_id = $1
     ORDER BY ref_year DESC, ref_month DESC, seq_number DESC`,
  )
}

export async function listInvoiceLineRowsTx(tx: Transaction, facilityId: string, invoiceId: string): Promise<InvoiceLineRow[]> {
  return queryInTransaction<InvoiceLineRow>(
    tx,
    { facilityId },
    `SELECT id, invoice_id, line_kind, description, quantity::text AS quantity,
            unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason, total_cents::text AS total_cents
     FROM invoice_lines
     WHERE facility_id = $1 AND invoice_id = $2::uuid
     ORDER BY id
     FOR UPDATE`,
    [invoiceId],
  )
}

export async function listInvoiceLineRows(facilityId: string, invoiceId: string): Promise<InvoiceLineRow[]> {
  return query<InvoiceLineRow>(
    { facilityId },
    `SELECT id, invoice_id, line_kind, description, quantity::text AS quantity,
            unit_cents::text AS unit_cents, tax_rate_bps, exemption_reason, total_cents::text AS total_cents
     FROM invoice_lines
     WHERE facility_id = $1 AND invoice_id = $2::uuid
     ORDER BY id`,
    [invoiceId],
  )
}

export async function lockInvoice(tx: Transaction, facilityId: string, invoiceId: string): Promise<InvoiceRow | null> {
  const rows = await queryInTransaction<InvoiceRow>(
    tx,
    { facilityId },
    `SELECT id, contract_id, resident_id, financial_family_id, doc_type, original_invoice_id,
            series, seq_number, ref_year, ref_month,
            to_char(issued_on, 'YYYY-MM-DD') AS issued_on,
            to_char(due_on, 'YYYY-MM-DD') AS due_on,
            subtotal_cents::text AS subtotal_cents, tax_cents::text AS tax_cents,
            total_cents::text AS total_cents, paid_cents::text AS paid_cents, status
     FROM invoices
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [invoiceId],
  )
  return rows[0] ?? null
}

export async function nextInvoiceSeq(tx: Transaction, facilityId: string, series: string, year: number): Promise<number> {
  const rows = await queryInTransaction<{ seq: number }>(
    tx,
    { facilityId },
    `SELECT COALESCE(MAX(seq_number), 0)::int AS seq
     FROM invoices
     WHERE facility_id = $1 AND series = $2 AND ref_year = $3`,
    [series, year],
  )
  return (rows[0]?.seq ?? 0) + 1
}

export async function insertInvoice(
  tx: Transaction,
  facilityId: string,
  input: {
    contractId: string | null
    residentId: string
    financialFamilyId: string
    docType: string
    originalInvoiceId: string | null
    series: string
    seqNumber: number
    refYear: number
    refMonth: number
    issuedOn: string | null
    dueOn: string
    subtotalCents: number
    taxCents: number
    totalCents: number
    status: string
    fiscalExternalId: string | null
    createdBy: string
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO invoices (
       facility_id, contract_id, resident_id, financial_family_id, doc_type, original_invoice_id,
       series, seq_number, ref_year, ref_month, issued_on, due_on,
       subtotal_cents, tax_cents, total_cents, paid_cents, status, fiscal_external_id, created_by
     ) VALUES (
       $1, $2::uuid, $3::uuid, $4::uuid, $5, $6::uuid,
       $7, $8, $9, $10, $11::date, $12::date,
       $13, $14, $15, 0, $16, $17, $18::uuid
     )
     RETURNING id`,
    [
      input.contractId,
      input.residentId,
      input.financialFamilyId,
      input.docType,
      input.originalInvoiceId,
      input.series,
      input.seqNumber,
      input.refYear,
      input.refMonth,
      input.issuedOn,
      input.dueOn,
      input.subtotalCents,
      input.taxCents,
      input.totalCents,
      input.status,
      input.fiscalExternalId,
      input.createdBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('fatura não gravada')
  return id
}

export async function insertInvoiceLine(
  tx: Transaction,
  facilityId: string,
  input: {
    invoiceId: string
    lineKind: string
    description: string
    quantity: string
    unitCents: number
    taxRateBps: number
    exemptionReason: string | null
    totalCents: number
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO invoice_lines (
       facility_id, invoice_id, line_kind, description, quantity, unit_cents, tax_rate_bps, exemption_reason, total_cents
     ) VALUES ($1, $2::uuid, $3, $4, $5::numeric, $6, $7, $8, $9)
     RETURNING id`,
    [
      input.invoiceId,
      input.lineKind,
      input.description,
      input.quantity,
      input.unitCents,
      input.taxRateBps,
      input.exemptionReason,
      input.totalCents,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('linha não gravada')
  return id
}

export async function markInvoiceIssued(
  tx: Transaction,
  facilityId: string,
  invoiceId: string,
  input: { series: string; seqNumber: number; issuedOn: string; fiscalExternalId: string | null },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE invoices
     SET series = $3, seq_number = $4, issued_on = $5::date, status = 'emitida', fiscal_external_id = $6
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'rascunho'
     RETURNING id`,
    [invoiceId, input.series, input.seqNumber, input.issuedOn, input.fiscalExternalId],
  )
  return rows.length === 1
}

export async function setInvoiceSettlement(
  tx: Transaction,
  facilityId: string,
  invoiceId: string,
  input: { paidCents: number; status: string },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE invoices
     SET paid_cents = $3, status = $4
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [invoiceId, input.paidCents, input.status],
  )
  return rows.length === 1
}

export async function touchInvoiceNotified(tx: Transaction, facilityId: string, invoiceId: string): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE invoices SET last_notified_at = now() WHERE facility_id = $1 AND id = $2::uuid`,
    [invoiceId],
  )
}

export async function markOverdueRows(tx: Transaction, facilityId: string, today: string): Promise<number> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE invoices
     SET status = 'em_atraso'
     WHERE facility_id = $1 AND status = 'emitida' AND due_on < $2::date
     RETURNING id`,
    [today],
  )
  return rows.length
}

export async function insertPayment(
  tx: Transaction,
  facilityId: string,
  input: { invoiceId: string; amountCents: number; method: string; notes: string | null; recordedBy: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO payments (facility_id, invoice_id, amount_cents, method, notes, recorded_by)
     VALUES ($1, $2::uuid, $3, $4, $5, $6::uuid)
     RETURNING id`,
    [input.invoiceId, input.amountCents, input.method, input.notes, input.recordedBy],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('pagamento não gravado')
  return id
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
