import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { isTransaction, withTransaction, type Transaction } from '../../core/db/transaction.ts'
import { readResidentFileForTenant } from '../clinica/service.ts'
import { readFinanceReference } from '../gestao/service.ts'
import { enqueueInvoiceNotice } from '../rececao/service.ts'
import { internalFiscalAdapter } from './adapters/fiscal.ts'
import { manualPaymentAdapter } from './adapters/payment-gateway.ts'
import {
  cancelCharge,
  findActiveContractRowTx,
  hasBaseInvoiceForPeriodTx,
  insertCharge,
  insertInvoice,
  insertInvoiceLine,
  insertPayment,
  insertRecurringCharge,
  listChargeRows,
  listContractRows,
  listInvoiceIdsWithBaseLine,
  listInvoiceLineRowsTx,
  listInvoiceRows,
  listRecurringChargeRows,
  listRecurringChargeRowsByIdsTx,
  lockContract,
  lockInvoice,
  lockPendingCharges,
  lockPendingChargesByIds,
  lockRecurringCharge,
  markChargeInvoiced,
  markInvoiceIssued,
  markOverdueRows,
  nextInvoiceSeq,
  setInvoiceSettlement,
  setRecurringChargeState,
  touchInvoiceNotified,
  updateRecurringCharge,
  type ChargeRow,
  type ContractRow,
  type InvoiceRow,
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
  createResidentInvoiceSchema,
  creditNoteSchema,
  invoiceIdSchema,
  prepareDraftSchema,
  previewResidentInvoiceSchema,
  registerPaymentSchema,
  saveChargeSchema,
  saveRecurringChargeSchema,
  toggleRecurringChargeSchema,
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
