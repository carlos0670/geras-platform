export type FiscalDocument = {
  series: string
  seqNumber: number
  totalCents: number
}

export type FiscalRegistration = {
  externalId: string | null
}

export interface FiscalAdapter {
  register(document: FiscalDocument): Promise<FiscalRegistration>
}

// ADR-0005: a Fase 1 fica no adaptador interno. O motor certificado entra por esta interface.
export const internalFiscalAdapter: FiscalAdapter = {
  async register() {
    return { externalId: null }
  },
}
