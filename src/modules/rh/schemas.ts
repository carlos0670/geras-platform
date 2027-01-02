import { z } from 'zod'

const uuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const clock = z.string().regex(/^\d{2}:\d{2}$/)

export const shiftCodes = ['M', 'T', 'N', 'D', 'G'] as const
export const cellCodes = ['M', 'T', 'N', 'D', 'G', 'DSR', 'DSC', 'FER', 'AUS'] as const
export const contractTypes = ['sem_termo', 'termo_certo', 'prestacao'] as const
export const vacationStatuses = ['pedido', 'aprovado', 'recusado', 'cancelado'] as const
export const swapStatuses = ['proposta', 'aceite', 'recusada', 'confirmada'] as const
export const absenceKinds = ['baixa_medica', 'falta_justificada', 'falta_injustificada', 'licenca'] as const
export const attendanceSources = ['ponto_kiosk', 'portaria', 'enfermaria', 'manual'] as const
export const attendanceApprovalStatuses = ['aprovado', 'pendente_rh', 'rejeitado'] as const
export const absenceStatuses = ['pendente', 'aprovada', 'recusada'] as const
export const overtimeStatuses = ['pendente_aprovacao', 'aprovada', 'aprovada_parcial', 'rejeitada'] as const
export const overtimeDecisions = ['aprovada', 'aprovada_parcial', 'rejeitada'] as const
export const closingStatuses = ['aberto', 'em_revisao', 'fechado'] as const
export const adjustmentKinds = ['normal', 'noturno', 'extra', 'feriado', 'falta'] as const
export const scaleStatuses = ['rascunho', 'publicado'] as const

export const shiftCodeSchema = z.enum(shiftCodes)
export const cellCodeSchema = z.enum(cellCodes)
export const contractTypeSchema = z.enum(contractTypes)
export const vacationStatusSchema = z.enum(vacationStatuses)
export const swapStatusSchema = z.enum(swapStatuses)
export const absenceKindSchema = z.enum(absenceKinds)
export const attendanceSourceSchema = z.enum(attendanceSources)
export const attendanceApprovalStatusSchema = z.enum(attendanceApprovalStatuses)
export const overtimeStatusSchema = z.enum(overtimeStatuses)
export const closingStatusSchema = z.enum(closingStatuses)
export const scaleStatusSchema = z.enum(scaleStatuses)

export type ShiftCode = z.infer<typeof shiftCodeSchema>
export type CellCode = z.infer<typeof cellCodeSchema>
export type ContractType = z.infer<typeof contractTypeSchema>
export type VacationStatus = z.infer<typeof vacationStatusSchema>
export type SwapStatus = z.infer<typeof swapStatusSchema>
export type AbsenceKind = z.infer<typeof absenceKindSchema>
export type AttendanceSource = z.infer<typeof attendanceSourceSchema>
export type AttendanceApprovalStatus = z.infer<typeof attendanceApprovalStatusSchema>
export type OvertimeStatus = z.infer<typeof overtimeStatusSchema>
export type ClosingStatus = z.infer<typeof closingStatusSchema>
export type AdjustmentKind = (typeof adjustmentKinds)[number]
export type ScaleStatus = z.infer<typeof scaleStatusSchema>

export const saveStaffSchema = z.strictObject({
  id: uuidSchema.nullable(),
  roleId: uuidSchema,
  badgeCode: z.string().trim().min(1).max(32),
  fullName: z.string().trim().min(1).max(160),
  taxId: z.string().trim().max(32),
  socialSecurityId: z.string().trim().max(32),
  phone: z.string().trim().max(40),
  email: z.string().trim().max(200),
  jobTitle: z.string().trim().max(80),
  contractType: contractTypeSchema.nullable(),
  hiredOn: isoDate,
  defaultShift: shiftCodeSchema.nullable(),
  dailyShiftMinutes: z.number().int().min(60).max(1440).default(480),
  vacationLeft: z.number().int().min(0).max(30),
  vacationPrevious: z.number().int().min(0).max(30),
  baseSalaryCents: z.number().int().min(0).nullable(),
  // Vazio gera primeironome.ultimonome; preenchido é o utilizador manual.
  username: z.string().trim().max(64),
  // Opcional para não partir chamadores antigos; sem ela o PIN do PDA
  // fica por definir e a ficha diz o que falta.
  birthDate: z.union([z.literal(''), isoDate]).optional().default(''),
  // Sem indicação mantém o que existe (novo login nasce com as duas áreas).
  workAccess: z.boolean().optional(),
  personalAccess: z.boolean().optional(),
})

export const staffAccessSchema = z.strictObject({
  staffId: uuidSchema,
})

export const deactivateStaffSchema = z.strictObject({
  staffId: uuidSchema,
  terminatedOn: isoDate,
  reason: z.string().trim().min(1).max(300),
})

export const scaleLookupSchema = z.strictObject({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
})

export const editScaleCellSchema = scaleLookupSchema.extend({
  staffId: uuidSchema,
  workDate: isoDate,
  cellCode: cellCodeSchema,
  reason: z.string().trim().max(300),
})

export const publishScaleSchema = scaleLookupSchema

export const requestVacationSchema = z.strictObject({
  staffId: uuidSchema,
  startsOn: isoDate,
  endsOn: isoDate,
})

export const vacationDecisionSchema = z.strictObject({
  requestId: uuidSchema,
  note: z.string().trim().max(300),
})

export const rescheduleVacationSchema = z.strictObject({
  requestId: uuidSchema,
  startsOn: isoDate,
  endsOn: isoDate,
})

export const proposeSwapSchema = z.strictObject({
  proposerId: uuidSchema,
  colleagueId: uuidSchema,
  workDate: isoDate,
})

export const swapIdSchema = z.strictObject({
  swapId: uuidSchema,
})

export const attendanceLookupSchema = z.strictObject({
  refYear: z.number().int().min(2000).max(2100).nullable(),
  refMonth: z.number().int().min(1).max(12).nullable(),
})

export const manualAttendanceSchema = z.strictObject({
  staffId: uuidSchema,
  workDate: isoDate,
  clockInTime: clock,
  clockOutTime: clock.nullable(),
  endsNextDay: z.boolean(),
  breakMinutes: z.number().int().min(0).max(600),
  reason: z.string().trim().min(1).max(300),
  source: z.enum(['manual', 'enfermaria', 'portaria']).optional(),
})

export const submitOwnAbsenceSchema = z.strictObject({
  startsOn: isoDate,
  endsOn: isoDate,
  kind: z.enum(['baixa_medica', 'falta_justificada', 'licenca']),
  notes: z.string().trim().max(300),
  attachmentName: z.string().trim().max(180).optional(),
  attachmentMime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']).optional(),
  attachmentBase64: z.string().max(2_100_000).optional(),
})

export const reviewAbsenceSchema = z.strictObject({
  absenceId: uuidSchema,
  decision: z.enum(['aprovada', 'recusada']),
  startsOn: isoDate,
  endsOn: isoDate,
  kind: absenceKindSchema,
  notes: z.string().trim().max(300),
  decisionNote: z.string().trim().max(300),
})

export const confirmMissedSchema = z.strictObject({
  staffId: uuidSchema,
  workDate: isoDate,
})

export const rectifyAttendanceSchema = z.strictObject({
  attendanceId: uuidSchema,
  clockInTime: clock,
  clockOutTime: clock.nullable(),
  endsNextDay: z.boolean(),
  breakMinutes: z.number().int().min(0).max(600),
  reason: z.string().trim().min(1).max(300),
})

export const recordAbsenceSchema = z.strictObject({
  staffId: uuidSchema,
  startsOn: isoDate,
  endsOn: isoDate,
  kind: absenceKindSchema,
  notes: z.string().trim().max(300),
})

export const decideOvertimeSchema = z.strictObject({
  overtimeId: uuidSchema,
  decision: z.enum(overtimeDecisions),
  approvedMinutes: z.number().int().min(0).nullable(),
  reason: z.string().trim().max(300),
})

export const closeTimesheetSchema = z.strictObject({
  refYear: z.number().int().min(2000).max(2100),
  refMonth: z.number().int().min(1).max(12),
})

export const confirmMissedBulkSchema = z.strictObject({
  items: z.array(confirmMissedSchema).min(1).max(200),
})

export const reopenTimesheetSchema = z.strictObject({
  refYear: z.number().int().min(2000).max(2100),
  refMonth: z.number().int().min(1).max(12),
  reason: z.string().trim().min(3).max(500),
  authorizerStaffId: uuidSchema,
  authorizerPassword: z.string().min(1).max(200),
})

export const adjustmentSchema = z.strictObject({
  staffId: uuidSchema,
  originalDate: isoDate,
  deltaMinutes: z.number().int().min(-1440).max(1440),
  kind: z.enum(adjustmentKinds),
  reason: z.string().trim().min(1).max(300),
})

export const tenantAttendanceSchema = z.strictObject({
  staffId: uuidSchema,
  workDate: isoDate,
  clockIn: z.string().min(1).nullable(),
  clockOut: z.string().min(1).nullable(),
  breakMinutes: z.number().int().min(0).max(600),
  source: z.enum(['portaria', 'ponto_kiosk']),
  originalClockIn: z.string().min(1).nullable().optional(),
  originalClockOut: z.string().min(1).nullable().optional(),
  manualReason: z.string().trim().max(300).nullable().optional(),
})

export const approveAttendanceSchema = z.strictObject({
  attendanceId: uuidSchema,
  note: z.string().trim().max(300).optional(),
})

export const staffAttendanceSheetLookupSchema = z.strictObject({
  staffId: uuidSchema,
  refYear: z.number().int().min(2000).max(2100).nullable(),
  refMonth: z.number().int().min(1).max(12).nullable(),
})

export type StaffMember = {
  id: string
  badgeCode: string
  fullName: string
  birthDate: string | null
  taxId: string | null
  socialSecurityId: string | null
  phone: string | null
  email: string | null
  jobTitle: string | null
  contractType: ContractType | null
  hiredOn: string
  terminatedOn: string | null
  terminationReason: string | null
  active: boolean
  defaultShift: ShiftCode | null
  dailyShiftMinutes: number
  vacationLeft: number
  vacationPrevious: number
  baseSalaryCents: number | null
  roleId: string
  roleName: string
  username: string | null
  /** sem login, temporária a aguardar troca, ou palavra-passe já definida */
  workAccess: boolean
  personalAccess: boolean
  loginState: 'sem_login' | 'temporaria' | 'definida'
  temporaryPasswordExpiresAt: string | null
  /** por definir (falta nascimento), por defeito a aguardar troca, ou próprio */
  pinState: 'por_definir' | 'por_defeito' | 'proprio'
  activeSessions: number
}

export type IssuedStaffAccess = {
  staffId: string
  fullName: string
  username: string
  /** Mostrada uma só vez a quem cria/libera; nunca se guarda em claro. */
  temporaryPassword: string
  expiresAt: string
}

export type StaffBoard = {
  staff: StaffMember[]
  roles: { id: string; name: string }[]
  salaryVisible: boolean
  issuedAccess?: IssuedStaffAccess | null
}

export type ScaleCellView = {
  staffId: string
  staffName: string
  workDate: string
  cellCode: CellCode
  rectified: boolean
}

export type ShiftSwapView = {
  id: string
  proposerId: string
  proposerName: string
  colleagueId: string
  colleagueName: string
  workDate: string
  status: SwapStatus
  proposerCell: CellCode | null
  colleagueCell: CellCode | null
  summary: string
}

export type HomeHeading = {
  name: string
  taxId: string | null
  logoUrl: string | null
}

export type ScaleBoard = {
  year: number
  month: number
  status: ScaleStatus
  publishedByName: string | null
  publishedAt: string | null
  periodStart: string
  periodEnd: string
  retroactiveDays: number
  closedDates: string[]
  home: HomeHeading | null
  staff: {
    id: string
    fullName: string
    active: boolean
    defaultShift: ShiftCode | null
    jobTitle: string | null
    roleName: string
    isCaregiver: boolean
  }[]
  cells: ScaleCellView[]
  swaps: ShiftSwapView[]
}

export type VacationView = {
  id: string
  staffId: string
  staffName: string
  startsOn: string
  endsOn: string
  businessDays: number
  status: VacationStatus
  decisionNote: string | null
}

export type VacationBoard = {
  requests: VacationView[]
  swaps: ShiftSwapView[]
  staff: { id: string; fullName: string; vacationLeft: number; vacationPrevious: number; active: boolean }[]
}

export type AbsenceStatus = (typeof absenceStatuses)[number]

export type AbsenceView = {
  id: string
  staffId: string
  staffName: string
  startsOn: string
  endsOn: string
  kind: AbsenceKind
  status: AbsenceStatus
  notes: string | null
  attachmentUrl: string | null
}

export type AttendanceView = {
  id: string
  staffId: string
  staffName: string
  workDate: string
  clockIn: string
  clockOut: string | null
  breakMinutes: number
  source: AttendanceSource
  editReason: string | null
  rectified: boolean
  originalClockIn: string | null
  originalClockOut: string | null
  approvalStatus: AttendanceApprovalStatus
  reviewedAt: string | null
}

export type StaffAttendanceSheetDay = {
  workDate: string
  weekdayLabel: string
  plannedCell: CellCode | null
  clockIn: string | null
  clockOut: string | null
  originalClockIn: string | null
  originalClockOut: string | null
  breakMinutes: number
  workedMinutes: number
  approvedOvertimeMinutes: number
  approvalStatus: AttendanceApprovalStatus | null
  observations: string | null
}

export type StaffAttendanceSheet = {
  home: HomeHeading | null
  staff: {
    id: string
    fullName: string
    badgeCode: string
    roleName: string
    jobTitle: string | null
    dailyShiftMinutes: number
  }
  refYear: number
  refMonth: number
  periodStart: string
  periodEnd: string
  cutoffDay: number
  closingStatus: ClosingStatus | null
  days: StaffAttendanceSheetDay[]
  totals: {
    daysWorked: number
    totalWorkedMinutes: number
    totalApprovedOvertimeMinutes: number
    vacationDays: number
    justifiedAbsenceDays: number
    unjustifiedAbsenceDays: number
  }
}

export type OvertimeView = {
  id: string
  staffId: string
  staffName: string
  workDate: string
  detectedMinutes: number
  approvedMinutes: number | null
  status: OvertimeStatus
  destination: 'payment' | 'hour_bank'
}

export type ClosingLineView = {
  staffId: string
  staffName: string
  daysWorked: number
  normalMinutes: number
  nightMinutes: number
  sundayHolidayMinutes: number
  approvedOvertimeMin: number
  vacationDays: number
  justifiedAbsenceDays: number
  unjustifiedAbsenceDays: number
  absenceDeductionCents: number | null
  estimatedCostCents: number | null
}

export type ClosingView = {
  refYear: number
  refMonth: number
  periodStart: string
  periodEnd: string
  status: ClosingStatus
  closedByName: string | null
  closedAt: string | null
  reopenedCount: number
  lastReopenedByName: string | null
  lastReopenedAt: string | null
  lastReopenReason: string | null
  lines: ClosingLineView[]
}

export type DivergenceView = {
  staffId: string
  staffName: string
  workDate: string
  detail: string
}

export type AttendanceBoard = {
  refYear: number
  refMonth: number
  periodStart: string
  periodEnd: string
  cutoffDay: number
  toleranceMin: number
  records: AttendanceView[]
  overtime: OvertimeView[]
  absences: AbsenceView[]
  closing: ClosingView | null
  closingPreview: ClosingLineView[]
  closingBlockers: string[]
  divergences: DivergenceView[]
  staff: { id: string; fullName: string; active: boolean }[]
  salaryVisible: boolean
  home: HomeHeading | null
}

export type DayScaleEntry = {
  staffId: string
  cellCode: CellCode
}

export type TenantAttendanceResult = {
  attendanceId: string
  overtimeMinutes: number
  scheduledCode: CellCode | null
  offSchedule: boolean
  pendingApproval: boolean
}

export const checkPinSchema = z.strictObject({
  staffId: uuidSchema,
  // PIN próprio (4 dígitos) ou por defeito da primeira entrada (MS1985).
  pin: z.string().trim().regex(/^(?:\d{4}|[A-Za-z]{2}\d{4})$/),
})

export const replaceDefaultPinSchema = z.strictObject({
  staffId: uuidSchema,
  pin: z.string().trim().regex(/^[A-Za-z]{2}\d{4}$/),
  newPin: z.string().regex(/^\d{4}$/),
  confirm: z.string().regex(/^\d{4}$/),
})

export const ownPinSchema = z.strictObject({
  pin: z.string().regex(/^\d{4}$/),
  confirm: z.string().regex(/^\d{4}$/),
})

export const ownDeskSchema = z.strictObject({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
})

export const ownVacationSchema = z.strictObject({
  startsOn: isoDate,
  endsOn: isoDate,
})

export const ownProposeSwapSchema = z.strictObject({
  colleagueId: uuidSchema,
  workDate: isoDate,
})

export type PdaCaregiver = {
  id: string
  fullName: string
  badgeCode: string
  pinDefined: boolean
  /** true quando ainda é o PIN por defeito: primeira entrada obriga a trocar */
  pinMustChange: boolean
  lockedUntil: string | null
}

export type PinCheck =
  | { ok: true; mustChangePin: boolean }
  | {
      ok: false
      lockedUntil: string | null
      reason: 'locked' | 'missing' | 'rejected' | 'must_change'
    }

export type OwnShift = {
  workDate: string
  cellCode: string
}

export type OwnVacation = {
  startsOn: string
  endsOn: string
  businessDays: number
  status: VacationStatus
}

export type OwnAttendance = {
  workDate: string
  clockIn: string
  clockOut: string | null
  source: string
}

export type OwnAbsence = {
  startsOn: string
  endsOn: string
  kind: AbsenceKind
  status: AbsenceStatus
}

export type OwnHoliday = {
  date: string
  name: string
}

export type OwnDesk = {
  staffId: string
  year: number
  month: number
  vacationLeft: number
  vacationPrevious: number
  pinDefined: boolean
  pinMustChange: boolean
  shifts: OwnShift[]
  vacations: OwnVacation[]
  swaps: ShiftSwapView[]
  colleagues: { id: string; fullName: string }[]
  attendance: OwnAttendance[]
  absences: OwnAbsence[]
  extraDates: string[]
  holidays: OwnHoliday[]
}
