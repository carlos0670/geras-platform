import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { AbsenceKind, CellCode, ClosingStatus, ContractType, OvertimeStatus, SwapStatus, VacationStatus } from '../schemas.ts'

export const CELL_LABEL: Record<CellCode, string> = {
  M: 'Manhã',
  T: 'Tarde',
  N: 'Noite',
  D: 'Dia',
  G: 'Geral',
  DSR: 'Descanso',
  DSC: 'Compensação',
  FER: 'Férias',
  AUS: 'Ausência',
}

export const CONTRACT_LABEL: Record<ContractType, string> = {
  sem_termo: 'Sem termo',
  termo_certo: 'Termo certo',
  prestacao: 'Prestação de serviços',
}

export const ABSENCE_LABEL: Record<AbsenceKind, string> = {
  baixa_medica: 'Baixa médica',
  falta_justificada: 'Falta justificada',
  falta_injustificada: 'Falta injustificada',
  licenca: 'Licença',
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
  aceite: 'brand',
  recusada: 'danger',
  confirmada: 'brand',
}

const SWAP_LABEL: Record<SwapStatus, string> = {
  proposta: 'Proposta',
  aceite: 'Aceite',
  recusada: 'Recusada',
  confirmada: 'Confirmada',
}

const OVERTIME_TONE: Record<OvertimeStatus, StatusTone> = {
  pendente_aprovacao: 'warn',
  aprovada: 'success',
  aprovada_parcial: 'brand',
  rejeitada: 'danger',
}

const OVERTIME_LABEL: Record<OvertimeStatus, string> = {
  pendente_aprovacao: 'Por aprovar',
  aprovada: 'Aprovada',
  aprovada_parcial: 'Aprovada em parte',
  rejeitada: 'Rejeitada',
}

const CLOSING_TONE: Record<ClosingStatus, StatusTone> = {
  aberto: 'neutral',
  em_revisao: 'warn',
  fechado: 'success',
}

const CLOSING_LABEL: Record<ClosingStatus, string> = {
  aberto: 'Aberto',
  em_revisao: 'Em revisão',
  fechado: 'Fechado',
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

export function overtimeTone(status: OvertimeStatus): StatusTone {
  return OVERTIME_TONE[status]
}

export function overtimeLabel(status: OvertimeStatus): string {
  return OVERTIME_LABEL[status]
}

export function closingTone(status: ClosingStatus): StatusTone {
  return CLOSING_TONE[status]
}

export function closingLabel(status: ClosingStatus): string {
  return CLOSING_LABEL[status]
}

export function sessionLabel(count: number): string {
  if (count === 0) return 'Sem sessões ativas'
  if (count === 1) return '1 sessão ativa'
  return `${count} sessões ativas`
}

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

export function monthLabel(year: number, month: number): string {
  return `${MONTHS[month - 1] ?? ''} ${year}`
}
