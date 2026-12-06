import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { ShiftAlert, ShiftCode, ShiftMovement, ShiftOrder } from '../schemas.ts'

export function shiftLabel(code: ShiftCode): string {
  if (code === 'M') return 'Manhã'
  if (code === 'T') return 'Tarde'
  return 'Noite'
}

export function handoverLabel(status: 'rascunho' | 'aprovado' | 'por_criar'): string {
  if (status === 'aprovado') return 'Passagem aprovada'
  if (status === 'rascunho') return 'Passagem em rascunho'
  return 'Passagem por criar'
}

export function handoverTone(status: 'rascunho' | 'aprovado' | 'por_criar'): StatusTone {
  if (status === 'aprovado') return 'success'
  if (status === 'rascunho') return 'warn'
  return 'neutral'
}

export function alertLevelLabel(level: ShiftAlert['level']): string {
  if (level === 'critico') return 'Crítico'
  if (level === 'prioridade') return 'Prioridade'
  return 'Aviso'
}

export function alertLevelTone(level: ShiftAlert['level']): StatusTone {
  if (level === 'critico') return 'danger'
  return 'warn'
}

export function personKindLabel(kind: ShiftMovement['personKind']): string {
  if (kind === 'staff') return 'Colaborador'
  if (kind === 'resident') return 'Utente'
  if (kind === 'family') return 'Familiar'
  return 'Visita'
}

export function movementLabel(personKind: ShiftMovement['personKind'], closedAt: string | null): string {
  if (personKind === 'resident') return closedAt ? 'Voltou' : 'Fora'
  return closedAt ? 'Saiu' : 'No lar'
}

export function movementTone(personKind: ShiftMovement['personKind'], closedAt: string | null): StatusTone {
  if (personKind === 'resident') return closedAt ? 'success' : 'warn'
  return closedAt ? 'neutral' : 'brand'
}

export function orderStatusLabel(status: ShiftOrder['status']): string {
  return status === 'aberta' ? 'Aberta' : 'Em curso'
}

export function orderStatusTone(status: ShiftOrder['status']): StatusTone {
  return status === 'aberta' ? 'warn' : 'brand'
}

export function priorityLabel(priority: ShiftOrder['priority']): string {
  if (priority === 'baixa') return 'Baixa'
  if (priority === 'normal') return 'Normal'
  if (priority === 'alta') return 'Alta'
  return 'Urgente'
}

export function cellLabel(code: string): string {
  if (code === 'M') return 'Manhã'
  if (code === 'T') return 'Tarde'
  if (code === 'N') return 'Noite'
  if (code === 'D') return 'Dia'
  if (code === 'G') return 'Geral'
  return code
}
