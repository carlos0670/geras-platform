import { z } from 'zod'

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/)
const noteSchema = z.string().trim().max(300)

export const gateLookupSchema = z.strictObject({
  day: isoDate,
})

export const visitStatuses = ['pedido', 'aprovado', 'recusado', 'entrou', 'saiu', 'cancelado'] as const
export const visitKinds = ['visita', 'saida', 'walk_in'] as const
export const requestKinds = ['visita', 'saida'] as const
export const personKinds = ['staff', 'resident', 'family', 'visitor'] as const
export const messageDirections = ['inbound', 'outbound'] as const
export const messageChannels = ['canal', 'whatsapp'] as const
export const messagePurposes = ['mensagem', 'relatorio'] as const

export const visitStatusSchema = z.enum(visitStatuses)
export const visitKindSchema = z.enum(visitKinds)
export const personKindSchema = z.enum(personKinds)
export const messageDirectionSchema = z.enum(messageDirections)
export const messageChannelSchema = z.enum(messageChannels)

export type VisitStatus = z.infer<typeof visitStatusSchema>
export type VisitKind = z.infer<typeof visitKindSchema>
export type PersonKind = z.infer<typeof personKindSchema>
export type MessageDirection = z.infer<typeof messageDirectionSchema>
export type MessageChannel = z.infer<typeof messageChannelSchema>
export type MessagePurpose = (typeof messagePurposes)[number]

const manualTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

export const openStaffGateSchema = z.strictObject({
  staffId: uuidSchema,
  note: noteSchema,
  manualTime: manualTimeSchema.optional(),
  manualReason: noteSchema.optional(),
})

export const openResidentGateSchema = z.strictObject({
  residentId: uuidSchema,
  note: noteSchema,
})

export const openVisitGateSchema = z.strictObject({
  visitId: uuidSchema,
  note: noteSchema,
})

export const closeGateSchema = z.strictObject({
  passId: uuidSchema,
  manualTime: manualTimeSchema.optional(),
  manualReason: noteSchema.optional(),
})

export const requestVisitSchema = z.strictObject({
  residentId: uuidSchema,
  familyId: uuidSchema.nullable(),
  visitorName: z.string().trim().min(1).max(120),
  kind: z.enum(requestKinds),
  scheduledAt: localDateTime,
  notes: noteSchema,
})

export const visitDecisionSchema = z.strictObject({
  visitId: uuidSchema,
})

export const registerWalkInSchema = z.strictObject({
  residentId: uuidSchema,
  familyId: uuidSchema.nullable(),
  visitorName: z.string().trim().min(1).max(120),
  note: noteSchema,
})

export const sendFamilyMessageSchema = z.strictObject({
  familyId: uuidSchema,
  channel: messageChannelSchema,
  purpose: z.enum(messagePurposes),
  body: z.string().trim().min(1).max(1000),
})

export type ScheduleShiftCode = 'M' | 'T' | 'N' | 'D' | 'G' | 'DSR' | 'DSC' | 'FER' | 'AUS'

export type DirectoryPerson = {
  id: string
  name: string
  detail: string
}

export type GateStaffMember = {
  id: string
  name: string
  detail: string
  roleLabel: string
  scheduleCode: ScheduleShiftCode | null
  scheduledToWork: boolean
}

export type GateLine = {
  id: string
  personKind: PersonKind
  personId: string | null
  personName: string
  passDay: string
  openedAt: string
  closedAt: string | null
  note: string | null
}

export type WaitingVisit = {
  id: string
  visitorName: string
  residentName: string
  scheduledAt: string
  kind: VisitKind
}

export type GateBoard = {
  day: string
  passes: GateLine[]
  staff: GateStaffMember[]
  residents: DirectoryPerson[]
  waiting: WaitingVisit[]
  warning?: string | null
}

export type FamilyOption = {
  id: string
  name: string
  relation: string
}

export type VisitResident = {
  id: string
  name: string
  families: FamilyOption[]
}

export type VisitLine = {
  id: string
  visitorName: string
  residentName: string
  familyName: string | null
  kind: VisitKind
  scheduledAt: string
  status: VisitStatus
  notes: string | null
}

export type VisitBoard = {
  visits: VisitLine[]
  residents: VisitResident[]
}

export type FamilyMessageLine = {
  id: string
  direction: MessageDirection
  channel: MessageChannel
  body: string
  createdAt: string
}

export type FamilyThread = {
  id: string
  name: string
  relation: string
  phone: string | null
  residentName: string
  residentStatus: 'ativo' | 'internado'
  messages: FamilyMessageLine[]
}

export type FamilyBoard = {
  families: FamilyThread[]
}
