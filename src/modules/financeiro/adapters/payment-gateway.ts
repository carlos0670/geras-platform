export type PaymentReferenceInput = {
  totalCents: number
  dueOn: string
}

export type PaymentReference = Record<string, never>

export interface PaymentGatewayAdapter {
  reference(input: PaymentReferenceInput): Promise<PaymentReference>
}

// ADR-0005: o gateway fica atrás do adaptador. A Fase 1 regista o recebimento manual.
export const manualPaymentAdapter: PaymentGatewayAdapter = {
  async reference() {
    return {}
  },
}
