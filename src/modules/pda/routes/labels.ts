import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { CareKind } from '../../clinica/schemas.ts'
import type { OrderPriority } from '../../estrutura/schemas.ts'
import type { SwapStatus, VacationStatus } from '../../rh/schemas.ts'

export const CARE_KIND_LABEL: Record<CareKind, string> = {
  higiene: 'Higiene',
  refeicao: 'Refeição',
  decubito: 'Decúbito',
  vitais: 'Sinais vitais',
  medicacao: 'Medicação',
  ocorrencia: 'Ocorrência',
  nota: 'Nota',
}

export const PRIORITY_LABEL: Record<OrderPriority, string> = {
  baixa: 'Baixa',
  normal: 'Normal',
  alta: 'Alta',
  urgente: 'Urgente',
}

export const SHIFT_LABEL: Record<string, string> = {
  M: 'Manhã',
  T: 'Tarde',
  N: 'Noite',
  D: 'Dia',
  G: 'Gestão',
  DSR: 'Descanso semanal',
  DSC: 'Descanso complementar',
  FER: 'Férias',
  AUS: 'Ausência',
}

const VACATION_TONE: Record<VacationStatus, StatusTone> = {
  pedido: 'warn',
  aprovado: 'success',
  recusado: 'danger',
  cancelado: 'neutral',
}

const VACATION_LABEL: Record<VacationStatus, string> = {
  pedido: 'Pedido',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
  cancelado: 'Cancelado',
}

const SWAP_TONE: Record<SwapStatus, StatusTone> = {
  proposta: 'warn',
  aceite: 'neutral',
  recusada: 'danger',
  confirmada: 'success',
}

const SWAP_LABEL: Record<SwapStatus, string> = {
  proposta: 'Proposta',
  aceite: 'Aceite pelo colega',
  recusada: 'Recusada',
  confirmada: 'Confirmada',
}

export function vacationTone(status: VacationStatus): StatusTone {
  return VACATION_TONE[status]
}

export function vacationLabel(status: VacationStatus): string {
  return VACATION_LABEL[status]
}

export function swapTone(status: SwapStatus): StatusTone {
  return SWAP_TONE[status]
}

export function swapLabel(status: SwapStatus): string {
  return SWAP_LABEL[status]
}

export function shiftLabel(code: string): string {
  return SHIFT_LABEL[code] ?? code
}
