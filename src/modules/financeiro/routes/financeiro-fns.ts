import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import { saveExtraSchema } from '../../gestao/schemas.ts'
import { saveExtra } from '../../gestao/service.ts'
import {
  adjustStockSchema,
  consumeStockSchema,
  createResidentInvoiceSchema,
  issueResidentStockSchema,
  receiveResidentGoodsSchema,
  residentStockChangeSchema,
  createPurchaseSchema,
  creditNoteSchema,
  invoiceIdSchema,
  payBillSchema,
  prepareDraftSchema,
  previewResidentInvoiceSchema,
  registerBillSchema,
  registerDirectBillSchema,
  registerPaymentSchema,
  requestIdSchema,
  saveChargeSchema,
  saveContractSchema,
  saveItemSchema,
  saveRecurringChargeSchema,
  saveSupplierSchema,
  saveTemplateSchema,
  toggleRecurringChargeSchema,
  chargeIdSchema,
  closeAccountingSchema,
  exportAccountingSchema,
  reopenAccountingSchema,
} from '../schemas.ts'
import {
  adjustStock,
  approvePurchase,
  changeResidentStock,
  issueResidentStock,
  receiveResidentGoods,
  cancelOpenCharge,
  cancelPurchase,
  closeAccounting,
  consumeStock,
  createPurchase,
  createResidentInvoice,
  exportAccountingClosings,
  issueCreditNote,
  issueFromContract,
  issueInvoice,
  notifyInvoice,
  paySupplierBill,
  prepareDraft,
  previewResidentInvoice,
  readBilling,
  readCashflow,
  readContracts,
  readPurchases,
  readStock,
  readTemplates,
  registerDirectBill,
  registerPayment,
  reopenAccounting,
  registerSupplierBill,
  rejectPurchase,
  saveCharge,
  saveContract,
  saveItem,
  saveRecurringCharge,
  saveSupplier,
  saveTemplate,
  submitPurchase,
  syncOverdue,
  toggleRecurringCharge,
} from '../service.ts'

type Failure = { ok: false; status: 400 | 401 | 403; message: string }

function failure(error: unknown): Failure {
  if (error instanceof HttpError) {
    setResponseStatus(error.status)
    return { ok: false, status: error.status, message: error.message }
  }
  throw error
}

function token(): string | null {
  return getCookie(SESSION_COOKIE) ?? null
}

async function run<T>(work: () => Promise<T>) {
  try {
    return { ok: true as const, board: await work() }
  } catch (error) {
    return failure(error)
  }
}

export const loadFinanceiroRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(token())
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!context.permissions.some((permission) => permission.startsWith('financeiro.'))) {
    // ADR-0003: sem permissão financeira a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

export const loadTemplatesFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readTemplates(token())))
export const saveTemplateFn = createServerFn({ method: 'POST' })
  .validator(saveTemplateSchema)
  .handler(async ({ data }) => run(() => saveTemplate(token(), data)))

export const loadContractsFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readContracts(token())))
export const saveContractFn = createServerFn({ method: 'POST' })
  .validator(saveContractSchema)
  .handler(async ({ data }) => run(() => saveContract(token(), data)))

export const loadBillingFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readBilling(token())))
export const saveChargeFn = createServerFn({ method: 'POST' })
  .validator(saveChargeSchema)
  .handler(async ({ data }) => run(() => saveCharge(token(), data)))
export const cancelChargeFn = createServerFn({ method: 'POST' })
  .validator(chargeIdSchema)
  .handler(async ({ data }) => run(() => cancelOpenCharge(token(), data)))
export const prepareDraftFn = createServerFn({ method: 'POST' })
  .validator(prepareDraftSchema)
  .handler(async ({ data }) => run(() => prepareDraft(token(), data)))
export const issueInvoiceFn = createServerFn({ method: 'POST' })
  .validator(invoiceIdSchema)
  .handler(async ({ data }) => run(() => issueInvoice(token(), data)))
export const issueFromContractFn = createServerFn({ method: 'POST' })
  .validator(prepareDraftSchema)
  .handler(async ({ data }) => run(() => issueFromContract(token(), data)))
export const registerPaymentFn = createServerFn({ method: 'POST' })
  .validator(registerPaymentSchema)
  .handler(async ({ data }) => run(() => registerPayment(token(), data)))
export const creditNoteFn = createServerFn({ method: 'POST' })
  .validator(creditNoteSchema)
  .handler(async ({ data }) => run(() => issueCreditNote(token(), data)))
export const notifyInvoiceFn = createServerFn({ method: 'POST' })
  .validator(invoiceIdSchema)
  .handler(async ({ data }) => run(() => notifyInvoice(token(), data)))
export const syncOverdueFn = createServerFn({ method: 'POST' }).handler(async () => run(() => syncOverdue(token())))

export const loadStockFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readStock(token())))
export const saveItemFn = createServerFn({ method: 'POST' })
  .validator(saveItemSchema)
  .handler(async ({ data }) => run(() => saveItem(token(), data)))
export const consumeStockFn = createServerFn({ method: 'POST' })
  .validator(consumeStockSchema)
  .handler(async ({ data }) => run(() => consumeStock(token(), data)))
export const adjustStockFn = createServerFn({ method: 'POST' })
  .validator(adjustStockSchema)
  .handler(async ({ data }) => run(() => adjustStock(token(), data)))
export const issueResidentStockFn = createServerFn({ method: 'POST' })
  .validator(issueResidentStockSchema)
  .handler(async ({ data }) => run(() => issueResidentStock(token(), data)))
export const receiveResidentGoodsFn = createServerFn({ method: 'POST' })
  .validator(receiveResidentGoodsSchema)
  .handler(async ({ data }) => run(() => receiveResidentGoods(token(), data)))
export const changeResidentStockFn = createServerFn({ method: 'POST' })
  .validator(residentStockChangeSchema)
  .handler(async ({ data }) => run(() => changeResidentStock(token(), data)))

export const loadPurchasesFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readPurchases(token())))
export const saveSupplierFn = createServerFn({ method: 'POST' })
  .validator(saveSupplierSchema)
  .handler(async ({ data }) => run(() => saveSupplier(token(), data)))
export const createPurchaseFn = createServerFn({ method: 'POST' })
  .validator(createPurchaseSchema)
  .handler(async ({ data }) => run(() => createPurchase(token(), data)))
export const submitPurchaseFn = createServerFn({ method: 'POST' })
  .validator(requestIdSchema)
  .handler(async ({ data }) => run(() => submitPurchase(token(), data)))
export const approvePurchaseFn = createServerFn({ method: 'POST' })
  .validator(requestIdSchema)
  .handler(async ({ data }) => run(() => approvePurchase(token(), data)))
export const rejectPurchaseFn = createServerFn({ method: 'POST' })
  .validator(requestIdSchema)
  .handler(async ({ data }) => run(() => rejectPurchase(token(), data)))
export const cancelPurchaseFn = createServerFn({ method: 'POST' })
  .validator(requestIdSchema)
  .handler(async ({ data }) => run(() => cancelPurchase(token(), data)))
export const registerBillFn = createServerFn({ method: 'POST' })
  .validator(registerBillSchema)
  .handler(async ({ data }) => run(() => registerSupplierBill(token(), data)))
export const payBillFn = createServerFn({ method: 'POST' })
  .validator(payBillSchema)
  .handler(async ({ data }) => run(() => paySupplierBill(token(), data)))

export const loadCashFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readCashflow(token())))

export const saveRecurringChargeFn = createServerFn({ method: 'POST' })
  .validator(saveRecurringChargeSchema)
  .handler(async ({ data }) => run(() => saveRecurringCharge(token(), data)))

export const toggleRecurringChargeFn = createServerFn({ method: 'POST' })
  .validator(toggleRecurringChargeSchema)
  .handler(async ({ data }) => run(() => toggleRecurringCharge(token(), data)))

export const previewResidentInvoiceFn = createServerFn({ method: 'GET' })
  .validator(previewResidentInvoiceSchema)
  .handler(async ({ data }) => run(() => previewResidentInvoice(token(), data)))

export const createResidentInvoiceFn = createServerFn({ method: 'POST' })
  .validator(createResidentInvoiceSchema)
  .handler(async ({ data }) => run(() => createResidentInvoice(token(), data)))

export const saveBillingCatalogExtraFn = createServerFn({ method: 'POST' })
  .validator(saveExtraSchema)
  .handler(async ({ data }) =>
    run(async () => {
      await saveExtra(token(), data)
      return readBilling(token())
    }),
  )

export const registerDirectBillFn = createServerFn({ method: 'POST' })
  .validator(registerDirectBillSchema)
  .handler(async ({ data }) => run(() => registerDirectBill(token(), data)))


export const closeAccountingFn = createServerFn({ method: 'POST' })
  .validator(closeAccountingSchema)
  .handler(async ({ data }) => run(() => closeAccounting(token(), data)))
export const reopenAccountingFn = createServerFn({ method: 'POST' })
  .validator(reopenAccountingSchema)
  .handler(async ({ data }) => run(() => reopenAccounting(token(), data)))
export const exportAccountingFn = createServerFn({ method: 'POST' })
  .validator(exportAccountingSchema)
  .handler(async ({ data }) => run(() => exportAccountingClosings(token(), data)))
