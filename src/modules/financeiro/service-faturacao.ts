import { randomUUID } from 'node:crypto'
import { writeAudit } from '../../core/audit/write-audit.ts'
import { verifySecondAuthorizer } from '../../core/auth/dual-authorization.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { isTransaction, withTransaction, type Transaction } from '../../core/db/transaction.ts'
import { readResidentFileForTenant } from '../clinica/service.ts'
import { readFinanceReference } from '../gestao/service.ts'
import { manualPaymentAdapter } from './adapters/payment-gateway.ts'
import {
  cancelCharge,
  findActiveContractRowTx,
  hasBaseInvoiceForPeriodTx,
  insertAccountingClosing,
  insertAccountingClosingLine,
  insertCharge,
  insertClosingPayment,
  insertPayment,
  insertRecurringCharge,
  listAccountingClosingLineRows,
  listAccountingClosingRows,
  listChargeRows,
  listContractRows,
  listInvoiceIdsWithBaseLine,
  listInvoiceRows,
  listRecurringChargeRows,
  listRecurringChargeRowsByIdsTx,
  lockAccountingClosing,
  lockAccountingClosingForPeriod,
  lockAccountingClosingsByIds,
  lockInvoice,
  lockPendingChargesByIds,
  lockRecurringCharge,
  markAccountingClosingExported,
  markChargeClosed,
  markOverdueRows,
  reopenAccountingClosingRow,
  setAccountingClosingPaid,
  setInvoiceSettlement,
  setRecurringChargeState,
  updateAccountingClosingClosed,
  updateRecurringCharge,
  type ChargeRow,
  type ContractRow,
} from './repo.ts'
import {
  assertCents,
  assertInvoiceTransition,
  assertIsoDate,
  assertTaxRateBps,
  blankToNull,
  centsFromDb,
  dueOnFor,
  lineNetCents,
  milliToQty,
  monthChargeCents,
  qtyFromDb,
  statusAfterPayment,
  taxCents,
  todayLisbon,
} from './rules.ts'
import {
  chargeIdSchema,
  closeAccountingSchema,
  createResidentInvoiceSchema,
  exportAccountingSchema,
  creditNoteSchema,
  invoiceIdSchema,
  prepareDraftSchema,
  previewResidentInvoiceSchema,
  registerPaymentSchema,
  reopenAccountingSchema,
  saveChargeSchema,
  saveRecurringChargeSchema,
  toggleRecurringChargeSchema,
  type AccountingExport,
  type BillingBoard,
  type InvoicePreview,
  type InvoicePreviewLine,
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
  asInvoiceStatus,
  presentResident,
  moneySum,
  loadBilling,
} from './service-comum.ts'

type ClosingLineDraft = {
  kind: 'mensalidade' | 'recorrente' | 'extra'
  sourceType: 'contrato' | 'recorrente' | 'extra'
  sourceId: string | null
  description: string
  quantity: string
  unitCents: number
  taxRateBps: number
  exemption: string | null
  netCents: number
  chargeId: string | null
  chargeDate: string | null
}

function monthStart(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
}

function monthEnd(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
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

function linesFromCharges(charges: ChargeRow[]): ClosingLineDraft[] {
  return charges.map((charge) => ({
    kind: 'extra' as const,
    sourceType: 'extra' as const,
    sourceId: charge.id,
    description: charge.description,
    quantity: charge.quantity,
    unitCents: centsFromDb(charge.unit_cents),
    taxRateBps: assertTaxRateBps(charge.tax_rate_bps),
    exemption: charge.exemption_reason,
    netCents: centsFromDb(charge.total_cents),
    chargeId: charge.id,
    chargeDate: charge.charge_date,
  }))
}

function closingTotals(lines: ClosingLineDraft[]): { subtotalCents: number; taxCents: number; totalCents: number } {
  const subtotalCents = moneySum(lines.map((line) => line.netCents))
  const taxCentsSum = moneySum(lines.map((line) => (line.exemption ? 0 : taxCents(line.netCents, line.taxRateBps))))
  return { subtotalCents, taxCents: taxCentsSum, totalCents: assertCents(subtotalCents + taxCentsSum) }
}

function fiscalDisabled(): never {
  throw new HttpError(
    400,
    'emissão fiscal desativada no G.E.R.A.S.: feche a contabilidade do cliente e exporte para o sistema de faturação externo',
  )
}

function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

function eurosCsv(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const absolute = Math.abs(cents)
  return `${sign}${Math.trunc(absolute / 100)},${String(absolute % 100).padStart(2, '0')}`
}

function quantityCsv(milli: number): string {
  const whole = Math.trunc(milli / 1000)
  const fraction = String(Math.abs(milli % 1000)).padStart(3, '0').replace(/0+$/, '')
  return fraction ? `${whole},${fraction}` : String(whole)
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
  const [resident, contracts, recurringRows, chargeRows, invoices, baseInvoiceIds, closingRows, closingLineRows] = await Promise.all([
    readResidentFileForTenant({ facilityId }, data.residentId),
    listContractRows(facilityId),
    listRecurringChargeRows(facilityId),
    listChargeRows(facilityId),
    listInvoiceRows(facilityId),
    listInvoiceIdsWithBaseLine(facilityId),
    listAccountingClosingRows(facilityId),
    listAccountingClosingLineRows(facilityId),
  ])
  if (!resident) throw new HttpError(400, 'utente não encontrado')
  const responsible = resident.families.find((item) => item.financialResponsible) ?? null
  const activeContract = contracts.find((row) => row.resident_id === resident.id && row.status === 'ativo') ?? null
  const baseSet = new Set(baseInvoiceIds)
  const closing = closingRows.find(
    (row) => row.resident_id === resident.id && row.ref_year === data.refYear && row.ref_month === data.refMonth,
  ) ?? null
  const closingHasBase = closing
    ? closingLineRows.some((line) => line.closing_id === closing.id && line.line_kind === 'mensalidade')
    : false
  const alreadyInvoicedBase = Boolean(closing && closing.status !== 'em_revisao' && closingHasBase) || invoices.some(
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
    closingId: closing?.id ?? null,
    closingStatus: closing && (closing.status === 'em_revisao' || closing.status === 'fechado' || closing.status === 'exportado') ? closing.status : null,
    baseItem,
    recurringItems,
    extraItems,
  }
}

export async function closeAccounting(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(closeAccountingSchema, input)
  const facilityId = principal.facilityId
  const resident = await readResidentFileForTenant({ facilityId }, data.residentId)
  if (!resident) throw new HttpError(400, 'utente não encontrado')
  const responsible = resident.families.find((item) => item.financialResponsible)
  if (!responsible) throw new HttpError(400, 'falta o responsável financeiro')
  const periodStart = monthStart(data.refYear, data.refMonth)
  const periodEnd = monthEnd(data.refYear, data.refMonth)
  const uniqueRecurringIds = [...new Set(data.recurringChargeIds)]
  const uniqueChargeIds = [...new Set(data.chargeIds)]
  try {
    await withTransaction(async (tx) => {
      const existing = await lockAccountingClosingForPeriod(tx, facilityId, resident.id, data.refYear, data.refMonth)
      if (existing && existing.status !== 'em_revisao') {
        throw new HttpError(400, 'o fecho deste cliente neste mês já está fechado; reabrir exige duas autorizações')
      }
      const contract = await findActiveContractRowTx(tx, facilityId, resident.id)
      const lines: ClosingLineDraft[] = []
      let dueOn = dueOnFor(data.refYear, data.refMonth, 8, 'antecipada')
      if (contract) {
        const terms = contractTerms(contract)
        dueOn = dueOnFor(data.refYear, data.refMonth, terms.dueDay, terms.timing)
      }
      if (data.includeBase) {
        if (!contract) throw new HttpError(400, 'o utente não tem contrato ativo')
        if (await hasBaseInvoiceForPeriodTx(tx, facilityId, resident.id, data.refYear, data.refMonth)) {
          throw new HttpError(400, 'a mensalidade deste mês já existe numa fatura antiga')
        }
        const terms = contractTerms(contract)
        const net = monthChargeCents(terms.monthlyCents, data.refYear, data.refMonth, terms.startsOn, terms.endsOn, terms.rule)
        if (net > 0) {
          lines.push({
            kind: 'mensalidade',
            sourceType: 'contrato',
            sourceId: contract.id,
            description: `Mensalidade ${String(data.refMonth).padStart(2, '0')}/${data.refYear}`,
            quantity: milliToQty(1000),
            unitCents: net,
            taxRateBps: terms.taxRateBps,
            exemption: terms.exemption,
            netCents: net,
            chargeId: null,
            chargeDate: null,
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
            kind: 'recorrente',
            sourceType: 'recorrente',
            sourceId: row.id,
            description: row.description,
            quantity: row.quantity,
            unitCents: centsFromDb(row.unit_cents),
            taxRateBps: assertTaxRateBps(row.tax_rate_bps),
            exemption: row.exemption_reason,
            netCents: lineNetCents(qtyFromDb(row.quantity), centsFromDb(row.unit_cents)),
            chargeId: null,
            chargeDate: null,
          })
        }
      }
      if (uniqueChargeIds.length > 0) {
        const pendingCharges = await lockPendingChargesByIds(tx, facilityId, resident.id, uniqueChargeIds)
        if (pendingCharges.length !== uniqueChargeIds.length) {
          throw new HttpError(400, 'extra já fechado, cancelado ou inválido')
        }
        lines.push(...linesFromCharges(pendingCharges))
      }
      if (lines.length === 0) throw new HttpError(400, 'sem valor para fechar')
      const totals = closingTotals(lines)
      const alreadyPaid = existing ? centsFromDb(existing.paid_cents) : 0
      if (totals.totalCents < alreadyPaid) {
        throw new HttpError(400, 'o novo total é inferior ao já recebido; registe o acerto antes de fechar')
      }
      const closing = existing
        ? await updateAccountingClosingClosed(tx, facilityId, existing.id, {
            financialFamilyId: responsible.id,
            contractId: contract?.id ?? null,
            dueOn,
            subtotalCents: totals.subtotalCents,
            taxCents: totals.taxCents,
            totalCents: totals.totalCents,
            actorId: principal.staffId,
          })
        : await insertAccountingClosing(tx, facilityId, {
            residentId: resident.id,
            financialFamilyId: responsible.id,
            contractId: contract?.id ?? null,
            refYear: data.refYear,
            refMonth: data.refMonth,
            dueOn,
            subtotalCents: totals.subtotalCents,
            taxCents: totals.taxCents,
            totalCents: totals.totalCents,
            actorId: principal.staffId,
          })
      if (!closing) throw new HttpError(400, 'o fecho já não está em revisão')
      for (const line of lines) {
        const lineTax = line.exemption ? 0 : taxCents(line.netCents, line.taxRateBps)
        const lineId = await insertAccountingClosingLine(tx, facilityId, {
          closingId: closing.id,
          lineKind: line.kind,
          sourceType: line.sourceType,
          sourceId: line.sourceId,
          description: line.description,
          quantity: line.quantity,
          unitCents: line.unitCents,
          taxRateBps: line.exemption ? 0 : line.taxRateBps,
          exemptionReason: line.exemption,
          netCents: line.netCents,
          taxCents: lineTax,
          totalCents: assertCents(line.netCents + lineTax),
          chargeDate: line.chargeDate,
        })
        if (line.chargeId) {
          const marked = await markChargeClosed(tx, facilityId, line.chargeId, lineId)
          if (!marked) throw new HttpError(400, 'o extra já foi fechado')
        }
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'accounting_close.close',
        entityType: 'accounting_closing',
        entityId: closing.id,
        before: existing ? { status: existing.status, totalCents: centsFromDb(existing.total_cents), paidCents: alreadyPaid } : null,
        after: {
          residentId: resident.id,
          refYear: data.refYear,
          refMonth: data.refMonth,
          status: 'fechado',
          subtotalCents: totals.subtotalCents,
          taxCents: totals.taxCents,
          totalCents: totals.totalCents,
          selectedCharges: uniqueChargeIds.length,
          selectedRecurring: uniqueRecurringIds.length,
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(facilityId)
}

export async function reopenAccounting(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(reopenAccountingSchema, input)
  const authorizer = await verifySecondAuthorizer({
    facilityId: principal.facilityId,
    actorStaffId: principal.staffId,
    authorizerStaffId: data.authorizerStaffId,
    password: data.authorizerPassword,
    permission: 'financeiro.invoice.issue',
  })
  try {
    await withTransaction(async (tx) => {
      const closing = await lockAccountingClosing(tx, principal.facilityId, data.closingId)
      if (!closing || (closing.status !== 'fechado' && closing.status !== 'exportado')) {
        throw new HttpError(400, 'o fecho não está fechado')
      }
      const reopened = await reopenAccountingClosingRow(tx, principal.facilityId, closing.id, principal.staffId, data.reason)
      if (!reopened) throw new HttpError(400, 'o fecho não está fechado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'accounting_close.reopen',
        entityType: 'accounting_closing',
        entityId: closing.id,
        reason: data.reason,
        before: {
          status: closing.status,
          totalCents: centsFromDb(closing.total_cents),
          paidCents: centsFromDb(closing.paid_cents),
          closedBy: closing.closed_by,
          exportBatchId: closing.export_batch_id,
        },
        after: {
          status: 'em_revisao',
          requestedByStaffId: principal.staffId,
          authorizedByStaffId: authorizer.staffId,
          authorizedByName: authorizer.fullName,
          reopenedCount: Number(closing.reopened_count ?? 0) + 1,
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(principal.facilityId)
}

export async function exportAccountingClosings(token: string | null, input: unknown): Promise<AccountingExport> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(exportAccountingSchema, input)
  const closingIds = [...new Set(data.closingIds)]
  const batchId = randomUUID()
  try {
    await withTransaction(async (tx) => {
      const closings = await lockAccountingClosingsByIds(tx, principal.facilityId, closingIds)
      if (closings.length !== closingIds.length) throw new HttpError(400, 'fecho não encontrado')
      const notClosed = closings.filter((closing) => closing.status !== 'fechado')
      if (notClosed.length > 0) {
        throw new HttpError(400, 'só fechos fechados e ainda não exportados podem ser exportados')
      }
      for (const closing of closings) {
        const marked = await markAccountingClosingExported(tx, principal.facilityId, closing.id, principal.staffId, batchId)
        if (!marked) throw new HttpError(400, 'o fecho já não está fechado')
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'accounting_close.export',
          entityType: 'accounting_closing',
          entityId: closing.id,
          after: { status: 'exportado', batchId, totalCents: centsFromDb(closing.total_cents) },
        })
      }
    })
  } catch (error) {
    rethrow(error)
  }
  const board = await loadBilling(principal.facilityId)
  const selected = board.closings.filter((closing) => closingIds.includes(closing.id))
  const header = [
    'lote_exportacao', 'fecho_id', 'periodo', 'vencimento', 'utente', 'responsavel_financeiro',
    'nif_responsavel', 'morada_faturacao', 'tipo_linha', 'descricao', 'data_extra', 'quantidade',
    'preco_unitario_eur', 'iva_percentagem', 'isencao', 'valor_sem_iva_eur', 'iva_eur', 'total_linha_eur',
    'total_fecho_eur', 'recebido_eur', 'em_aberto_eur',
  ]
  const rows = selected.flatMap((closing) =>
    closing.lines.map((line) =>
      [
        batchId,
        closing.id,
        `${String(closing.refMonth).padStart(2, '0')}/${closing.refYear}`,
        closing.dueOn,
        closing.residentName,
        closing.responsibleName,
        closing.responsibleTaxId,
        closing.responsibleAddress,
        line.kind,
        line.description,
        line.chargeDate,
        quantityCsv(line.quantityMilli),
        eurosCsv(line.unitCents),
        quantityCsv(line.taxRateBps * 10),
        line.exemptionReason,
        eurosCsv(line.netCents),
        eurosCsv(line.taxCents),
        eurosCsv(line.totalCents),
        eurosCsv(closing.totalCents),
        eurosCsv(closing.paidCents),
        eurosCsv(closing.openCents),
      ].map(csvCell).join(';'),
    ),
  )
  const periods = [...new Set(selected.map((closing) => `${closing.refYear}-${String(closing.refMonth).padStart(2, '0')}`))]
  return {
    board,
    batchId,
    filename: `fechos-contabilidade-${periods.join('_') || 'exportacao'}.csv`,
    csv: `\uFEFF${header.map(csvCell).join(';')}\r\n${rows.join('\r\n')}\r\n`,
    closingIds,
    totalCents: moneySum(selected.map((closing) => closing.totalCents)),
  }
}

export async function createResidentInvoice(token: string | null, input: unknown): Promise<BillingBoard> {
  await authorize(token, 'financeiro.invoice.issue')
  parseInput(createResidentInvoiceSchema, input)
  return fiscalDisabled()
}

export async function prepareDraft(token: string | null, input: unknown): Promise<BillingBoard> {
  await authorize(token, 'financeiro.invoice.issue')
  parseInput(prepareDraftSchema, input)
  return fiscalDisabled()
}

export async function issueInvoice(token: string | null, input: unknown): Promise<BillingBoard> {
  await authorize(token, 'financeiro.invoice.issue')
  parseInput(invoiceIdSchema, input)
  return fiscalDisabled()
}

export async function issueFromContract(token: string | null, input: unknown): Promise<BillingBoard> {
  await authorize(token, 'financeiro.invoice.issue')
  parseInput(prepareDraftSchema, input)
  return fiscalDisabled()
}

export async function registerPayment(token: string | null, input: unknown): Promise<BillingBoard> {
  const principal = await authorize(token, 'financeiro.invoice.issue')
  const data = parseInput(registerPaymentSchema, input)
  const facilityId = principal.facilityId
  try {
    await withTransaction(async (tx) => {
      if (data.closingId) {
        const closing = await lockAccountingClosing(tx, facilityId, data.closingId)
        if (!closing || (closing.status !== 'fechado' && closing.status !== 'exportado')) {
          throw new HttpError(400, 'o fecho não está fechado para receber')
        }
        const total = centsFromDb(closing.total_cents)
        const paid = centsFromDb(closing.paid_cents)
        const nextPaid = assertCents(paid + data.amountCents)
        if (nextPaid > total) throw new HttpError(400, 'o valor excede o em aberto')
        const reference = await manualPaymentAdapter.reference({ totalCents: data.amountCents, dueOn: closing.due_on })
        const paymentId = await insertClosingPayment(tx, facilityId, {
          closingId: closing.id,
          amountCents: data.amountCents,
          method: data.method,
          notes: blankToNull(data.notes),
          recordedBy: principal.staffId,
        })
        const saved = await setAccountingClosingPaid(tx, facilityId, closing.id, nextPaid)
        if (!saved) throw new HttpError(400, 'o fecho não está fechado para receber')
        await writeAudit(tx, {
          facilityId,
          actorStaffId: principal.staffId,
          action: 'accounting_close.pay',
          entityType: 'payment',
          entityId: paymentId,
          after: { closingId: closing.id, amountCents: data.amountCents, paidCents: nextPaid, openCents: total - nextPaid, reference },
        })
        return
      }
      const invoice = await lockInvoice(tx, facilityId, data.invoiceId!)
      if (!invoice || invoice.doc_type !== 'fatura') throw new HttpError(400, 'fatura antiga não encontrada')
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
      if (!saved) throw new HttpError(400, 'fatura antiga não encontrada')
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
  await authorize(token, 'financeiro.invoice.issue')
  parseInput(creditNoteSchema, input)
  return fiscalDisabled()
}

export async function notifyInvoice(token: string | null, input: unknown): Promise<BillingBoard> {
  await authorize(token, 'financeiro.whatsapp.notify')
  parseInput(invoiceIdSchema, input)
  throw new HttpError(400, 'avisos de fatura desativados: a faturação é externa; exporte o fecho fechado')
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
        after: { count, today, legacyOnly: true },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBilling(principal.facilityId)
}
