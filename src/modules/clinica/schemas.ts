import { z } from 'zod'

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

export const stayRegimes = ['permanente', 'centro_dia', 'fim_de_semana'] as const
export const stayRegimeSchema = z.enum(stayRegimes)
export type StayRegime = z.infer<typeof stayRegimeSchema>

export const residentStatuses = ['ativo', 'internado', 'alta', 'obito'] as const
export const residentStatusSchema = z.enum(residentStatuses)
export type ResidentStatus = z.infer<typeof residentStatusSchema>

export const medStatuses = ['aprazado', 'sos', 'administrado', 'recusado'] as const
export const medStatusSchema = z.enum(medStatuses)
export type MedStatus = z.infer<typeof medStatusSchema>

export const noteStatuses = ['rascunho', 'assinada', 'validada', 'publicada'] as const
export const noteStatusSchema = z.enum(noteStatuses)
export type NoteStatus = z.infer<typeof noteStatusSchema>

export const alertLevels = ['aviso', 'prioridade', 'critico'] as const
export const alertLevelSchema = z.enum(alertLevels)
export type AlertLevel = z.infer<typeof alertLevelSchema>

export const alertStatuses = ['aberto', 'visto', 'resolvido'] as const
export const alertStatusSchema = z.enum(alertStatuses)
export type AlertStatus = z.infer<typeof alertStatusSchema>

export const shiftCodes = ['M', 'T', 'N'] as const
export const shiftCodeSchema = z.enum(shiftCodes)
export type ShiftCode = z.infer<typeof shiftCodeSchema>

export const handoverStatuses = ['rascunho', 'aprovado'] as const
export const handoverStatusSchema = z.enum(handoverStatuses)
export type HandoverStatus = z.infer<typeof handoverStatusSchema>

export const careSources = ['painel', 'pda', 'pda_kiosk', 'enfermaria'] as const
export const careKinds = ['higiene', 'refeicao', 'decubito', 'vitais', 'medicacao', 'ocorrencia', 'nota'] as const
export type CareKind = (typeof careKinds)[number]

const optionalText = (max: number) => z.string().trim().max(max)
const requiredText = (max: number) => z.string().trim().min(1).max(max)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const optionalDate = z.string().trim().refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value))
const optionalEmail = z
  .string()
  .trim()
  .max(200)
  .refine((value) => value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))

const nullableInt = (min: number, max: number) => z.number().int().min(min).max(max).nullable()

export const familyInputSchema = z.strictObject({
  id: uuidSchema.nullable(),
  fullName: requiredText(160),
  relation: requiredText(80),
  phone: optionalText(40),
  email: optionalEmail,
  taxId: optionalText(32),
  billingAddress: optionalText(300),
  financialResponsible: z.boolean(),
})

const ticketSectorSchema = z.enum(['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados', 'rh', 'direcao'])

export const saveResidentSchema = z.strictObject({
  id: uuidSchema.nullable(),
  fullName: requiredText(160),
  title: optionalText(16),
  birthDate: optionalDate,
  taxId: optionalText(32),
  healthNumber: optionalText(32),
  idDocument: optionalText(40),
  admittedOn: isoDate,
  status: residentStatusSchema,
  dischargedOn: optionalDate,
  stayRegime: stayRegimeSchema.default('permanente'),
  roomId: uuidSchema.nullable(),
  residentTypeId: uuidSchema,
  notes: optionalText(2000),
  families: z.array(familyInputSchema).max(12),
  generateTicket: z.boolean().optional(),
  sectorInstructions: z.partialRecord(ticketSectorSchema, z.string().trim().max(2000)).optional(),
})

export const setWatchSchema = z.strictObject({
  residentId: uuidSchema,
  watch: z.boolean(),
})

export const prescribeMedSchema = z.strictObject({
  residentId: uuidSchema,
  name: requiredText(160),
  dose: requiredText(80),
  dueTime: optionalText(40),
  sos: z.boolean(),
})

export const medActionSchema = z.strictObject({
  medId: uuidSchema,
  reason: optionalText(400),
})

export const recordVitalsSchema = z.strictObject({
  residentId: uuidSchema,
  sys: nullableInt(40, 260),
  dia: nullableInt(20, 180),
  glucose: nullableInt(20, 600),
  tempTenths: nullableInt(300, 450),
  note: optionalText(400),
})

export const saveNoteSchema = z.strictObject({
  id: uuidSchema.nullable(),
  residentId: uuidSchema,
  subjective: optionalText(4000),
  objective: optionalText(4000),
  assessment: optionalText(4000),
  plan: optionalText(4000),
})

export const noteIdSchema = z.strictObject({
  noteId: uuidSchema,
})

export const addendumSchema = z.strictObject({
  noteId: uuidSchema,
  body: requiredText(4000),
})

export const resolveAlertSchema = z.strictObject({
  alertId: uuidSchema,
  status: z.enum(['visto', 'resolvido']),
})

export const handoverLookupSchema = z.strictObject({
  shiftDate: isoDate,
  shiftCode: shiftCodeSchema,
})

export const saveHandoverSchema = handoverLookupSchema.extend({
  body: requiredText(8000),
})

export const fieldCareSchema = z.strictObject({
  residentId: uuidSchema,
  source: z.enum(['pda', 'pda_kiosk']),
  kind: z.enum(careKinds),
  summary: requiredText(500),
  clientEventUuid: uuidSchema,
  occurredAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/),
  sys: nullableInt(40, 260).optional(),
  dia: nullableInt(20, 180).optional(),
  glucose: nullableInt(20, 600).optional(),
  tempTenths: nullableInt(300, 450).optional(),
})

export type FamilyMember = {
  id: string
  fullName: string
  relation: string
  phone: string | null
  email: string | null
  taxId: string | null
  billingAddress: string | null
  financialResponsible: boolean
}

export type ResidentFile = {
  id: string
  fullName: string
  title: string | null
  status: ResidentStatus
  watch: boolean
  stayRegime: StayRegime
  roomId: string | null
  roomLabel: string
  residentTypeId: string | null
  typeName: string
  admittedOn: string
  dischargedOn: string | null
  birthDate: string | null
  taxId: string | null
  healthNumber: string | null
  idDocument: string | null
  notes: string | null
  financialResponsible: string | null
  families: FamilyMember[]
}

export type LodgingOption = {
  id: string
  label: string
}

export type TypeOption = {
  id: string
  name: string
}

export type ResidentBoard = {
  residents: ResidentFile[]
  rooms: LodgingOption[]
  residentTypes: TypeOption[]
}

export type MedLine = {
  id: string
  residentId: string
  residentName: string
  name: string
  dose: string
  dueTime: string | null
  status: MedStatus
}

export type MedHistoryLine = {
  id: string
  residentId: string
  residentName: string
  name: string
  dose: string
  reason: string | null
  removedAt: string
}

export type VitalLine = {
  id: string
  residentId: string
  residentName: string
  occurredAt: string
  sys: number | null
  dia: number | null
  glucose: number | null
  tempTenths: number | null
  summary: string
  abnormal: string[]
}

export type NoteAddendum = {
  id: string
  body: string
  createdAt: string
}

export type NoteLine = {
  id: string
  residentId: string
  residentName: string
  status: NoteStatus
  subjective: string | null
  objective: string | null
  assessment: string | null
  plan: string | null
  createdAt: string
  addenda: NoteAddendum[]
}

export type NursingBoard = {
  mode: 'formal' | 'simplificado'
  tempHighTenths: number
  vitalLimits: { sysHigh: number; sysLow: number; diaHigh: number; glucoseHigh: number; glucoseLow: number; tempHighTenths: number }
  residents: Array<{ id: string; fullName: string; status: ResidentStatus }>
  meds: MedLine[]
  history: MedHistoryLine[]
  vitals: VitalLine[]
  notes: NoteLine[]
}

export type AlertLine = {
  id: string
  residentName: string | null
  level: AlertLevel
  status: AlertStatus
  title: string
  details: string | null
  createdAt: string
  ownerName: string | null
  ownerSince: string | null
  resolvedByName: string | null
  resolvedAt: string | null
}

export type AlertBoard = {
  alerts: AlertLine[]
}

export type HandoverView = {
  shiftDate: string
  shiftCode: ShiftCode
  body: string
  status: HandoverStatus | 'por_criar'
  approvedAt: string | null
}

export type FieldCareResult = {
  eventId: string
  alertId: string | null
  duplicate: boolean
}
