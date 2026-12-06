import { HttpError } from '../../core/auth/http-error.ts'
import type { EquipmentStatus, MapRoomStatus, OrderStatus, RoomStatus } from './schemas.ts'

export const MAX_CENTS = 10_000_000_000

const NEXT: Record<OrderStatus, readonly OrderStatus[]> = {
  aberta: ['em_curso', 'cancelada'],
  em_curso: ['concluida', 'cancelada'],
  concluida: [],
  cancelada: [],
}

export function assertCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CENTS) throw new HttpError(400, 'valor inválido')
  return value
}

export function centsFromDb(value: string | number | null): number {
  if (value === null) return 0
  if (typeof value === 'number') return assertCents(value)
  if (/^\d+$/.test(value)) return assertCents(Number(value))
  throw new HttpError(400, 'valor inválido')
}

export function addCents(left: number, right: number): number {
  const total = assertCents(left) + assertCents(right)
  if (!Number.isSafeInteger(total)) throw new HttpError(400, 'valor inválido')
  return assertCents(total)
}

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): OrderStatus {
  if (!NEXT[from].includes(to)) throw new HttpError(400, 'transição inválida')
  return to
}

export function assertOrderTarget(floorId: string | null, roomId: string | null, equipmentId: string | null): void {
  if (!floorId && !roomId && !equipmentId) throw new HttpError(400, 'indique o piso, o quarto ou o equipamento')
}

export function equipmentStatusOnOpen(current: EquipmentStatus): EquipmentStatus | null {
  return current === 'operacional' ? 'avariado' : null
}

export function equipmentStatusOnStart(current: EquipmentStatus): EquipmentStatus | null {
  return current === 'desativado' ? null : 'em_manutencao'
}

export function equipmentStatusOnComplete(current: EquipmentStatus): EquipmentStatus | null {
  return current === 'em_manutencao' || current === 'avariado' ? 'operacional' : null
}

export function equipmentStatusOnCancel(current: EquipmentStatus, started: boolean): EquipmentStatus | null {
  return started && current === 'em_manutencao' ? 'avariado' : null
}

export function placeLabel(input: {
  floorLabel: string | null
  roomCode: string | null
  equipmentName: string | null
}): string {
  const parts = [input.equipmentName, input.floorLabel, input.roomCode ? `Quarto ${input.roomCode}` : null].filter(
    (part): part is string => Boolean(part),
  )
  return parts.length > 0 ? parts.join(' · ') : 'Sem local'
}

export function lodgingRoomStatus(
  structural: RoomStatus,
  allowsResidents: boolean,
  capacity: number,
  activeResidents: number,
): MapRoomStatus {
  if (!allowsResidents || structural === 'inativo' || structural === 'em_manutencao') return structural
  const active = Number.isSafeInteger(activeResidents) && activeResidents > 0 ? activeResidents : 0
  if (active === 0) return 'disponivel'
  const beds = Number.isSafeInteger(capacity) && capacity > 0 ? capacity : 0
  if (beds > 0 && active < beds) return 'parcial'
  return 'ocupado'
}

export function occupancyBps(occupied: number, lodging: number): number {
  if (!Number.isSafeInteger(occupied) || !Number.isSafeInteger(lodging) || lodging <= 0 || occupied < 0) return 0
  if (occupied > lodging) return 10_000
  return Math.floor((occupied * 10_000 + Math.floor(lodging / 2)) / lodging)
}
