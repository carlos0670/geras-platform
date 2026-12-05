import { z } from 'zod'

export const holidayScopeSchema = z.enum(['nacional', 'municipal', 'lar'])

export type HolidayScope = z.infer<typeof holidayScopeSchema>

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const facilityColorsSchema = z.strictObject({
  primary: hexColor,
  primaryDeep: hexColor,
  subtle: hexColor,
  paper: hexColor,
})

export const logoUploadSchema = z.strictObject({
  originalName: z.string().trim().min(1).max(180),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  contentBase64: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2_100_000),
})

const textField = (max: number) => z.string().trim().max(max)

const optionalEmail = z
  .string()
  .trim()
  .max(200)
  .refine((value) => value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))

const optionalDate = z
  .string()
  .trim()
  .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value))

const timeField = z
  .string()
  .trim()
  .transform((value) => value.slice(0, 5))
  .refine((value) => /^\d{2}:\d{2}$/.test(value))

export const saveFacilityIdentitySchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  legalName: textField(200),
  taxId: textField(32),
  address: textField(300),
  postalCode: textField(16),
  city: textField(120),
  municipality: textField(120),
  phone: textField(40),
  email: optionalEmail,
  launchOn: optionalDate,
  visitHoursStart: timeField,
  visitHoursEnd: timeField,
  colors: facilityColorsSchema,
  logo: logoUploadSchema.nullable().optional(),
})

export const addHolidaySchema = z.strictObject({
  holidayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().trim().min(1).max(120),
  scope: holidayScopeSchema,
})

export const removeHolidaySchema = z.strictObject({
  holidayId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
})

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

export const roomStatuses = ['disponivel', 'ocupado', 'em_manutencao', 'inativo'] as const

export const roomStatusSchema = z.enum(roomStatuses)

export type RoomStatus = z.infer<typeof roomStatusSchema>

const catalogName = z.string().trim().min(1).max(80)
const spaceCode = z.string().trim().min(1).max(16)

export const saveFloorTypeSchema = z.strictObject({
  id: uuidSchema.nullable(),
  name: catalogName,
  allowsResidents: z.boolean(),
})

export const saveFloorSchema = z.strictObject({
  id: uuidSchema.nullable(),
  floorTypeId: uuidSchema,
  code: spaceCode,
  name: catalogName,
  sortOrder: z.number().int().min(0).max(9999),
})

export const saveRoomTypeSchema = z.strictObject({
  id: uuidSchema.nullable(),
  name: catalogName,
  defaultCapacity: z.number().int().min(0).max(99),
})

export const saveRoomSchema = z.strictObject({
  id: uuidSchema.nullable(),
  floorId: uuidSchema,
  roomTypeId: uuidSchema,
  code: spaceCode,
  capacity: z.number().int().min(0).max(99),
  status: roomStatusSchema,
  notes: z.string().trim().max(400),
})

export type FloorType = {
  id: string
  name: string
  allowsResidents: boolean
}

export type Floor = {
  id: string
  floorTypeId: string
  floorTypeName: string
  allowsResidents: boolean
  code: string
  name: string
  sortOrder: number
}

export type RoomType = {
  id: string
  name: string
  defaultCapacity: number
}

export type Room = {
  id: string
  floorId: string
  floorCode: string
  floorName: string
  allowsResidents: boolean
  roomTypeId: string
  roomTypeName: string
  code: string
  capacity: number
  status: RoomStatus
  notes: string | null
}

export type Spaces = {
  floorTypes: FloorType[]
  floors: Floor[]
  roomTypes: RoomType[]
  rooms: Room[]
}

const centsSchema = z.number().int().min(0).max(10_000_000_000)
const taxRateBpsSchema = z.number().int().min(0).max(10_000)
const optionalNote = z.string().trim().max(400)

export const saveResidentTypeSchema = z.strictObject({
  id: uuidSchema.nullable(),
  name: catalogName,
  description: optionalNote,
  active: z.boolean(),
})

export const savePriceSchema = z.strictObject({
  id: uuidSchema.nullable(),
  roomTypeId: uuidSchema,
  residentTypeId: uuidSchema,
  monthlyCents: centsSchema,
  taxRateBps: taxRateBpsSchema,
  exemptionReason: optionalNote,
})

export const saveExtraSchema = z.strictObject({
  id: uuidSchema.nullable(),
  name: catalogName,
  defaultCents: centsSchema,
  taxRateBps: taxRateBpsSchema,
  exemptionReason: optionalNote,
  active: z.boolean(),
})

export type ResidentType = {
  id: string
  name: string
  description: string | null
  active: boolean
}

export type PriceCell = {
  id: string
  roomTypeId: string
  roomTypeName: string
  residentTypeId: string
  residentTypeName: string
  monthlyCents: number
  taxRateBps: number
  exemptionReason: string | null
}

export type ExtraService = {
  id: string
  name: string
  defaultCents: number
  taxRateBps: number
  exemptionReason: string | null
  active: boolean
}

export type Pricing = {
  residentTypes: ResidentType[]
  roomTypes: RoomType[]
  prices: PriceCell[]
  extras: ExtraService[]
}

export type FacilityColors = z.infer<typeof facilityColorsSchema>
export type LogoUpload = z.infer<typeof logoUploadSchema>
export type SaveFacilityIdentityInput = z.infer<typeof saveFacilityIdentitySchema>

export type FacilityHoliday = {
  id: string
  holidayDate: string
  name: string
  scope: HolidayScope
}

export const clinicalNoteModes = ['formal', 'simplificado'] as const

export const clinicalNoteModeSchema = z.enum(clinicalNoteModes)

export type ClinicalNoteMode = z.infer<typeof clinicalNoteModeSchema>

const vitalHigh = (min: number, max: number) => z.number().int().min(min).max(max)

export const saveClinicalSettingsSchema = z.strictObject({
  clinicalNoteMode: clinicalNoteModeSchema,
  vitalSysHigh: vitalHigh(90, 250),
  vitalSysLow: vitalHigh(50, 140),
  vitalDiaHigh: vitalHigh(50, 160),
  vitalGlucoseHigh: vitalHigh(100, 500),
  vitalGlucoseLow: vitalHigh(40, 120),
  vitalTempHighTenths: vitalHigh(350, 420),
})

export const overtimeDestinations = ['payment', 'hour_bank'] as const

export const overtimeDestinationSchema = z.enum(overtimeDestinations)

export type OvertimeDestination = z.infer<typeof overtimeDestinationSchema>

export const saveRhConfigSchema = z.strictObject({
  payrollCutoffDay: z.number().int().min(1).max(31),
  scaleRetroactiveDays: z.number().int().min(0).max(31),
  attendanceToleranceMin: z.number().int().min(0).max(60),
  nightShiftStart: timeField,
  nightShiftEnd: timeField,
  overtimeDestination: overtimeDestinationSchema,
  approverRoleIds: z.array(uuidSchema).max(40),
})

export type ClinicalSettings = {
  clinicalNoteMode: ClinicalNoteMode
  vitalSysHigh: number
  vitalSysLow: number
  vitalDiaHigh: number
  vitalGlucoseHigh: number
  vitalGlucoseLow: number
  vitalTempHighTenths: number
}

export type OvertimeRole = {
  id: string
  name: string
  approver: boolean
}

export type RhConfig = {
  payrollCutoffDay: number
  scaleRetroactiveDays: number
  attendanceToleranceMin: number
  nightShiftStart: string
  nightShiftEnd: string
  overtimeDestination: OvertimeDestination
  roles: OvertimeRole[]
}

export type FacilityIdentity = {
  name: string
  legalName: string | null
  taxId: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  municipality: string | null
  phone: string | null
  email: string | null
  launchOn: string | null
  visitHoursStart: string
  visitHoursEnd: string
  colors: FacilityColors
  logo: { url: string; originalName: string } | null
  holidays: FacilityHoliday[]
}
