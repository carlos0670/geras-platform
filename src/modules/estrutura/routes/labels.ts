import type { StatusTone } from '../../../ui/StatusBadge.tsx'
import type { EquipmentStatus, MapRoomStatus, OrderPriority, OrderStatus } from '../schemas.ts'

export function roomStatusLabel(status: MapRoomStatus): string {
  if (status === 'disponivel') return 'Disponível'
  if (status === 'ocupado') return 'Ocupado'
  if (status === 'parcial') return 'Parcial'
  if (status === 'em_manutencao') return 'Em manutenção'
  return 'Inativo'
}

export function roomStatusTone(status: MapRoomStatus): StatusTone {
  if (status === 'disponivel') return 'success'
  if (status === 'ocupado') return 'brand'
  if (status === 'parcial') return 'warn'
  if (status === 'em_manutencao') return 'warn'
  return 'neutral'
}

export function equipmentStatusLabel(status: EquipmentStatus): string {
  if (status === 'operacional') return 'Operacional'
  if (status === 'avariado') return 'Avariado'
  if (status === 'em_manutencao') return 'Em manutenção'
  return 'Desativado'
}

export function equipmentStatusTone(status: EquipmentStatus): StatusTone {
  if (status === 'operacional') return 'success'
  if (status === 'avariado') return 'danger'
  if (status === 'em_manutencao') return 'warn'
  return 'neutral'
}

export function orderStatusLabel(status: OrderStatus): string {
  if (status === 'aberta') return 'Aberta'
  if (status === 'em_curso') return 'Em curso'
  if (status === 'concluida') return 'Concluída'
  return 'Cancelada'
}

export function orderStatusTone(status: OrderStatus): StatusTone {
  if (status === 'aberta') return 'warn'
  if (status === 'em_curso') return 'brand'
  if (status === 'concluida') return 'success'
  return 'neutral'
}

export function priorityLabel(priority: OrderPriority): string {
  if (priority === 'baixa') return 'Baixa'
  if (priority === 'normal') return 'Normal'
  if (priority === 'alta') return 'Alta'
  return 'Urgente'
}
