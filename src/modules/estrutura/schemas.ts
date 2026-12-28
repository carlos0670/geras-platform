import { z } from 'zod'
import type { RoomStatus } from '../gestao/schemas.ts'
import type { MaintenanceCatalog } from '../financeiro/schemas.ts'

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const equipmentStatuses = ['operacional', 'avariado', 'em_manutencao', 'desativado'] as const
export const orderStatuses = ['aberta', 'em_curso', 'concluida', 'cancelada'] as const
export const orderPriorities = ['baixa', 'normal', 'alta', 'urgente'] as const

export const equipmentStatusSchema = z.enum(equipmentStatuses)
export const orderStatusSchema = z.enum(orderStatuses)
export const orderPrioritySchema = z.enum(orderPriorities)

export type EquipmentStatus = z.infer<typeof equipmentStatusSchema>
export type OrderStatus = z.infer<typeof orderStatusSchema>
export type OrderPriority = z.infer<typeof orderPrioritySchema>
export type { RoomStatus }
export type MapRoomStatus = RoomStatus | 'parcial'

export const saveEquipmentSchema = z.strictObject({
  id: uuidSchema.nullable(),
  name: z.string().trim().min(1).max(120),
  serialNo: z.string().trim().max(80),
  status: equipmentStatusSchema,
  floorId: uuidSchema.nullable(),
  roomId: uuidSchema.nullable(),
})

export const openOrderSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000),
  priority: orderPrioritySchema,
  floorId: uuidSchema.nullable(),
  roomId: uuidSchema.nullable(),
  equipmentId: uuidSchema.nullable(),
})

export const orderIdSchema = z.strictObject({
  orderId: uuidSchema,
})

export const issueOrderStockSchema = z.strictObject({
  orderId: uuidSchema,
  supplyItemId: uuidSchema,
  quantityMilli: z.number().int().positive().max(1_000_000_000_000),
  reason: z.string().trim().min(1).max(300),
})

export const openOrderPayableSchema = z.strictObject({
  orderId: uuidSchema,
  supplierId: uuidSchema,
  invoiceNumber: z.string().trim().min(1).max(40),
  issuedOn: isoDate,
  dueOn: isoDate,
  totalCents: z.number().int().positive().max(10_000_000_000),
})

export type OrderTarget = {
  id: string
  label: string
}

export type OrderTargets = {
  floors: OrderTarget[]
  rooms: Array<OrderTarget & { floorId: string }>
  equipment: OrderTarget[]
}

export type EquipmentPin = {
  name: string
  status: EquipmentStatus
}

export type MapRoom = {
  id: string
  code: string
  roomTypeName: string
  capacity: number
  status: MapRoomStatus
  equipment: EquipmentPin[]
  openOrders: number
}

export type MapFloor = {
  id: string
  code: string
  name: string
  allowsResidents: boolean
  rooms: MapRoom[]
  equipment: EquipmentPin[]
  openOrders: number
}

export type MapBoard = {
  floors: MapFloor[]
  occupiedRooms: number
  lodgingRooms: number
  occupiedBeds: number
  lodgingBeds: number
  occupancyBps: number
}

export type EquipmentLine = {
  id: string
  name: string
  serialNo: string | null
  status: EquipmentStatus
  place: string
  floorId: string | null
  roomId: string | null
}

export type EquipmentBoard = {
  items: EquipmentLine[]
  floors: Array<{ id: string; label: string }>
  rooms: Array<{ id: string; floorId: string; label: string }>
}

export type OrderLine = {
  id: string
  floorId: string | null
  title: string
  description: string
  priority: OrderPriority
  status: OrderStatus
  place: string
  providerName: string | null
  stockCostCents: number
  externalCostCents: number
  totalCents: number
  openedAt: string
  closedAt: string | null
}

export type OrderBoard = {
  orders: OrderLine[]
  floors: Array<{ id: string; label: string }>
  rooms: Array<{ id: string; floorId: string; label: string }>
  equipment: Array<{ id: string; label: string }>
  catalog: MaintenanceCatalog
}
