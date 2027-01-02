import { z } from 'zod'
import { careKinds } from '../clinica/schemas.ts'
import { orderPriorities } from '../estrutura/schemas.ts'

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

export const pairKioskSchema = z.strictObject({
  deviceCode: z.string().trim().min(20).max(200),
})

export const enterKioskSchema = z.strictObject({
  staffId: uuidSchema,
  // PIN próprio (4 dígitos) ou por defeito da primeira entrada (MS1985).
  pin: z.string().trim().regex(/^(?:\d{4}|[A-Za-z]{2}\d{4})$/),
  // Só na primeira entrada: PIN próprio escolhido na hora.
  newPin: z.string().regex(/^\d{4}$/).optional(),
  confirm: z.string().regex(/^\d{4}$/).optional(),
})

export const recordCareSchema = z.strictObject({
  residentId: uuidSchema,
  kind: z.enum(careKinds),
  summary: z.string().trim().min(1).max(500),
  clientEventUuid: uuidSchema,
  occurredAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/),
  tempTenths: z.number().int().min(300).max(450).nullable(),
})

export const reportFaultSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000),
  priority: z.enum(orderPriorities),
  floorId: uuidSchema.nullable(),
  roomId: uuidSchema.nullable(),
  equipmentId: uuidSchema.nullable(),
})

export const personalPinSchema = z.strictObject({
  pin: z.string().regex(/^\d{4}$/),
  confirm: z.string().regex(/^\d{4}$/),
})

export const personalVacationSchema = z.strictObject({
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

export type FieldResident = {
  id: string
  fullName: string
  roomLabel: string
}

export type FieldPlace = {
  id: string
  label: string
}

export type FieldBoard = {
  residents: FieldResident[]
  floors: FieldPlace[]
  rooms: Array<FieldPlace & { floorId: string }>
  equipment: FieldPlace[]
  canReportFault: boolean
}

export type KioskCaregiver = {
  id: string
  fullName: string
  badgeCode: string
  pinDefined: boolean
  pinMustChange: boolean
  lockedUntil: string | null
}

export type KioskBoard = {
  deviceLabel: string
  caregivers: KioskCaregiver[]
}
