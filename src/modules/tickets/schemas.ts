import { z } from 'zod'

export const TICKET_SECTORS = [
  'rececao',
  'financeiro',
  'manutencao',
  'enfermagem',
  'cuidados',
  'rh',
  'direcao',
] as const

export const TICKET_STATUSES = [
  'aberto',
  'em_curso',
  'aguardando_info',
  'aguardando_confirmacao',
  'concluido',
  'cancelado',
] as const

export const SUBTASK_STATUSES = ['pendente', 'em_curso', 'concluida'] as const
export const CLOSURE_MODES = ['internal', 'requester_confirmation'] as const
export const TICKET_SOURCES = ['panel', 'pda', 'system'] as const
export const COMMENT_VISIBILITIES = ['general', 'sector_only'] as const
export const COMMENT_KINDS = ['comment', 'reopen', 'info_request', 'system'] as const
export const RESIDENT_SALUTATIONS = ['Sr.', 'Sra.', 'D.ª'] as const

export type TicketSector = (typeof TICKET_SECTORS)[number]
export type TicketStatus = (typeof TICKET_STATUSES)[number]
export type SubtaskStatus = (typeof SUBTASK_STATUSES)[number]
export type ClosureMode = (typeof CLOSURE_MODES)[number]
export type TicketSource = (typeof TICKET_SOURCES)[number]
export type CommentVisibility = (typeof COMMENT_VISIBILITIES)[number]
export type CommentKind = (typeof COMMENT_KINDS)[number]
export type ResidentSalutation = (typeof RESIDENT_SALUTATIONS)[number]

const uuid = z.string().uuid('identificador inválido')

export const sectorSchema = z.enum(TICKET_SECTORS)
export const ticketStatusSchema = z.enum(TICKET_STATUSES)
export const subtaskStatusSchema = z.enum(SUBTASK_STATUSES)

export const subtaskInputSchema = z.object({
  sector: sectorSchema,
  title: z.string().trim().min(2).max(160),
  sectorInstructions: z.string().trim().max(2000).default(''),
  required: z.boolean().default(true),
})

export const createTicketSchema = z.object({
  templateCode: z.string().trim().max(60).optional(),
  title: z.string().trim().min(3, 'título obrigatório').max(160),
  description: z.string().trim().max(2000).default(''),
  sectors: z.array(sectorSchema).min(1, 'selecione pelo menos um setor').max(7),
  sectorInstructions: z.partialRecord(sectorSchema, z.string().trim().max(2000)).optional(),
  subtasks: z.array(subtaskInputSchema).max(12).optional(),
  residentId: uuid.nullable().optional(),
  residentSafeLabel: z.string().trim().max(80).nullable().optional(),
  roomCode: z.string().trim().max(40).nullable().optional(),
  maintenanceOrderId: uuid.nullable().optional(),
})

export const listTicketsFilterSchema = z.object({
  status: ticketStatusSchema.optional(),
  sector: sectorSchema.optional(),
  onlyMine: z.boolean().optional(),
})

export const ticketIdSchema = z.object({
  ticketId: uuid,
})

export const updateSubtaskSchema = z.object({
  ticketId: uuid,
  subtaskId: uuid,
  status: subtaskStatusSchema,
})

export const transitionTicketSchema = z.object({
  ticketId: uuid,
  nextStatus: ticketStatusSchema,
  reason: z.string().trim().max(500).optional(),
})

export const confirmClosureSchema = z.object({
  ticketId: uuid,
  substitutionReason: z.string().trim().max(500).optional(),
})

export const reopenTicketSchema = z.object({
  ticketId: uuid,
  reason: z.string().trim().min(3, 'indique o motivo para devolver o ticket').max(500),
})

export const cancelTicketSchema = z.object({
  ticketId: uuid,
  reason: z.string().trim().min(3, 'indique o motivo do cancelamento').max(500),
})

export const addCommentSchema = z.object({
  ticketId: uuid,
  subtaskId: uuid.nullable().optional(),
  visibility: z.enum(COMMENT_VISIBILITIES).default('general'),
  sector: sectorSchema.nullable().optional(),
  body: z.string().trim().min(1, 'mensagem obrigatória').max(2000),
})

export type CreateTicketInput = z.input<typeof createTicketSchema>
export type ListTicketsFilter = z.input<typeof listTicketsFilterSchema>
export type UpdateSubtaskInput = z.input<typeof updateSubtaskSchema>
export type TransitionTicketInput = z.input<typeof transitionTicketSchema>
export type ConfirmClosureInput = z.input<typeof confirmClosureSchema>
export type ReopenTicketInput = z.input<typeof reopenTicketSchema>
export type CancelTicketInput = z.input<typeof cancelTicketSchema>
export type AddCommentInput = z.input<typeof addCommentSchema>

export type TicketTemplateSummary = {
  id: string
  code: string
  name: string
  description: string
  defaultSectors: TicketSector[]
  defaultOrder: number
  isAvaria: boolean
  usage90d: number
}

export type TicketSubtaskView = {
  id: string
  ticketId: string
  sector: TicketSector
  title: string
  sectorInstructions: string | null
  instructionsRedacted: boolean
  titleRedacted: boolean
  required: boolean
  status: SubtaskStatus
  completedByName: string | null
  completedAt: string | null
  canManage: boolean
}

export type TicketCommentView = {
  id: string
  ticketId: string
  subtaskId: string | null
  visibility: CommentVisibility
  sector: TicketSector | null
  authorStaffId: string
  authorName: string
  body: string
  kind: CommentKind
  createdAt: string
}

export type TicketListItem = {
  id: string
  code: string
  templateCode: string | null
  templateName: string | null
  title: string
  description: string
  status: TicketStatus
  closureMode: ClosureMode
  source: TicketSource
  residentSafeLabel: string | null
  roomCode: string | null
  maintenanceOrderId: string | null
  requesterStaffId: string
  requesterName: string
  requesterSector: TicketSector | null
  sectors: TicketSector[]
  requiredTotal: number
  requiredDone: number
  isRequester: boolean
  canConfirmOrReopen: boolean
  createdAt: string
  updatedAt: string
}

export type TicketDetail = TicketListItem & {
  closedByName: string | null
  closedAt: string | null
  cancelReason: string | null
  subtasks: TicketSubtaskView[]
  comments: TicketCommentView[]
  canCancel: boolean
  canManageAnySubtask: boolean
}

export type TicketsBoard = {
  viewerSectors: TicketSector[]
  canViewAll: boolean
  canCreate: boolean
  canAdmin: boolean
  openCount: number
  awaitingConfirmationCount: number
  templates: TicketTemplateSummary[]
  tickets: TicketListItem[]
}
