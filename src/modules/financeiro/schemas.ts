import { z } from 'zod'

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const optionalDate = z.string().trim().refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value))
const centsSchema = z.number().int().min(0).max(10_000_000_000)
const bpsSchema = z.number().int().min(0).max(10_000)
const milliSchema = z.number().int().positive().max(1_000_000_000_000)
const noteSchema = z.string().trim().max(300)
const nameSchema = z.string().trim().min(1).max(80)

export const billingTimings = ['antecipada', 'vencida'] as const
export const extrasModes = ['mes_seguinte', 'fatura_separada'] as const
export const midMonthRules = ['pro_rata_diario', 'quinzenal', 'mes_inteiro'] as const
export const contractStatuses = ['ativo', 'suspenso', 'encerrado'] as const
export const invoiceStatuses = ['rascunho', 'emitida', 'paga_parcial', 'paga', 'em_atraso', 'anulada'] as const
export const invoiceDocTypes = ['fatura', 'nota_credito'] as const
export const lineKinds = ['mensalidade', 'extra', 'acerto'] as const
export const chargeStatuses = ['pendente', 'faturado', 'cancelado'] as const
export const paymentMethods = ['transferencia', 'mbway', 'multibanco', 'numerario', 'debito_direto', 'cartao'] as const
export const supplyCategories = ['clinico', 'higiene', 'limpeza', 'alimentacao', 'manutencao', 'outros'] as const
export const purchaseStatuses = ['rascunho', 'pendente_aprovacao', 'aprovado', 'rejeitado', 'faturado', 'cancelado'] as const
export const billCategories = ['insumos', 'manutencao', 'energia', 'agua', 'servicos', 'outros'] as const
export const billStatuses = ['aberta', 'paga_parcial', 'paga', 'atrasada', 'anulada'] as const
export const stockMovements = ['entrada_compra', 'saida_operacao', 'saida_manutencao', 'saida_utente', 'ajuste_inventario'] as const
export const usageScopes = ['interno', 'utente', 'misto'] as const
export const residentItemKinds = ['medicacao', 'higiene', 'outros'] as const
export const residentOwnerships = ['familia', 'farmacia_utente', 'farmacia_lar'] as const
export const residentBillingModes = ['sem_cobranca', 'reembolso_utente', 'fatura_lar'] as const
export const residentStockMovements = ['entrada_familia', 'entrada_farmacia', 'consumo_utente', 'ajuste'] as const
export const issueKinds = ['mensalidade', 'extras'] as const

export const billingTimingSchema = z.enum(billingTimings)
export const extrasModeSchema = z.enum(extrasModes)
export const midMonthRuleSchema = z.enum(midMonthRules)
export const contractStatusSchema = z.enum(contractStatuses)
export const invoiceStatusSchema = z.enum(invoiceStatuses)
export const purchaseStatusSchema = z.enum(purchaseStatuses)
export const paymentMethodSchema = z.enum(paymentMethods)
export const supplyCategorySchema = z.enum(supplyCategories)
export const billCategorySchema = z.enum(billCategories)
export const billStatusSchema = z.enum(billStatuses)

export type BillingTiming = z.infer<typeof billingTimingSchema>
export type ExtrasMode = z.infer<typeof extrasModeSchema>
export type MidMonthRule = z.infer<typeof midMonthRuleSchema>
export type ContractStatus = z.infer<typeof contractStatusSchema>
export type InvoiceStatus = z.infer<typeof invoiceStatusSchema>
export type PurchaseStatus = z.infer<typeof purchaseStatusSchema>
export type PaymentMethod = z.infer<typeof paymentMethodSchema>
export type SupplyCategory = z.infer<typeof supplyCategorySchema>
export type BillCategory = z.infer<typeof billCategorySchema>
export type BillStatus = z.infer<typeof billStatusSchema>
export type InvoiceDocType = (typeof invoiceDocTypes)[number]
export type ChargeStatus = (typeof chargeStatuses)[number]
export type LineKind = (typeof lineKinds)[number]
export type StockMovement = (typeof stockMovements)[number]

export const saveTemplateSchema = z.strictObject({
  id: uuidSchema.nullable(),
  name: nameSchema,
  billingTiming: billingTimingSchema,
  extrasBillingMode: extrasModeSchema,
  midMonthRule: midMonthRuleSchema,
  defaultDueDay: z.number().int().min(1).max(28),
  defaultTaxRateBps: bpsSchema,
  defaultExemptionCode: z.string().trim().max(80),
  active: z.boolean(),
})

export const saveContractSchema = z.strictObject({
  id: uuidSchema.nullable(),
  residentId: uuidSchema,
  templateId: uuidSchema.nullable(),
  startsOn: isoDate,
  endsOn: optionalDate,
  monthlyCents: centsSchema,
  manualOverride: z.boolean(),
  overrideReason: noteSchema,
  billingTiming: billingTimingSchema,
  extrasBillingMode: extrasModeSchema,
  midMonthRule: midMonthRuleSchema,
  dueDay: z.number().int().min(1).max(28),
  taxRateBps: bpsSchema,
  exemptionReason: z.string().trim().max(200),
  status: contractStatusSchema,
})

export const saveChargeSchema = z.strictObject({
  residentId: uuidSchema,
  catalogItemId: uuidSchema.nullable(),
  chargeDate: isoDate,
  description: nameSchema,
  quantityMilli: milliSchema,
  unitCents: centsSchema,
  taxRateBps: bpsSchema,
  exemptionReason: z.string().trim().max(200),
})

export const chargeIdSchema = z.strictObject({ chargeId: uuidSchema })

export const prepareDraftSchema = z.strictObject({
  contractId: uuidSchema,
  refYear: z.number().int().min(2000).max(2100),
  refMonth: z.number().int().min(1).max(12),
  kind: z.enum(issueKinds),
})

export const invoiceIdSchema = z.strictObject({ invoiceId: uuidSchema })

export const registerPaymentSchema = z.strictObject({
  invoiceId: uuidSchema,
  amountCents: z.number().int().positive().max(10_000_000_000),
  method: paymentMethodSchema,
  notes: noteSchema,
})

export const creditNoteSchema = z.strictObject({
  invoiceId: uuidSchema,
  reason: z.string().trim().min(1).max(300),
})

export const saveItemSchema = z.strictObject({
  id: uuidSchema.nullable(),
  sku: z.string().trim().max(40),
  name: nameSchema,
  category: supplyCategorySchema,
  unit: z.string().trim().min(1).max(12),
  minMilli: z.number().int().min(0).max(1_000_000_000_000),
  active: z.boolean(),
  usageScope: z.enum(usageScopes).optional(),
  defaultChargeCents: z.number().int().min(0).max(10_000_000_000).nullable().optional(),
})

export const issueResidentStockSchema = z.strictObject({
  supplyItemId: uuidSchema,
  residentId: uuidSchema,
  quantityMilli: milliSchema,
  reason: z.string().trim().min(1).max(300),
  chargeAccount: z.boolean(),
})

export const receiveResidentGoodsSchema = z.strictObject({
  residentId: uuidSchema,
  itemName: nameSchema,
  itemKind: z.enum(residentItemKinds),
  ownership: z.enum(residentOwnerships),
  unit: z.string().trim().min(1).max(12),
  quantityMilli: milliSchema,
  minMilli: z.number().int().min(0).max(1_000_000_000_000),
  expiryDate: z.string().trim().refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value)),
  notes: noteSchema,
  unitCostCents: z.number().int().min(0).max(10_000_000_000),
  chargeAccount: z.boolean(),
  supplierId: uuidSchema.nullable(),
  invoiceNumber: z.string().trim().max(40),
})

export const residentStockChangeSchema = z.strictObject({
  inventoryId: uuidSchema,
  quantityMilli: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).refine((value) => value !== 0),
  reason: z.string().trim().min(1).max(300),
  kind: z.enum(['consumo_utente', 'ajuste']),
})

export const consumeStockSchema = z.strictObject({
  supplyItemId: uuidSchema,
  quantityMilli: milliSchema,
  floorId: uuidSchema,
  reason: z.string().trim().min(1).max(300),
})

export const adjustStockSchema = z.strictObject({
  supplyItemId: uuidSchema,
  quantityDeltaMilli: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).refine((value) => value !== 0),
  reason: z.string().trim().min(1).max(300),
})

export const saveSupplierSchema = z.strictObject({
  name: nameSchema,
  taxId: z.string().trim().max(32),
  phone: z.string().trim().max(40),
  email: z.string().trim().max(200),
  category: z.string().trim().max(40),
})

const purchaseItemSchema = z.strictObject({
  supplyItemId: uuidSchema.nullable(),
  description: nameSchema,
  quantityMilli: milliSchema,
  estUnitCents: centsSchema,
})

export const createPurchaseSchema = z.strictObject({
  supplierId: uuidSchema.nullable(),
  notes: noteSchema,
  items: z.array(purchaseItemSchema).min(1).max(40),
})

export const requestIdSchema = z.strictObject({
  requestId: uuidSchema,
  note: noteSchema,
})

export const registerBillSchema = z.strictObject({
  requestId: uuidSchema,
  invoiceNumber: z.string().trim().min(1).max(40),
  issuedOn: isoDate,
  dueOn: isoDate,
})

export const payBillSchema = z.strictObject({
  billId: uuidSchema,
  amountCents: z.number().int().positive().max(10_000_000_000),
})

export const tenantStockIssueSchema = z.strictObject({
  supplyItemId: uuidSchema,
  quantityMilli: milliSchema,
  movementType: z.enum(['saida_operacao', 'saida_manutencao']),
  floorId: uuidSchema.nullable(),
  maintenanceOrderId: uuidSchema.nullable(),
  reason: z.string().trim().min(1).max(300),
})

export const tenantPayableSchema = z.strictObject({
  supplierId: uuidSchema,
  maintenanceOrderId: uuidSchema.nullable(),
  category: billCategorySchema,
  invoiceNumber: z.string().trim().min(1).max(40),
  issuedOn: isoDate,
  dueOn: isoDate,
  totalCents: centsSchema,
})

export type TemplateLine = {
  id: string
  name: string
  billingTiming: BillingTiming
  extrasBillingMode: ExtrasMode
  midMonthRule: MidMonthRule
  defaultDueDay: number
  defaultTaxRateBps: number
  defaultExemptionCode: string | null
  active: boolean
}

export type ContractLine = {
  id: string
  residentName: string
  familyName: string
  templateName: string | null
  startsOn: string
  endsOn: string | null
  monthlyCents: number
  manualOverride: boolean
  billingTiming: BillingTiming
  extrasBillingMode: ExtrasMode
  midMonthRule: MidMonthRule
  dueDay: number
  taxRateBps: number
  status: ContractStatus
}

export type ContractResident = {
  id: string
  name: string
  stayRegime: 'permanente' | 'centro_dia' | 'fim_de_semana'
  roomLabel: string
  typeName: string
  familyName: string | null
  suggestedCents: number | null
  suggestedBps: number | null
}

export type ContractBoard = {
  templates: TemplateLine[]
  contracts: ContractLine[]
  residents: ContractResident[]
}

export type ChargeLine = {
  id: string
  residentName: string
  description: string
  chargeDate: string
  quantityMilli: number
  unitCents: number
  taxRateBps: number
  totalCents: number
  status: ChargeStatus
}

export type InvoiceView = {
  id: string
  number: string | null
  residentName: string
  familyName: string
  docType: InvoiceDocType
  refYear: number
  refMonth: number
  issuedOn: string | null
  dueOn: string
  subtotalCents: number
  taxCents: number
  totalCents: number
  paidCents: number
  status: InvoiceStatus
  taxRateBps: number | null
  phone: string | null
}

export type BillingContract = {
  id: string
  residentName: string
  monthlyCents: number
  taxRateBps: number
  status: ContractStatus
}

export type CatalogExtra = {
  id: string
  name: string
  defaultCents: number
  taxRateBps: number
}

export type BillingBoard = {
  contracts: BillingContract[]
  charges: ChargeLine[]
  invoices: InvoiceView[]
  extras: CatalogExtra[]
  residents: Array<{ id: string; name: string }>
}

export type UsageScope = (typeof usageScopes)[number]
export type ResidentOwnership = (typeof residentOwnerships)[number]
export type ResidentItemKind = (typeof residentItemKinds)[number]

export type StockItemLine = {
  id: string
  name: string
  category: SupplyCategory
  unit: string
  quantityMilli: number
  minMilli: number
  avgUnitCents: number
  usageScope: UsageScope
  defaultChargeCents: number | null
  low: boolean
  active: boolean
}

export type ResidentStockLine = {
  id: string
  residentId: string
  residentName: string
  itemName: string
  itemKind: ResidentItemKind
  ownership: ResidentOwnership
  unit: string
  quantityMilli: number
  minMilli: number
  expiryDate: string | null
  low: boolean
  active: boolean
}

export type MovementLine = {
  id: string
  itemName: string
  movementType: StockMovement
  quantityMilli: number
  unitCostCents: number
  reason: string | null
  createdAt: string
}

export type StockBoard = {
  items: StockItemLine[]
  floors: Array<{ id: string; name: string }>
  residents: Array<{ id: string; name: string }>
  suppliers: Array<{ id: string; name: string }>
  pharmacy: ResidentStockLine[]
  movements: MovementLine[]
}

export type PurchaseLine = {
  id: string
  supplierName: string | null
  estimatedCents: number
  status: PurchaseStatus
  notes: string | null
  itemCount: number
}

export type BillLine = {
  id: string
  supplierName: string
  invoiceNumber: string
  issuedOn: string
  dueOn: string
  totalCents: number
  paidCents: number
  status: BillStatus
  category: string
}

export type PurchaseBoard = {
  suppliers: Array<{ id: string; name: string }>
  items: Array<{ id: string; name: string }>
  requests: PurchaseLine[]
  bills: BillLine[]
}

export type CashInvoice = {
  number: string
  residentName: string
  dueOn: string
  openCents: number
  status: InvoiceStatus
}

export type CashBill = {
  supplierName: string
  invoiceNumber: string
  dueOn: string
  openCents: number
  status: BillStatus
}

export type CashBoard = {
  receivableCents: number
  payableCents: number
  stockCents: number
  invoices: CashInvoice[]
  bills: CashBill[]
}

export type TenantStockResult = { movementId: string; quantityMilli: number; costCents: number }
export type TenantPayableResult = { billId: string }

export type MaintenanceSupply = {
  id: string
  name: string
  unit: string
  quantityMilli: number
  avgUnitCents: number
}

export type MaintenanceSupplier = {
  id: string
  name: string
}

export type MaintenanceCatalog = {
  items: MaintenanceSupply[]
  suppliers: MaintenanceSupplier[]
}
