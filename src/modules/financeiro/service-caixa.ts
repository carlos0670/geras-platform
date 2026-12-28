import { stockValueCents } from './rules.ts'
import type { CashBoard } from './schemas.ts'
import { authorize, loadBilling, loadPurchases, loadStock, moneySum } from './service-comum.ts'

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
  const openClosings = billing.closings.filter(
    (closing) => (closing.status === 'fechado' || closing.status === 'exportado') && closing.openCents > 0,
  )
  const closingReceivableCents = moneySum(openClosings.map((closing) => closing.openCents))
  const legacyReceivableCents = moneySum(openInvoices.map((invoice) => invoice.totalCents - invoice.paidCents))
  const payableCents = moneySum(openBills.map((bill) => bill.totalCents - bill.paidCents))
  return {
    receivableCents: moneySum([closingReceivableCents, legacyReceivableCents]),
    closingReceivableCents,
    legacyReceivableCents,
    payableCents,
    stockCents: moneySum(stock.items.map((item) => stockValueCents(item.quantityMilli, item.avgUnitCents))),
    netOpenCents: closingReceivableCents + legacyReceivableCents - payableCents,
    closings: openClosings.map((closing) => ({
      id: closing.id,
      residentName: closing.residentName,
      responsibleName: closing.responsibleName,
      period: `${String(closing.refMonth).padStart(2, '0')}/${closing.refYear}`,
      dueOn: closing.dueOn,
      openCents: closing.openCents,
      status: closing.status,
    })),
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

export async function readCashflow(token: string | null): Promise<CashBoard> {
  const principal = await authorize(token, 'financeiro.cashflow.view')
  return loadCash(principal.facilityId)
}
