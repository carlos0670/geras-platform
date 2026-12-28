import type { ClosureMode, SubtaskStatus, TicketSector, TicketSource, TicketStatus } from '../schemas.ts'

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  aberto: 'Aberto',
  em_curso: 'Em curso',
  aguardando_info: 'A aguardar informação',
  aguardando_confirmacao: 'A aguardar confirmação',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
}

export const TICKET_STATUS_TONE: Record<TicketStatus, 'warn' | 'brand' | 'success' | 'neutral'> = {
  aberto: 'warn',
  em_curso: 'brand',
  aguardando_info: 'warn',
  aguardando_confirmacao: 'brand',
  concluido: 'success',
  cancelado: 'neutral',
}

export const SUBTASK_STATUS_LABEL: Record<SubtaskStatus, string> = {
  pendente: 'Pendente',
  em_curso: 'Em curso',
  concluida: 'Concluída',
}

export const SUBTASK_STATUS_TONE: Record<SubtaskStatus, 'warn' | 'brand' | 'success'> = {
  pendente: 'warn',
  em_curso: 'brand',
  concluida: 'success',
}

export const SECTOR_LABEL: Record<TicketSector, string> = {
  rececao: 'Receção',
  financeiro: 'Financeiro',
  manutencao: 'Manutenção',
  enfermagem: 'Enfermagem',
  cuidados: 'Cuidados',
  rh: 'Recursos Humanos',
  direcao: 'Direção Técnica',
}

export const CLOSURE_MODE_LABEL: Record<ClosureMode, string> = {
  internal: 'Fecho direto pelo setor',
  requester_confirmation: 'Confirmação de quem abriu',
}

export const SOURCE_LABEL: Record<TicketSource, string> = {
  panel: 'Painel Web',
  pda: 'Modo PDA',
  system: 'Rotina Automática',
}

export function formatPtDateTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}
