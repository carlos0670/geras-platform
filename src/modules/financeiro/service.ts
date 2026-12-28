import { stockValueCents } from './rules.ts'
import {
  type BillingBoard,
  type CashBoard,
  type ContractBoard,
  type PurchaseBoard,
  type StockBoard,
  type TenantPayableResult,
  type TenantStockResult,
} from './schemas.ts'
import {
  authorize,
  moneySum,
  invoiceNumber,
  loadBilling,
  loadStock,
  loadPurchases,
} from './service-comum.ts'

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

export async function readCashflow(token: string | null): Promise<CashBoard> {
  const principal = await authorize(token, 'financeiro.cashflow.view')
  return loadCash(principal.facilityId)
}

export type { BillingBoard, CashBoard, ContractBoard, PurchaseBoard, StockBoard, TenantPayableResult, TenantStockResult }
export { cancelOpenCharge, createResidentInvoice, issueCreditNote, issueFromContract, issueInvoice, notifyInvoice, prepareDraft, previewResidentInvoice, readBilling, registerPayment, saveCharge, saveRecurringCharge, syncOverdue, toggleRecurringCharge } from './service-faturacao.ts'
export { readContracts, readTemplates, saveContract, saveTemplate } from './service-contratos.ts'
export { adjustStock, approvePurchase, cancelPurchase, changeResidentStock, consumeStock, createPurchase, issueResidentStock, openPayableForTenant, paySupplierBill, readMaintenanceCatalog, readPurchases, readResidentPharmacyForTenant, readStock, receiveResidentGoods, recordStockIssueForTenant, registerDirectBill, registerSupplierBill, rejectPurchase, saveItem, saveSupplier, submitPurchase } from './service-stock-compras.ts'
