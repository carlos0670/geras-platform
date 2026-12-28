import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import type { ContractRow } from './repo-contratos.ts'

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

export type AccountingClosingRow = {
  id: string
  resident_id: string
  financial_family_id: string
  contract_id: string | null
  ref_year: number
  ref_month: number
  status: string
  due_on: string
  subtotal_cents: string
  tax_cents: string
  total_cents: string
  paid_cents: string
  closed_by: string | null
  closed_at: Date | null
  exported_by: string | null
  exported_at: Date | null
  export_batch_id: string | null
  reopened_count: number
  last_reopened_by: string | null
  last_reopened_at: Date | null
  last_reopen_reason: string | null
}

export type AccountingClosingLineRow = {
  id: string
  closing_id: string
  line_kind: string
  source_type: string
  source_id: string | null
  description: string
  quantity: string
  unit_cents: string
  tax_rate_bps: number
  exemption_reason: string | null
  net_cents: string
  tax_cents: string
  total_cents: string
  charge_date: string | null
  status: string
}

const closingColumns = `id, resident_id, financial_family_id, contract_id, ref_year, ref_month, status,
  to_char(due_on, 'YYYY-MM-DD') AS due_on,
  subtotal_cents::text AS subtotal_cents, tax_cents::text AS tax_cents,
  total_cents::text AS total_cents, paid_cents::text AS paid_cents,
  closed_by, closed_at, exported_by, exported_at, export_batch_id,
  reopened_count, last_reopened_by, last_reopened_at, last_reopen_reason`

export async function listAccountingClosingRows(facilityId: string): Promise<AccountingClosingRow[]> {
  return query<AccountingClosingRow>(
    { facilityId },
    `SELECT ${closingColumns}
     FROM accounting_closings
     WHERE facility_id = $1
     ORDER BY ref_year DESC, ref_month DESC, status, id`,
  )
}

export async function listAccountingClosingLineRows(facilityId: string): Promise<AccountingClosingLineRow[]> {
  return query<AccountingClosingLineRow>(
    { facilityId },
    `SELECT id, closing_id, line_kind, source_type, source_id, description,
            quantity::text AS quantity, unit_cents::text AS unit_cents, tax_rate_bps,
            exemption_reason, net_cents::text AS net_cents, tax_cents::text AS tax_cents,
            total_cents::text AS total_cents, to_char(charge_date, 'YYYY-MM-DD') AS charge_date, status
     FROM accounting_closing_lines
     WHERE facility_id = $1 AND status = 'ativa'
     ORDER BY created_at, id`,
  )
}

export async function lockAccountingClosingForPeriod(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  refYear: number,
  refMonth: number,
): Promise<AccountingClosingRow | null> {
  const rows = await queryInTransaction<AccountingClosingRow>(
    tx,
    { facilityId },
    `SELECT ${closingColumns}
     FROM accounting_closings
     WHERE facility_id = $1 AND resident_id = $2::uuid AND ref_year = $3 AND ref_month = $4
     FOR UPDATE`,
    [residentId, refYear, refMonth],
  )
  return rows[0] ?? null
}

export async function lockAccountingClosing(
  tx: Transaction,
  facilityId: string,
  closingId: string,
): Promise<AccountingClosingRow | null> {
  const rows = await queryInTransaction<AccountingClosingRow>(
    tx,
    { facilityId },
    `SELECT ${closingColumns}
     FROM accounting_closings
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [closingId],
  )
  return rows[0] ?? null
}

export async function lockAccountingClosingsByIds(
  tx: Transaction,
  facilityId: string,
  closingIds: readonly string[],
): Promise<AccountingClosingRow[]> {
  if (closingIds.length === 0) return []
  return queryInTransaction<AccountingClosingRow>(
    tx,
    { facilityId },
    `SELECT ${closingColumns}
     FROM accounting_closings
     WHERE facility_id = $1 AND id = ANY($2::uuid[])
     ORDER BY ref_year, ref_month, id
     FOR UPDATE`,
    [closingIds],
  )
}

export async function insertAccountingClosing(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    financialFamilyId: string
    contractId: string | null
    refYear: number
    refMonth: number
    dueOn: string
    subtotalCents: number
    taxCents: number
    totalCents: number
    actorId: string
  },
): Promise<AccountingClosingRow> {
  const rows = await queryInTransaction<AccountingClosingRow>(
    tx,
    { facilityId },
    `INSERT INTO accounting_closings (
       facility_id, resident_id, financial_family_id, contract_id, ref_year, ref_month,
       status, due_on, subtotal_cents, tax_cents, total_cents, paid_cents,
       closed_by, closed_at, created_by
     ) VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5, $6, 'fechado', $7::date, $8, $9, $10, 0, $11::uuid, now(), $11::uuid)
     RETURNING ${closingColumns}`,
    [
      input.residentId,
      input.financialFamilyId,
      input.contractId,
      input.refYear,
      input.refMonth,
      input.dueOn,
      input.subtotalCents,
      input.taxCents,
      input.totalCents,
      input.actorId,
    ],
  )
  const row = rows[0]
  if (!row) throw new Error('fecho não gravado')
  return row
}

export async function updateAccountingClosingClosed(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  input: {
    financialFamilyId: string
    contractId: string | null
    dueOn: string
    subtotalCents: number
    taxCents: number
    totalCents: number
    actorId: string
  },
): Promise<AccountingClosingRow | null> {
  const rows = await queryInTransaction<AccountingClosingRow>(
    tx,
    { facilityId },
    `UPDATE accounting_closings
     SET financial_family_id = $3::uuid, contract_id = $4::uuid, status = 'fechado',
         due_on = $5::date, subtotal_cents = $6, tax_cents = $7, total_cents = $8,
         closed_by = $9::uuid, closed_at = now(), exported_by = NULL, exported_at = NULL,
         export_batch_id = NULL, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'em_revisao'
     RETURNING ${closingColumns}`,
    [
      closingId,
      input.financialFamilyId,
      input.contractId,
      input.dueOn,
      input.subtotalCents,
      input.taxCents,
      input.totalCents,
      input.actorId,
    ],
  )
  return rows[0] ?? null
}

export async function insertAccountingClosingLine(
  tx: Transaction,
  facilityId: string,
  input: {
    closingId: string
    lineKind: string
    sourceType: string
    sourceId: string | null
    description: string
    quantity: string
    unitCents: number
    taxRateBps: number
    exemptionReason: string | null
    netCents: number
    taxCents: number
    totalCents: number
    chargeDate: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO accounting_closing_lines (
       facility_id, closing_id, line_kind, source_type, source_id, description, quantity,
       unit_cents, tax_rate_bps, exemption_reason, net_cents, tax_cents, total_cents, charge_date, status
     ) VALUES ($1, $2::uuid, $3, $4, $5::uuid, $6, $7::numeric, $8, $9, $10, $11, $12, $13, $14::date, 'ativa')
     RETURNING id`,
    [
      input.closingId,
      input.lineKind,
      input.sourceType,
      input.sourceId,
      input.description,
      input.quantity,
      input.unitCents,
      input.taxRateBps,
      input.exemptionReason,
      input.netCents,
      input.taxCents,
      input.totalCents,
      input.chargeDate,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('linha do fecho não gravada')
  return id
}

export async function markChargeClosed(
  tx: Transaction,
  facilityId: string,
  chargeId: string,
  closingLineId: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE resident_charges
     SET status = 'fechado', accounting_closing_line_id = $3::uuid
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'pendente'
     RETURNING id`,
    [chargeId, closingLineId],
  )
  return rows.length === 1
}

export async function reopenAccountingClosingRow(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  actorId: string,
  reason: string,
): Promise<AccountingClosingRow | null> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE resident_charges c
     SET status = 'pendente', accounting_closing_line_id = NULL
     FROM accounting_closing_lines l
     WHERE c.facility_id = $1 AND l.facility_id = $1
       AND l.closing_id = $2::uuid AND l.status = 'ativa'
       AND c.accounting_closing_line_id = l.id AND c.status = 'fechado'`,
    [closingId],
  )
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE accounting_closing_lines
     SET status = 'substituida'
     WHERE facility_id = $1 AND closing_id = $2::uuid AND status = 'ativa'`,
    [closingId],
  )
  const rows = await queryInTransaction<AccountingClosingRow>(
    tx,
    { facilityId },
    `UPDATE accounting_closings
     SET status = 'em_revisao', reopened_count = reopened_count + 1,
         last_reopened_by = $3::uuid, last_reopened_at = now(), last_reopen_reason = $4,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid AND status IN ('fechado', 'exportado')
     RETURNING ${closingColumns}`,
    [closingId, actorId, reason],
  )
  return rows[0] ?? null
}

export async function markAccountingClosingExported(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  actorId: string,
  batchId: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE accounting_closings
     SET status = 'exportado', exported_by = $3::uuid, exported_at = now(),
         export_batch_id = $4::uuid, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'fechado'
     RETURNING id`,
    [closingId, actorId, batchId],
  )
  return rows.length === 1
}

export async function setAccountingClosingPaid(
  tx: Transaction,
  facilityId: string,
  closingId: string,
  paidCents: number,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE accounting_closings
     SET paid_cents = $3, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid AND status IN ('fechado', 'exportado')
     RETURNING id`,
    [closingId, paidCents],
  )
  return rows.length === 1
}

export async function insertClosingPayment(
  tx: Transaction,
  facilityId: string,
  input: { closingId: string; amountCents: number; method: string; notes: string | null; recordedBy: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO payments (facility_id, invoice_id, accounting_closing_id, amount_cents, method, notes, recorded_by)
     VALUES ($1, NULL, $2::uuid, $3, $4, $5, $6::uuid)
     RETURNING id`,
    [input.closingId, input.amountCents, input.method, input.notes, input.recordedBy],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('pagamento não gravado')
  return id
}
