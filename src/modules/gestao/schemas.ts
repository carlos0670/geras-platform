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
  invoiceSeriesPrefix: z.string().trim().regex(/^[A-Za-z0-9]{1,10}$/),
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
  isRecurringDefault: z.boolean().optional(),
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
  isRecurringDefault: boolean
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
  swapViewerRoleIds: z.array(uuidSchema).max(40).optional(),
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
  swapViewer: boolean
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

export type RhReferenceRole = {
  id: string
  name: string
  admin: boolean
  caregiver: boolean
  swapViewAll: boolean
}

export type RhReference = {
  payrollCutoffDay: number
  scaleRetroactiveDays: number
  attendanceToleranceMin: number
  nightShiftStart: string
  nightShiftEnd: string
  overtimeDestination: OvertimeDestination
  holidays: { date: string; name: string }[]
  roles: RhReferenceRole[]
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
  invoiceSeriesPrefix: string
  launchOn: string | null
  visitHoursStart: string
  visitHoursEnd: string
  colors: FacilityColors
  logo: { url: string; originalName: string } | null
  holidays: FacilityHoliday[]
}

export const integrationCategories = ['payment_gateway', 'fiscal', 'whatsapp'] as const

export const integrationCategorySchema = z.enum(integrationCategories)

export type IntegrationCategory = z.infer<typeof integrationCategorySchema>

export const integrationEnvironments = ['sandbox', 'production'] as const

export const integrationEnvironmentSchema = z.enum(integrationEnvironments)

export type IntegrationEnvironment = z.infer<typeof integrationEnvironmentSchema>

export const deviceKinds = ['pda', 'attendance'] as const

export const deviceKindSchema = z.enum(deviceKinds)

export type DeviceKind = z.infer<typeof deviceKindSchema>

export const deviceStatuses = ['pending', 'authorized', 'refused', 'revoked'] as const

export const deviceStatusSchema = z.enum(deviceStatuses)

export type DeviceStatus = z.infer<typeof deviceStatusSchema>

const roleCodeSchema = z.string().trim().regex(/^[a-z][a-z0-9_]{1,31}$/)

export const saveAccessProfileSchema = z.strictObject({
  id: uuidSchema.nullable(),
  code: roleCodeSchema,
  name: z.string().trim().min(1).max(80),
  permissions: z.array(z.string().trim().min(1).max(80)).max(60),
})

export const removeAccessProfileSchema = z.strictObject({
  roleId: uuidSchema,
})

export const registerDeviceSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  deviceKind: deviceKindSchema,
})

export const setDeviceStatusSchema = z.strictObject({
  deviceId: uuidSchema,
  status: z.enum(['authorized', 'refused', 'revoked']),
})

export const saveIntegrationSchema = z.strictObject({
  category: integrationCategorySchema,
  provider: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/),
  environment: integrationEnvironmentSchema,
  enabled: z.boolean(),
  configPublic: z.record(z.string(), z.string()),
  secret: z.string().max(400).optional(),
})

export type AccessRole = {
  id: string
  code: string
  name: string
  system: boolean
  permissions: string[]
}

export type AccessProfiles = {
  roles: AccessRole[]
}

export type KioskDevice = {
  id: string
  deviceKind: DeviceKind
  label: string
  status: DeviceStatus
  lastSeenAt: string | null
}

export type DeviceList = {
  devices: KioskDevice[]
}

export type DeviceRegistration = DeviceList & {
  pairingToken: string
}

export type IntegrationSlot = {
  category: IntegrationCategory
  provider: string | null
  environment: IntegrationEnvironment
  enabled: boolean
  configPublic: Record<string, string>
  secretsHint: string | null
  configured: boolean
}

export type IntegrationList = {
  integrations: IntegrationSlot[]
}

export type AuditEntry = {
  id: string
  actorName: string | null
  action: string
  entityType: string
  entityId: string | null
  reason: string | null
  createdAt: string
}

export type AuditTrail = {
  entries: AuditEntry[]
}

export type ClinicalReferenceRoom = {
  id: string
  floorCode: string
  floorName: string
  allowsResidents: boolean
  roomTypeName: string
  code: string
  capacity: number
  status: RoomStatus
}

export type ClinicalReferenceType = {
  id: string
  name: string
  active: boolean
}

export type ClinicalReference = ClinicalSettings & {
  rooms: ClinicalReferenceRoom[]
  residentTypes: ClinicalReferenceType[]
}

export type FinanceRoom = {
  id: string
  roomTypeId: string
  roomTypeName: string
  code: string
  floorName: string
}

export type FinanceFloor = {
  id: string
  code: string
  name: string
}

export type FinanceReference = {
  invoiceSeriesPrefix: string
  rooms: FinanceRoom[]
  floors: FinanceFloor[]
  prices: PriceCell[]
  extras: ExtraService[]
}

export type StructureFloor = {
  id: string
  code: string
  name: string
  allowsResidents: boolean
  sortOrder: number
}

export type StructureRoom = {
  id: string
  floorId: string
  floorCode: string
  floorName: string
  allowsResidents: boolean
  roomTypeName: string
  code: string
  capacity: number
  status: RoomStatus
}

export type StructureReference = {
  floors: StructureFloor[]
  rooms: StructureRoom[]
}
