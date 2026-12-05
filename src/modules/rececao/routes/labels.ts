import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { MessageChannel, MessageDirection, PersonKind, VisitKind, VisitStatus } from '../schemas.ts'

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
