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
