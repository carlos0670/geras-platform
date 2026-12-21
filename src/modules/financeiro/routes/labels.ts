import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { BillStatus, ContractStatus, InvoiceStatus, PurchaseStatus, StockMovement } from '../schemas.ts'

export function invoiceTone(status: InvoiceStatus): StatusTone {
  if (status === 'paga') return 'success'
  if (status === 'paga_parcial') return 'warn'
  if (status === 'em_atraso') return 'danger'
  if (status === 'emitida') return 'brand'
  return 'neutral'
}

export function invoiceLabel(status: InvoiceStatus, dueOn: string, today: string): string {
  if ((status === 'emitida' || status === 'paga_parcial') && dueOn < today) return 'Em atraso'
  if (status === 'rascunho') return 'Rascunho'
  if (status === 'emitida') return 'Emitida'
  if (status === 'paga_parcial') return 'Paga parcial'
  if (status === 'paga') return 'Paga'
  if (status === 'em_atraso') return 'Em atraso'
  return 'Anulada'
}

export function contractTone(status: ContractStatus): StatusTone {
  if (status === 'ativo') return 'success'
  if (status === 'suspenso') return 'warn'
  return 'neutral'
}

export function contractLabel(status: ContractStatus): string {
  if (status === 'ativo') return 'Ativo'
  if (status === 'suspenso') return 'Suspenso'
  return 'Encerrado'
}

export function purchaseTone(status: PurchaseStatus): StatusTone {
  if (status === 'aprovado') return 'success'
  if (status === 'pendente_aprovacao') return 'warn'
  if (status === 'rejeitado') return 'danger'
  if (status === 'faturado') return 'brand'
  return 'neutral'
}

export function purchaseLabel(status: PurchaseStatus): string {
  if (status === 'rascunho') return 'Rascunho'
  if (status === 'pendente_aprovacao') return 'Pendente'
  if (status === 'aprovado') return 'Aprovado'
  if (status === 'rejeitado') return 'Rejeitado'
  if (status === 'faturado') return 'Faturado'
  return 'Cancelado'
}

export function billTone(status: BillStatus): StatusTone {
  if (status === 'paga') return 'success'
  if (status === 'aberta' || status === 'paga_parcial') return 'warn'
  if (status === 'atrasada') return 'danger'
  return 'neutral'
}

export function billLabel(status: BillStatus): string {
  if (status === 'aberta') return 'Aberta'
  if (status === 'paga_parcial') return 'Paga parcial'
  if (status === 'paga') return 'Paga'
  if (status === 'atrasada') return 'Atrasada'
  return 'Anulada'
}

export function movementLabel(movement: StockMovement): string {
  if (movement === 'entrada_compra') return 'Entrada'
  if (movement === 'saida_operacao') return 'Saída'
  if (movement === 'saida_manutencao') return 'Manutenção'
  if (movement === 'saida_utente') return 'Utente'
  return 'Acerto'
}

export function scopeLabel(scope: 'interno' | 'utente' | 'misto'): string {
  if (scope === 'utente') return 'Consumível de utentes'
  if (scope === 'misto') return 'Misto'
  return 'Material interno'
}

export function ownershipLabel(ownership: 'familia' | 'farmacia_utente' | 'farmacia_lar'): string {
  if (ownership === 'farmacia_utente') return 'Farmácia do utente'
  if (ownership === 'farmacia_lar') return 'Farmácia do lar'
  return 'Família'
}

export function timingLabel(timing: 'antecipada' | 'vencida'): string {
  return timing === 'antecipada' ? 'Antecipada' : 'Vencida'
}

export function monthLabel(month: number): string {
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
  return names[month - 1] ?? ''
}

export function fullMonthLabel(year: number, month: number): string {
  const names = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ]
  return `${names[month - 1] ?? ''} ${year}`
}

export function stayRegimeLabel(regime: 'permanente' | 'centro_dia' | 'fim_de_semana'): string {
  if (regime === 'centro_dia') return 'Centro de dia'
  if (regime === 'fim_de_semana') return 'Fim de semana'
  return 'Permanente'
}

export const CATEGORY_LABEL: Record<string, string> = {
  insumos: 'Insumos',
  clinico: 'Clínico',
  higiene: 'Higiene',
  limpeza: 'Limpeza',
  alimentacao: 'Alimentação',
  servicos: 'Serviços',
  manutencao: 'Manutenção',
  energia: 'Energia',
  agua: 'Água',
  outros: 'Outros',
}

export function categoryLabel(category: string | null | undefined): string {
  if (!category) return 'Outros'
  return CATEGORY_LABEL[category] ?? category
}

export function billOriginLabel(bill: { purchaseRequestId: string | null; maintenanceOrderId: string | null }): string {
  if (bill.purchaseRequestId) return 'Pedido de compra'
  if (bill.maintenanceOrderId) return 'Ordem de manutenção'
  return 'Despesa direta'
}
