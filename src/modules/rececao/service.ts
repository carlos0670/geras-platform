import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { isTransaction, withTransaction, type Transaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { listResidentsForTenant, readResidentFileForTenant, type ResidentFile } from '../clinica/service.ts'
import { listStaffForTenant, readDayScaleForTenant, recordAttendanceForTenant, type TenantAttendanceResult } from '../rh/service.ts'
import {
  findOpenGateForPerson,
  findOpenGateForVisit,
  insertFamilyMessage,
  insertGatePass,
  insertInvoiceOutbox,
  insertVisit,
  insertWhatsappOutbox,
  listGateRows,
  listMessageRows,
  listVisitRows,
  lockGate,
  lockVisit,
  markGateClosed,
  markGateOpen,
  readGateRow,
  setVisitStatus,
  type GateRow,
  type MessageRow,
  type VisitRow,
} from './repo.ts'
import {
  assertIsoDate,
  assertVisitTransition,
  blankToNull,
  currentLisbonTime,
  lisbonWallToUtc,
  parseLisbonLocal,
  todayLisbon,
} from './rules.ts'
import {
  closeGateSchema,
  messageChannelSchema,
  messageDirectionSchema,
  openResidentGateSchema,
  openStaffGateSchema,
  openVisitGateSchema,
  personKindSchema,
  registerWalkInSchema,
  requestVisitSchema,
  sendFamilyMessageSchema,
  visitDecisionSchema,
  visitKindSchema,
  visitStatusSchema,
  type DirectoryPerson,
  type FamilyBoard,
  type FamilyThread,
  type GateBoard,
  type GateLine,
  type GateStaffMember,
  type MessageChannel,
  type MessageDirection,
  type PersonKind,
  type ScheduleShiftCode,
  type VisitBoard,
  type VisitKind,
  type VisitLine,
  type VisitStatus,
  type WaitingVisit,
} from './schemas.ts'

type FamilyMember = ResidentFile['families'][number]
const WORK_SCHEDULE_CODES = new Set<ScheduleShiftCode>(['M', 'T', 'N', 'D', 'G'])

function offScheduleReason(code: ScheduleShiftCode | null): string {
  if (code === 'DSR' || code === 'DSC') return 'Folga'
  if (code === 'FER') return 'Férias'
  if (code === 'AUS') return 'Ausência'
  return 'Sem escala'
}

function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

async function authorize(token: string | null, permission: Permission) {
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: 'work', permission })
}

function rethrow(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23505') throw new HttpError(400, 'já existe um registo igual')
    if (code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

function iso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'dados inválidos')
  return date.toISOString()
}

function asStatus(value: string): VisitStatus {
  const parsed = visitStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asKind(value: string): VisitKind {
  const parsed = visitKindSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asPersonKind(value: string): PersonKind {
  const parsed = personKindSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asDirection(value: string): MessageDirection {
  const parsed = messageDirectionSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asChannel(value: string): MessageChannel {
  const parsed = messageChannelSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function presentResidents(residents: ResidentFile[]): ResidentFile[] {
  return residents.filter((resident) => resident.status === 'ativo' || resident.status === 'internado')
}

async function requireResident(facilityId: string, residentId: string): Promise<ResidentFile> {
  const file = await readResidentFileForTenant({ facilityId }, residentId)
  if (!file || (file.status !== 'ativo' && file.status !== 'internado')) throw new HttpError(400, 'utente não encontrado')
  return file
}

function requireFamily(file: ResidentFile, familyId: string | null): FamilyMember | null {
  if (!familyId) return null
  const family = file.families.find((item) => item.id === familyId)
  if (!family) throw new HttpError(400, 'familiar não encontrado')
  return family
}

function toGateLine(row: GateRow): GateLine {
  return {
    id: row.id,
    personKind: asPersonKind(row.person_kind),
    personId: row.person_id,
    personName: row.person_name,
    passDay: row.pass_day.slice(0, 10),
    openedAt: iso(row.opened_at),
    closedAt: row.closed_at ? iso(row.closed_at) : null,
    note: row.note,
  }
}

function toVisitLine(row: VisitRow, residentName: string, familyName: string | null): VisitLine {
  return {
    id: row.id,
    visitorName: row.visitor_name,
    residentName,
    familyName,
    kind: asKind(row.kind),
    scheduledAt: iso(row.scheduled_at),
    status: asStatus(row.status),
    notes: row.notes,
  }
}

async function loadGate(facilityId: string, day = todayLisbon(), warning: string | null = null): Promise<GateBoard> {
  // ADR-0002: a folha usa o lar do contexto e nomes vindos dos serviços públicos.
  const [passes, visits, staffBoard, residentBoard, dayScale] = await Promise.all([
    listGateRows(facilityId, day),
    listVisitRows(facilityId),
    listStaffForTenant({ facilityId }),
    listResidentsForTenant({ facilityId }),
    readDayScaleForTenant({ facilityId }, day),
  ])
  const scaleByStaff = new Map(dayScale.map((entry) => [entry.staffId, entry.cellCode]))
  const residentName = new Map(residentBoard.residents.map((resident) => [resident.id, resident.fullName]))
  const staff: GateStaffMember[] = staffBoard.staff
    .filter((member) => member.active)
    .map((member) => {
      const scheduleCode = scaleByStaff.get(member.id) ?? null
      return {
        id: member.id,
        name: member.fullName,
        detail: member.badgeCode,
        roleLabel: member.jobTitle?.trim() || member.roleName,
        scheduleCode,
        scheduledToWork: scheduleCode !== null && WORK_SCHEDULE_CODES.has(scheduleCode),
      }
    })
  const residents: DirectoryPerson[] = presentResidents(residentBoard.residents).map((resident) => ({
    id: resident.id,
    name: resident.fullName,
    detail: resident.roomLabel,
  }))
  const waiting: WaitingVisit[] = visits
    .filter((visit) => visit.status === 'aprovado')
    .map((visit) => ({
      id: visit.id,
      visitorName: visit.visitor_name,
      residentName: residentName.get(visit.resident_id) ?? 'Utente',
      scheduledAt: iso(visit.scheduled_at),
      kind: asKind(visit.kind),
    }))
  return { day, passes: passes.map(toGateLine), staff, residents, waiting, warning }
}

async function loadVisits(facilityId: string): Promise<VisitBoard> {
  const [visits, residentBoard] = await Promise.all([listVisitRows(facilityId), listResidentsForTenant({ facilityId })])
  const residentName = new Map(residentBoard.residents.map((resident) => [resident.id, resident.fullName]))
  const familyName = new Map(
    residentBoard.residents.flatMap((resident) => resident.families.map((family) => [family.id, family.fullName] as const)),
  )
  return {
    visits: visits.map((visit) =>
      toVisitLine(visit, residentName.get(visit.resident_id) ?? 'Utente', visit.family_id ? (familyName.get(visit.family_id) ?? null) : null),
    ),
    residents: presentResidents(residentBoard.residents).map((resident) => ({
      id: resident.id,
      name: resident.fullName,
      families: resident.families.map((family) => ({ id: family.id, name: family.fullName, relation: family.relation })),
    })),
  }
}

function threads(residents: ResidentFile[], messages: MessageRow[]): FamilyThread[] {
  const byFamily = new Map<string, MessageRow[]>()
  for (const message of messages) {
    const list = byFamily.get(message.family_id) ?? []
    list.push(message)
    byFamily.set(message.family_id, list)
  }
  return presentResidents(residents).flatMap((resident) =>
    resident.families.map((family) => ({
      id: family.id,
      name: family.fullName,
      relation: family.relation,
      phone: family.phone,
      residentName: resident.fullName,
      residentStatus: resident.status === 'internado' ? 'internado' as const : 'ativo' as const,
      messages: (byFamily.get(family.id) ?? []).map((message) => ({
        id: message.id,
        direction: asDirection(message.direction),
        channel: asChannel(message.channel),
        body: message.body,
        createdAt: iso(message.created_at),
      })),
    })),
  )
}

async function loadFamilies(facilityId: string): Promise<FamilyBoard> {
  const [residentBoard, messages] = await Promise.all([
    listResidentsForTenant({ facilityId }),
    listMessageRows(facilityId),
  ])
  return { families: threads(residentBoard.residents, messages) }
}

async function punch(
  ctx: TenantContext & { actorStaffId: string },
  input: {
    staffId: string
    workDate: string
    clockIn: string | null
    clockOut: string | null
    originalClockIn?: string | null
    originalClockOut?: string | null
    manualReason?: string | null
  },
): Promise<TenantAttendanceResult> {
  return recordAttendanceForTenant(ctx, {
    staffId: input.staffId,
    workDate: input.workDate,
    clockIn: input.clockIn,
    clockOut: input.clockOut,
    breakMinutes: 0,
    source: 'portaria',
    ...(input.originalClockIn !== undefined ? { originalClockIn: input.originalClockIn } : {}),
    ...(input.originalClockOut !== undefined ? { originalClockOut: input.originalClockOut } : {}),
    ...(input.manualReason !== undefined ? { manualReason: input.manualReason } : {}),
  })
}

export async function readGate(token: string | null, day?: string): Promise<GateBoard> {
  const principal = await authorize(token, 'rececao.portaria.manage')
  const passDay = day === undefined ? todayLisbon() : assertIsoDate(day)
  return loadGate(principal.facilityId, passDay)
}

export async function openStaffGate(token: string | null, input: unknown): Promise<GateBoard> {
  const principal = await authorize(token, 'rececao.portaria.manage')
  const data = parseInput(openStaffGateSchema, input)
  const facilityId = requireFacilityId({ facilityId: principal.facilityId })
  const directory = await listStaffForTenant({ facilityId })
  const staff = directory.staff.find((member) => member.id === data.staffId && member.active)
  if (!staff) throw new HttpError(400, 'colaborador não encontrado')
  if (await findOpenGateForPerson(facilityId, 'staff', staff.id)) throw new HttpError(400, 'já existe uma passagem em aberto')
  const now = new Date()
  const day = todayLisbon(now)
  const nowTime = currentLisbonTime(now)
  const isManual = Boolean(data.manualTime && data.manualTime !== nowTime)
  const manualReason = data.manualReason?.trim() ?? ''
  if (isManual && !manualReason) {
    throw new HttpError(400, 'indique a justificação para a hora manual')
  }
  const effectiveIn = isManual ? lisbonWallToUtc(day, data.manualTime!).toISOString() : now.toISOString()
  const noteParts = [blankToNull(data.note), isManual ? `Hora manual (${data.manualTime}): ${manualReason}` : null].filter(Boolean)
  const combinedNote = noteParts.length > 0 ? noteParts.join(' · ') : null
  const ctx = { facilityId, actorStaffId: principal.staffId }
  let attendance: TenantAttendanceResult
  try {
    // ADR-0001 §3: o ponto de portaria só corre depois da permissão da receção.
    attendance = await punch(ctx, {
      staffId: staff.id,
      workDate: day,
      clockIn: effectiveIn,
      clockOut: null,
      originalClockIn: isManual ? now.toISOString() : null,
      manualReason: isManual ? manualReason : null,
    })
  } catch (error) {
    rethrow(error)
  }
  try {
    await withTransaction(async (tx) => {
      const id = await insertGatePass(tx, facilityId, {
        passDay: day,
        personKind: 'staff',
        personId: staff.id,
        personName: staff.fullName,
        visitId: null,
        note: combinedNote,
        recordedBy: principal.staffId,
        openedAt: effectiveIn,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'gate.open',
        entityType: 'gate_pass',
        entityId: id,
        reason: isManual ? manualReason : null,
        after: {
          personKind: 'staff',
          personName: staff.fullName,
          workDate: day,
          offSchedule: attendance.offSchedule,
          scheduledCode: attendance.scheduledCode,
          manualTime: isManual ? data.manualTime : null,
          pendingApproval: attendance.pendingApproval,
        },
      })
    })
  } catch (error) {
    try {
      await punch(ctx, { staffId: staff.id, workDate: day, clockIn: null, clockOut: new Date(Date.now() + 1000).toISOString() })
    } catch {
      // A saída compensatória fica no RH se a passagem não chegou a gravar.
    }
    rethrow(error)
  }
  const warnings: string[] = []
  if (attendance.offSchedule) {
    warnings.push(`${staff.fullName} entrou fora da escala (${offScheduleReason(attendance.scheduledCode)}) — aviso gerado para o RH.`)
  }
  if (attendance.pendingApproval) {
    warnings.push(`Hora manual registada para ${staff.fullName} — pendente de aprovação do RH.`)
  }
  return loadGate(facilityId, day, warnings.length > 0 ? warnings.join(' ') : null)
}

export async function openResidentGate(token: string | null, input: unknown): Promise<GateBoard> {
  const principal = await authorize(token, 'rececao.portaria.manage')
  const data = parseInput(openResidentGateSchema, input)
  const facilityId = principal.facilityId
  const resident = await requireResident(facilityId, data.residentId)
  if (await findOpenGateForPerson(facilityId, 'resident', resident.id)) throw new HttpError(400, 'já existe uma passagem em aberto')
  const day = todayLisbon()
  const note = blankToNull(data.note)
  try {
    await withTransaction(async (tx) => {
      const visitId = await insertVisit(tx, facilityId, {
        residentId: resident.id,
        familyId: null,
        visitorName: resident.fullName,
        kind: 'saida',
        scheduledAt: new Date().toISOString(),
        status: 'entrou',
        notes: note,
        decidedBy: principal.staffId,
      })
      const passId = await insertGatePass(tx, facilityId, {
        passDay: day,
        personKind: 'resident',
        personId: resident.id,
        personName: resident.fullName,
        visitId,
        note,
        recordedBy: principal.staffId,
      })
      // ADR-0002: a saída do utente e a passagem nascem no mesmo lar.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'gate.open',
        entityType: 'gate_pass',
        entityId: passId,
        after: { personKind: 'resident', personName: resident.fullName, visitId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadGate(facilityId)
}

export async function openVisitGate(token: string | null, input: unknown): Promise<GateBoard> {
  const principal = await authorize(token, 'rececao.portaria.manage')
  const data = parseInput(openVisitGateSchema, input)
  const facilityId = principal.facilityId
  if (await findOpenGateForVisit(facilityId, data.visitId)) throw new HttpError(400, 'já existe uma passagem em aberto')
  const day = todayLisbon()
  const note = blankToNull(data.note)
  try {
    await withTransaction(async (tx) => {
      const visit = await lockVisit(tx, facilityId, data.visitId)
      if (!visit) throw new HttpError(400, 'visita não encontrada')
      const from = asStatus(visit.status)
      assertVisitTransition(from, 'entrou')
      await setVisitStatus(tx, facilityId, visit.id, 'entrou', principal.staffId)
      const personKind = visit.family_id ? 'family' : 'visitor'
      const passId = await insertGatePass(tx, facilityId, {
        passDay: day,
        personKind,
        personId: visit.family_id,
        personName: visit.visitor_name,
        visitId: visit.id,
        note,
        recordedBy: principal.staffId,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'gate.open',
        entityType: 'gate_pass',
        entityId: passId,
        before: { status: from },
        after: { status: 'entrou', personKind, personName: visit.visitor_name, visitId: visit.id },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadGate(facilityId)
}

export async function closeGate(token: string | null, input: unknown): Promise<GateBoard> {
  const principal = await authorize(token, 'rececao.portaria.manage')
  const data = parseInput(closeGateSchema, input)
  const facilityId = principal.facilityId
  const current = await readGateRow(facilityId, data.passId)
  if (!current || current.closed_at) throw new HttpError(400, 'passagem não encontrada')
  const staffId = current.person_kind === 'staff' ? current.person_id : null
  if (current.person_kind === 'staff' && !staffId) throw new HttpError(400, 'colaborador não encontrado')
  const now = new Date()
  const nowTime = currentLisbonTime(now)
  const isManual = Boolean(staffId && data.manualTime && data.manualTime !== nowTime)
  const manualReason = data.manualReason?.trim() ?? ''
  if (isManual && !manualReason) {
    throw new HttpError(400, 'indique a justificação para a hora manual')
  }
  const closeDay = todayLisbon(now) > current.pass_day.slice(0, 10) ? todayLisbon(now) : current.pass_day.slice(0, 10)
  const effectiveOutDate = isManual ? lisbonWallToUtc(closeDay, data.manualTime!) : now
  if (isManual && effectiveOutDate.getTime() <= current.opened_at.getTime()) {
    throw new HttpError(400, 'a saída tem de ser depois da entrada')
  }
  const effectiveOut = effectiveOutDate.toISOString()
  const mergedNote = isManual
    ? (current.note?.trim() ? `${current.note.trim()} · Saída manual (${data.manualTime}): ${manualReason}` : `Saída manual (${data.manualTime}): ${manualReason}`)
    : null
  let visitId: string | null = null
  let changedVisit = false
  try {
    await withTransaction(async (tx) => {
      const locked = await lockGate(tx, facilityId, data.passId)
      if (!locked || locked.closed_at) throw new HttpError(400, 'passagem não encontrada')
      const closed = await markGateClosed(tx, facilityId, data.passId, {
        closedAt: effectiveOut,
        note: mergedNote,
      })
      if (!closed) throw new HttpError(400, 'passagem não encontrada')
      visitId = locked.visit_id
      if (locked.visit_id) {
        const visit = await lockVisit(tx, facilityId, locked.visit_id)
        if (visit && asStatus(visit.status) === 'entrou') {
          assertVisitTransition('entrou', 'saiu')
          await setVisitStatus(tx, facilityId, visit.id, 'saiu', principal.staffId)
          changedVisit = true
        }
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'gate.close',
        entityType: 'gate_pass',
        entityId: data.passId,
        reason: isManual ? manualReason : null,
        after: {
          personName: locked.person_name,
          visitId: locked.visit_id,
          status: changedVisit ? 'saiu' : null,
          manualTime: isManual ? data.manualTime : null,
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  let warning: string | null = null
  if (staffId) {
    try {
      const result = await punch(
        { facilityId, actorStaffId: principal.staffId },
        {
          staffId,
          workDate: current.pass_day.slice(0, 10),
          clockIn: null,
          clockOut: effectiveOut,
          originalClockOut: isManual ? now.toISOString() : null,
          manualReason: isManual ? manualReason : null,
        },
      )
      if (result.pendingApproval) {
        warning = `Saída manual registada para ${current.person_name} — pendente de aprovação do RH.`
      }
    } catch (error) {
      try {
        await withTransaction(async (tx) => {
          await markGateOpen(tx, facilityId, data.passId)
          if (changedVisit && visitId) await setVisitStatus(tx, facilityId, visitId, 'entrou', principal.staffId)
          await writeAudit(tx, {
            facilityId,
            actorStaffId: principal.staffId,
            action: 'gate.reopen',
            entityType: 'gate_pass',
            entityId: data.passId,
            reason: 'o ponto não fechou',
          })
        })
      } catch {
        // A passagem mantém-se fechada se a compensação falhar; o erro do ponto segue.
      }
      if (!isManual && error instanceof HttpError && error.message === 'a saída tem de ser depois da entrada') {
        throw new HttpError(400, 'a saída só fecha um minuto depois da entrada')
      }
      rethrow(error)
    }
  }
  return loadGate(facilityId, undefined, warning)
}

export async function readVisits(token: string | null): Promise<VisitBoard> {
  const principal = await authorize(token, 'rececao.visit.view')
  return loadVisits(principal.facilityId)
}

export async function requestVisit(token: string | null, input: unknown): Promise<VisitBoard> {
  const principal = await authorize(token, 'rececao.visit.manage')
  const data = parseInput(requestVisitSchema, input)
  const facilityId = principal.facilityId
  const resident = await requireResident(facilityId, data.residentId)
  requireFamily(resident, data.familyId)
  const scheduledAt = parseLisbonLocal(data.scheduledAt)
  try {
    await withTransaction(async (tx) => {
      const id = await insertVisit(tx, facilityId, {
        residentId: resident.id,
        familyId: data.familyId,
        visitorName: data.visitorName.trim(),
        kind: data.kind,
        scheduledAt,
        status: 'pedido',
        notes: blankToNull(data.notes),
        decidedBy: null,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'visit.request',
        entityType: 'visit',
        entityId: id,
        after: { visitorName: data.visitorName.trim(), kind: data.kind, status: 'pedido', scheduledAt },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVisits(facilityId)
}

async function decideVisit(
  token: string | null,
  input: unknown,
  to: 'aprovado' | 'recusado' | 'cancelado',
  action: string,
): Promise<VisitBoard> {
  const principal = await authorize(token, 'rececao.visit.manage')
  const data = parseInput(visitDecisionSchema, input)
  const facilityId = principal.facilityId
  try {
    await withTransaction(async (tx) => {
      const visit = await lockVisit(tx, facilityId, data.visitId)
      if (!visit) throw new HttpError(400, 'visita não encontrada')
      const from = asStatus(visit.status)
      assertVisitTransition(from, to)
      await setVisitStatus(tx, facilityId, visit.id, to, principal.staffId)
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action,
        entityType: 'visit',
        entityId: visit.id,
        before: { status: from },
        after: { status: to, visitorName: visit.visitor_name },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVisits(facilityId)
}

export async function approveVisit(token: string | null, input: unknown): Promise<VisitBoard> {
  return decideVisit(token, input, 'aprovado', 'visit.approve')
}

export async function refuseVisit(token: string | null, input: unknown): Promise<VisitBoard> {
  return decideVisit(token, input, 'recusado', 'visit.refuse')
}

export async function cancelVisit(token: string | null, input: unknown): Promise<VisitBoard> {
  return decideVisit(token, input, 'cancelado', 'visit.cancel')
}

export async function registerWalkIn(token: string | null, input: unknown): Promise<VisitBoard> {
  const principal = await authorize(token, 'rececao.visit.manage')
  const data = parseInput(registerWalkInSchema, input)
  const facilityId = principal.facilityId
  const resident = await requireResident(facilityId, data.residentId)
  const family = requireFamily(resident, data.familyId)
  const day = todayLisbon()
  const note = blankToNull(data.note)
  try {
    await withTransaction(async (tx) => {
      const visitId = await insertVisit(tx, facilityId, {
        residentId: resident.id,
        familyId: family?.id ?? null,
        visitorName: data.visitorName.trim(),
        kind: 'walk_in',
        scheduledAt: new Date().toISOString(),
        status: 'entrou',
        notes: note,
        decidedBy: principal.staffId,
      })
      const passId = await insertGatePass(tx, facilityId, {
        passDay: day,
        personKind: family ? 'family' : 'visitor',
        personId: family?.id ?? null,
        personName: data.visitorName.trim(),
        visitId,
        note,
        recordedBy: principal.staffId,
      })
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'visit.walk_in',
        entityType: 'visit',
        entityId: visitId,
        after: { visitorName: data.visitorName.trim(), status: 'entrou', passId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadVisits(facilityId)
}

export async function readFamilyChannel(token: string | null): Promise<FamilyBoard> {
  const principal = await authorize(token, 'rececao.family.communicate')
  return loadFamilies(principal.facilityId)
}

export async function sendFamilyMessage(token: string | null, input: unknown): Promise<FamilyBoard> {
  const principal = await authorize(token, 'rececao.family.communicate')
  const data = parseInput(sendFamilyMessageSchema, input)
  const facilityId = principal.facilityId
  const residentBoard = await listResidentsForTenant({ facilityId })
  const match = presentResidents(residentBoard.residents)
    .flatMap((resident) => resident.families.map((family) => ({ family, resident })))
    .find((item) => item.family.id === data.familyId)
  if (!match) throw new HttpError(400, 'familiar não encontrado')
  if (data.channel === 'whatsapp' && !match.family.phone) throw new HttpError(400, 'o familiar não tem telefone')
  const phone = match.family.phone
  try {
    await withTransaction(async (tx) => {
      const messageId = await insertFamilyMessage(tx, facilityId, {
        familyId: match.family.id,
        channel: data.channel,
        body: data.body.trim(),
        sentBy: principal.staffId,
      })
      let outboxId: string | null = null
      if (data.channel === 'whatsapp' && phone) {
        outboxId = await insertWhatsappOutbox(tx, facilityId, { phone, body: data.body.trim() })
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: data.purpose === 'relatorio' ? 'family.report' : 'family.message',
        entityType: 'family_message',
        entityId: messageId,
        after: { channel: data.channel, purpose: data.purpose, outboxId },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadFamilies(facilityId)
}

export async function enqueueInvoiceNotice(
  tx: Transaction,
  ctx: TenantContext,
  input: { phone: string; body: string },
): Promise<string> {
  // ADR-0003: o financeiro valida financeiro.whatsapp.notify antes de chamar.
  // ADR-0002: a caixa de saída fica no lar do contexto.
  if (!isTransaction(tx)) throw new Error('enqueueInvoiceNotice exige uma transação já aberta')
  const facilityId = requireFacilityId(ctx)
  const phone = input.phone.trim()
  const body = input.body.trim()
  if (!phone || !body) throw new HttpError(400, 'dados inválidos')
  return insertInvoiceOutbox(tx, facilityId, { phone, body })
}

export type { FamilyBoard, GateBoard, VisitBoard }
