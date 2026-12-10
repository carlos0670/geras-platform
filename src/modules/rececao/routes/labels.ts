import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { MessageChannel, MessageDirection, PersonKind, ScheduleShiftCode, VisitKind, VisitStatus } from '../schemas.ts'

export function visitTone(status: VisitStatus): StatusTone {
  if (status === 'aprovado') return 'success'
  if (status === 'pedido') return 'warn'
  if (status === 'recusado') return 'danger'
  if (status === 'entrou') return 'brand'
  return 'neutral'
}

export function visitLabel(status: VisitStatus): string {
  if (status === 'pedido') return 'Pedido'
  if (status === 'aprovado') return 'Aprovado'
  if (status === 'recusado') return 'Recusado'
  if (status === 'entrou') return 'Entrou'
  if (status === 'saiu') return 'Saiu'
  return 'Cancelado'
}

export function kindLabel(kind: VisitKind): string {
  if (kind === 'saida') return 'Saída'
  if (kind === 'walk_in') return 'Entrada sem marcação'
  return 'Visita'
}

export function personLabel(kind: PersonKind): string {
  if (kind === 'staff') return 'Colaborador'
  if (kind === 'resident') return 'Utente'
  if (kind === 'family') return 'Familiar'
  return 'Visitante'
}

export function channelLabel(channel: MessageChannel): string {
  return channel === 'whatsapp' ? 'WhatsApp' : 'Canal'
}

export function directionLabel(direction: MessageDirection): string {
  return direction === 'inbound' ? 'Recebida' : 'Enviada'
}

export function presenceLabel(status: 'ativo' | 'internado'): string {
  return status === 'internado' ? 'Internado' : 'Ativo'
}

export function scheduleLabel(code: ScheduleShiftCode | null): string {
  if (code === 'M') return 'Manhã'
  if (code === 'T') return 'Tarde'
  if (code === 'N') return 'Noite'
  if (code === 'D') return 'Dia'
  if (code === 'G') return 'Geral'
  if (code === 'DSR') return 'Folga (DSR)'
  if (code === 'DSC') return 'Folga (DSC)'
  if (code === 'FER') return 'Férias'
  if (code === 'AUS') return 'Ausência'
  return 'Sem escala'
}

export function scheduleShiftGroup(code: ScheduleShiftCode | null): 'M' | 'T' | 'N' | 'DG' | 'off' {
  if (code === 'M') return 'M'
  if (code === 'T') return 'T'
  if (code === 'N') return 'N'
  if (code === 'D' || code === 'G') return 'DG'
  return 'off'
}
