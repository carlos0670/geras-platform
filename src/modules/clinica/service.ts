import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { readClinicalReference, type ClinicalReference } from '../gestao/service.ts'
import { formatResidentSafeLabel } from '../tickets/rules.ts'
import { createCoordinationTicketForTenant } from '../tickets/service.ts'
import {
  addendumSchema,
  alertLevelSchema,
  alertStatusSchema,
  fieldCareSchema,
  handoverLookupSchema,
  handoverStatusSchema,
  medActionSchema,
  medStatusSchema,
  noteIdSchema,
  noteStatusSchema,
  prescribeMedSchema,
  recordVitalsSchema,
  residentStatusSchema,
  resolveAlertSchema,
  saveHandoverSchema,
  saveNoteSchema,
  saveResidentSchema,
  setWatchSchema,
  stayRegimeSchema,
  type AlertBoard,
  type AlertLine,
  type FamilyMember,
  type FieldCareResult,
  type HandoverView,
  type LodgingOption,
  type MedHistoryLine,
  type MedLine,
  type NoteLine,
  type NursingBoard,
  type ResidentBoard,
  type ResidentFile,
  type ResidentStatus,
  type StayRegime,
  type TypeOption,
  type VitalLine,
} from './schemas.ts'
import {
  addendumAllowed,
  alertFromFindings,
  assertActiveEpisode,
  assertAlertTransition,
  assertAssignableRoom,
  assertDischarge,
  assertIsoDate,
  assertMedPending,
  assertNoteBody,
  assertNoteTransition,
  assertSingleFinancialResponsible,
  assertVacancy,
  assertVitalReading,
  blankToNull,
  findCriticalKeyword,
  handoverDraft,
  noteIsMutable,
  shiftBounds,
  vitalFindings,
  vitalSummary,
  type VitalLimits,
  type VitalReading,
} from './rules.ts'
import {
  approveHandoverRow,
  clearFinancialFlags,
  countActiveResidentsByRoom as countResidentsByRoom,
  deleteActiveMed,
  deleteFamiliesExcept,
  insertAddendum,
  insertAlert,
  insertCareEvent,
  insertFamily,
  insertHandoverDraft,
  insertMed,
  insertMedHistory,
  insertNote,
  insertResident,
  listAddendumRows,
  listAlertRows,
  listCareInWindow,
  listFamilyRows,
  listHistoryRows,
  listMedRows,
  listNoteRows,
  listRecentVitals,
  listResidentRows,
  lockAlert,
  lockFamilyRows,
  lockHandover,
  lockMed,
  lockNote,
  lockOccupantIds,
  lockResident,
  markNote,
  readHandover,
  setWatchFlag,
  updateAlertStatus,
  updateFamily,
  updateHandoverDraft,
  updateMedStatus,
  updateNoteDraft,
  updateResident,
  type CareRow,
  type FamilyRow,
  type FamilyWrite,
  type ResidentRow,
  type ResidentWrite,
} from './repo.ts'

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

function asStay(value: string): StayRegime {
  const parsed = stayRegimeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asResidentStatus(value: string): ResidentStatus {
  const parsed = residentStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function limitsOf(reference: ClinicalReference): VitalLimits {
  return {
    sysHigh: reference.vitalSysHigh,
    sysLow: reference.vitalSysLow,
    diaHigh: reference.vitalDiaHigh,
    glucoseHigh: reference.vitalGlucoseHigh,
    glucoseLow: reference.vitalGlucoseLow,
    tempHighTenths: reference.vitalTempHighTenths,
  }
}

function roomLabel(reference: ClinicalReference, roomId: string | null): string {
  if (!roomId) return 'Sem quarto'
  const room = reference.rooms.find((item) => item.id === roomId)
  if (!room) return 'Quarto'
  return `${room.floorName} · ${room.code}`
}

function typeName(reference: ClinicalReference, typeId: string | null): string {
  if (!typeId) return 'Sem tipo'
  return reference.residentTypes.find((item) => item.id === typeId)?.name ?? 'Sem tipo'
}

function iso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'dados inválidos')
  return date.toISOString()
}

function wholeOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  return null
}

function readingFromPayload(value: unknown): VitalReading {
  if (!value || typeof value !== 'object') return { sys: null, dia: null, glucose: null, tempTenths: null }
  const record = value as Record<string, unknown>
  return {
    sys: wholeOrNull(record.sys),
    dia: wholeOrNull(record.dia),
    glucose: wholeOrNull(record.glucose),
    tempTenths: wholeOrNull(record.tempTenths),
  }
}

function toFamily(row: FamilyRow): FamilyMember {
  return {
    id: row.id,
    fullName: row.full_name,
    relation: row.relation,
    phone: row.phone,
    email: row.email,
    taxId: row.tax_id,
    billingAddress: row.billing_address,
    financialResponsible: row.is_financial_responsible === true,
  }
}

function toFile(row: ResidentRow, families: FamilyMember[], reference: ClinicalReference): ResidentFile {
  const responsible = families.find((family) => family.financialResponsible)
  return {
    id: row.id,
    fullName: row.full_name,
    title: row.title,
    status: asResidentStatus(row.status),
    watch: row.watch_flag === true,
    stayRegime: asStay(row.stay_regime),
    roomId: row.room_id,
    roomLabel: roomLabel(reference, row.room_id),
    residentTypeId: row.resident_type_id,
    typeName: typeName(reference, row.resident_type_id),
    admittedOn: row.admitted_on,
    dischargedOn: row.discharged_on,
    birthDate: row.birth_date,
    taxId: row.tax_id,
    healthNumber: row.health_number,
    idDocument: row.id_document,
    notes: row.notes,
    financialResponsible: responsible?.fullName ?? null,
    families,
  }
}

function lodgingOptions(reference: ClinicalReference, usedRoomIds: ReadonlySet<string>): LodgingOption[] {
  return reference.rooms
    .filter((room) => room.allowsResidents && (usedRoomIds.has(room.id) || (room.status !== 'inativo' && room.status !== 'em_manutencao')))
    .map((room) => ({
      id: room.id,
      label: `${room.floorName} · ${room.code} · ${room.roomTypeName}`,
    }))
}

function typeOptions(reference: ClinicalReference, usedTypeIds: ReadonlySet<string>): TypeOption[] {
  return reference.residentTypes
    .filter((type) => type.active || usedTypeIds.has(type.id))
    .map((type) => ({ id: type.id, name: type.name }))
}

async function loadBoard(facilityId: string): Promise<ResidentBoard> {
  const [rows, familyRows, reference] = await Promise.all([
    listResidentRows(facilityId),
    listFamilyRows(facilityId),
    readClinicalReference({ facilityId }),
  ])
  const byResident = new Map<string, FamilyMember[]>()
  for (const row of familyRows) {
    const list = byResident.get(row.resident_id) ?? []
    list.push(toFamily(row))
    byResident.set(row.resident_id, list)
  }
  const residents = rows.map((row) => toFile(row, byResident.get(row.id) ?? [], reference))
  const usedRooms = new Set(rows.flatMap((row) => (row.room_id ? [row.room_id] : [])))
  const usedTypes = new Set(rows.flatMap((row) => (row.resident_type_id ? [row.resident_type_id] : [])))
  return {
    residents,
    rooms: lodgingOptions(reference, usedRooms),
    residentTypes: typeOptions(reference, usedTypes),
  }
}

export async function listResidentsForTenant(ctx: TenantContext): Promise<ResidentBoard> {
  // ADR-0002: a ficha pública usa só o facilityId do contexto.
  return loadBoard(requireFacilityId(ctx))
}

export async function countActiveResidentsByRoom(ctx: TenantContext): Promise<Record<string, number>> {
  // ADR-0001: só a contagem por quarto. Sem nomes nem ficha clínica.
  // ADR-0002: o facility_id sai do contexto, nunca de um identificador no corpo.
  const rows = await countResidentsByRoom(requireFacilityId(ctx))
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const total = Number(row.total)
    if (!row.room_id || !Number.isSafeInteger(total) || total <= 0) continue
    counts[row.room_id] = total
  }
  return counts
}

export async function readResidentFileForTenant(ctx: TenantContext, residentId: string): Promise<ResidentFile | null> {
  const board = await listResidentsForTenant(ctx)
  return board.residents.find((resident) => resident.id === residentId) ?? null
}

// ADR-0009: contrato público neutro para tickets (Pronome + Último Nome + Quarto, sem ficha clínica).
export async function readResidentTicketLabelForTenant(
  ctx: TenantContext,
  residentId: string,
): Promise<{ safe_label: string; room_code: string | null } | null> {
  const facilityId = requireFacilityId(ctx)
  const [board, reference] = await Promise.all([loadBoard(facilityId), readClinicalReference({ facilityId })])
  const resident = board.residents.find((item) => item.id === residentId)
  if (!resident) return null
  const room = reference.rooms.find((item) => item.id === resident.roomId)
  return {
    safe_label: formatResidentSafeLabel(resident.title, resident.fullName),
    room_code: room?.code ?? null,
  }
}

export async function listResidents(token: string | null): Promise<ResidentBoard> {
  const principal = await authorize(token, 'clinica.resident.view')
  return listResidentsForTenant({ facilityId: principal.facilityId })
}

function residentWrite(input: {
  roomId: string | null
  stayRegime: StayRegime
  residentTypeId: string
  title: string
  fullName: string
  birthDate: string
  taxId: string
  healthNumber: string
  idDocument: string
  admittedOn: string
  dischargedOn: string | null
  status: ResidentStatus
  notes: string
}): ResidentWrite {
  const birthDate = blankToNull(input.birthDate)
  return {
    roomId: input.roomId,
    stayRegime: input.stayRegime,
    residentTypeId: input.residentTypeId,
    title: blankToNull(input.title),
    fullName: input.fullName,
    birthDate: birthDate ? assertIsoDate(birthDate) : null,
    taxId: blankToNull(input.taxId),
    healthNumber: blankToNull(input.healthNumber),
    idDocument: blankToNull(input.idDocument),
    admittedOn: assertIsoDate(input.admittedOn),
    dischargedOn: input.dischargedOn,
    status: input.status,
    notes: blankToNull(input.notes),
  }
}

function familyWrite(input: {
  fullName: string
  relation: string
  phone: string
  email: string
  taxId: string
  billingAddress: string
  financialResponsible: boolean
}): FamilyWrite {
  return {
    fullName: input.fullName,
    relation: input.relation,
    phone: blankToNull(input.phone),
    email: blankToNull(input.email),
    taxId: blankToNull(input.taxId),
    billingAddress: blankToNull(input.billingAddress),
    financialResponsible: input.financialResponsible,
  }
}

async function syncFamilies(
  tx: Parameters<typeof lockFamilyRows>[0],
  facilityId: string,
  residentId: string,
  families: Array<FamilyWrite & { id: string | null }>,
): Promise<void> {
  const current = await lockFamilyRows(tx, facilityId, residentId)
  const known = new Set(current.map((row) => row.id))
  for (const family of families) {
    if (family.id && !known.has(family.id)) throw new HttpError(400, 'familiar não encontrado')
  }
  await clearFinancialFlags(tx, facilityId, residentId)
  await deleteFamiliesExcept(
    tx,
    facilityId,
    residentId,
    families.flatMap((family) => (family.id ? [family.id] : [])),
  )
  for (const family of families) {
    if (family.id) {
      const saved = await updateFamily(tx, facilityId, residentId, family.id, family)
      if (!saved) throw new HttpError(400, 'familiar não encontrado')
    } else {
      await insertFamily(tx, facilityId, residentId, family)
    }
  }
}

export async function saveResident(token: string | null, input: unknown): Promise<ResidentBoard> {
  const principal = await authorize(token, 'clinica.resident.write')
  const data = parseInput(saveResidentSchema, input)
  assertSingleFinancialResponsible(data.families.map((family) => family.financialResponsible))
  const dischargedOn = assertDischarge(data.status, data.dischargedOn)
  const reference = await readClinicalReference({ facilityId: principal.facilityId })
  // ADR-0010: permanente exige quarto. Centro de dia e fim de semana podem ficar sem quarto.
  if (data.stayRegime === 'permanente' && !data.roomId) throw new HttpError(400, 'o regime permanente exige quarto')
  const room = data.roomId ? reference.rooms.find((item) => item.id === data.roomId) : undefined
  if (data.roomId) assertAssignableRoom(room)
  const type = reference.residentTypes.find((item) => item.id === data.residentTypeId)
  if (!type) throw new HttpError(400, 'tipo de utente inválido')
  const occupies = data.status === 'ativo' || data.status === 'internado'
  const write = residentWrite({ ...data, dischargedOn })
  const families = data.families.map((family) => ({ ...familyWrite(family), id: family.id }))
  try {
    await withTransaction(async (tx) => {
      const current = data.id ? await lockResident(tx, principal.facilityId, data.id) : null
      if (data.id && !current) throw new HttpError(400, 'utente não encontrado')
      if (!type.active && current?.resident_type_id !== type.id) throw new HttpError(400, 'tipo de utente inválido')
      if (occupies && room) {
        const occupants = await lockOccupantIds(tx, principal.facilityId, room.id)
        const others = occupants.filter((id) => id !== data.id).length
        assertVacancy(room.capacity, others)
      }
      const saved = current
        ? await updateResident(tx, principal.facilityId, current.id, write)
        : await insertResident(tx, principal.facilityId, write)
      if (!saved) throw new HttpError(400, 'utente não encontrado')
      await syncFamilies(tx, principal.facilityId, saved.id, families)
      // ADR-0004: a ficha, os familiares e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: current ? 'resident.update' : 'resident.admit',
        entityType: 'resident',
        entityId: saved.id,
        before: current ? { fullName: current.full_name, status: current.status, roomId: current.room_id } : null,
        after: { fullName: saved.full_name, status: saved.status, roomId: saved.room_id, families: families.length },
      })

      // ADR-0009: geração automática de ticket multi-setor na admissão, mudança de quarto ou alta/saída.
      if (data.generateTicket) {
        const safeLabel = formatResidentSafeLabel(saved.title, saved.full_name)
        const place = room?.code ?? 'sem quarto'
        const isAdmission = !current
        const isRoomChange = Boolean(current && current.room_id !== saved.room_id)
        const isDischarge = Boolean(
          current && current.status !== saved.status && (saved.status === 'alta' || saved.status === 'obito'),
        )

        if (isAdmission) {
          await createCoordinationTicketForTenant(tx, {
            facilityId: principal.facilityId,
            actorStaffId: principal.staffId,
            actorSector: 'direcao',
            source: 'system',
            templateCode: 'admissao',
            title: `Admissão · ${safeLabel} · ${place}`,
            description: `Admissão agendada para ${saved.admitted_on} no Quarto ${place} — ${safeLabel}.`,
            sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
            sectorInstructions: data.sectorInstructions,
            residentId: saved.id,
            residentSafeLabel: safeLabel,
            roomCode: place,
          })
        } else if (isDischarge) {
          await createCoordinationTicketForTenant(tx, {
            facilityId: principal.facilityId,
            actorStaffId: principal.staffId,
            actorSector: 'direcao',
            source: 'system',
            templateCode: 'alta',
            title: `Alta / Saída · ${safeLabel} · ${place}`,
            description: `Encerramento de estadia (${saved.discharged_on ?? saved.admitted_on}) no Quarto ${place} — ${safeLabel}.`,
            sectors: ['direcao', 'enfermagem', 'cuidados', 'financeiro', 'rececao', 'manutencao'],
            sectorInstructions: data.sectorInstructions,
            residentId: saved.id,
            residentSafeLabel: safeLabel,
            roomCode: place,
          })
        } else if (isRoomChange) {
          await createCoordinationTicketForTenant(tx, {
            facilityId: principal.facilityId,
            actorStaffId: principal.staffId,
            actorSector: 'direcao',
            source: 'system',
            templateCode: 'mudanca_quarto',
            title: `Mudança de Quarto · ${safeLabel} · ${place}`,
            description: `Transferência para o Quarto ${place} — ${safeLabel}.`,
            sectors: ['direcao', 'enfermagem', 'cuidados', 'manutencao', 'rececao', 'financeiro'],
            sectorInstructions: data.sectorInstructions,
            residentId: saved.id,
            residentSafeLabel: safeLabel,
            roomCode: place,
          })
        }
      }
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBoard(principal.facilityId)
}

export async function setResidentWatch(token: string | null, input: unknown): Promise<ResidentBoard> {
  const principal = await authorize(token, 'clinica.resident.watch')
  const data = parseInput(setWatchSchema, input)
  try {
    await withTransaction(async (tx) => {
      const current = await lockResident(tx, principal.facilityId, data.residentId)
      if (!current) throw new HttpError(400, 'utente não encontrado')
      if (current.watch_flag === data.watch) return
      const saved = await setWatchFlag(tx, principal.facilityId, data.residentId, data.watch)
      if (!saved) throw new HttpError(400, 'utente não encontrado')
      // ADR-0004: a vigilância e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'resident.watch',
        entityType: 'resident',
        entityId: saved.id,
        before: { watch: current.watch_flag },
        after: { watch: saved.watch_flag },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return listResidentsForTenant({ facilityId: principal.facilityId })
}

function nameOf(rows: ReadonlyArray<{ id: string; full_name: string }>, residentId: string): string {
  return rows.find((row) => row.id === residentId)?.full_name ?? 'Utente'
}

async function loadNursing(facilityId: string): Promise<NursingBoard> {
  const [reference, residents, meds, history, vitals, notes, addenda] = await Promise.all([
    readClinicalReference({ facilityId }),
    listResidentRows(facilityId),
    listMedRows(facilityId),
    listHistoryRows(facilityId),
    listRecentVitals(facilityId),
    listNoteRows(facilityId),
    listAddendumRows(facilityId),
  ])
  const addendaByNote = new Map<string, NoteLine['addenda']>()
  for (const row of addenda) {
    const list = addendaByNote.get(row.note_id) ?? []
    list.push({ id: row.id, body: row.body, createdAt: iso(row.created_at) })
    addendaByNote.set(row.note_id, list)
  }
  const medStatus = (value: string): MedLine['status'] => {
    const parsed = medStatusSchema.safeParse(value)
    if (!parsed.success) throw new HttpError(400, 'dados inválidos')
    return parsed.data
  }
  const noteStatus = (value: string): NoteLine['status'] => {
    const parsed = noteStatusSchema.safeParse(value)
    if (!parsed.success) throw new HttpError(400, 'dados inválidos')
    return parsed.data
  }
  return {
    mode: reference.clinicalNoteMode,
    tempHighTenths: reference.vitalTempHighTenths,
    residents: residents.map((row) => ({ id: row.id, fullName: row.full_name, status: asResidentStatus(row.status) })),
    meds: meds.map((row) => ({
      id: row.id,
      residentId: row.resident_id,
      residentName: nameOf(residents, row.resident_id),
      name: row.name,
      dose: row.dose,
      dueTime: row.due_time,
      status: medStatus(row.status),
    })),
    history: history.map((row): MedHistoryLine => ({
      id: row.id,
      residentId: row.resident_id,
      residentName: nameOf(residents, row.resident_id),
      name: row.name,
      dose: row.dose,
      reason: row.reason,
      removedAt: iso(row.removed_at),
    })),
    vitals: vitals.map((row): VitalLine => {
      const reading = readingFromPayload(row.payload_json)
      return {
        id: row.id,
        residentId: row.resident_id,
        residentName: nameOf(residents, row.resident_id),
        occurredAt: iso(row.occurred_at),
        sys: reading.sys,
        dia: reading.dia,
        glucose: reading.glucose,
        tempTenths: reading.tempTenths,
        summary: row.summary,
      }
    }),
    notes: notes.map((row): NoteLine => ({
      id: row.id,
      residentId: row.resident_id,
      residentName: nameOf(residents, row.resident_id),
      status: noteStatus(row.status),
      subjective: row.subjective,
      objective: row.objective,
      assessment: row.assessment,
      plan: row.plan,
      createdAt: iso(row.created_at),
      addenda: addendaByNote.get(row.id) ?? [],
    })),
  }
}

export async function readNursing(token: string | null): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.nursing.view')
  return loadNursing(principal.facilityId)
}

async function requireEpisode(tx: Parameters<typeof lockResident>[0], facilityId: string, residentId: string): Promise<ResidentRow> {
  const resident = await lockResident(tx, facilityId, residentId)
  if (!resident) throw new HttpError(400, 'utente não encontrado')
  assertActiveEpisode(resident.status)
  return resident
}

export async function prescribeMed(token: string | null, input: unknown): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.meds.write')
  const data = parseInput(prescribeMedSchema, input)
  try {
    await withTransaction(async (tx) => {
      await requireEpisode(tx, principal.facilityId, data.residentId)
      const saved = await insertMed(tx, principal.facilityId, {
        residentId: data.residentId,
        name: data.name,
        dose: data.dose,
        dueTime: blankToNull(data.dueTime),
        status: data.sos ? 'sos' : 'aprazado',
        actorId: principal.staffId,
      })
      // ADR-0004: a prescrição e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'med.prescribe',
        entityType: 'med',
        entityId: saved.id,
        after: { name: saved.name, dose: saved.dose, status: saved.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

async function medEvent(
  token: string | null,
  input: unknown,
  nextStatus: 'administrado' | 'recusado',
  action: 'med.administer' | 'med.refuse',
): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.meds.write')
  const data = parseInput(medActionSchema, input)
  try {
    await withTransaction(async (tx) => {
      const med = await lockMed(tx, principal.facilityId, data.medId)
      if (!med) throw new HttpError(400, 'medicação não encontrada')
      assertMedPending(med.status)
      await requireEpisode(tx, principal.facilityId, med.resident_id)
      const saved = await updateMedStatus(tx, principal.facilityId, med.id, nextStatus, principal.staffId)
      if (!saved) throw new HttpError(400, 'medicação não encontrada')
      const reason = blankToNull(data.reason)
      const summary = nextStatus === 'administrado'
        ? `Administrado ${saved.name} ${saved.dose}`
        : `Recusado ${saved.name} ${saved.dose}${reason ? `. ${reason}` : ''}`
      const keyword = findCriticalKeyword(`${summary} ${reason ?? ''}`)
      const event = await insertCareEvent(tx, principal.facilityId, {
        residentId: saved.resident_id,
        actorId: principal.staffId,
        source: 'enfermaria',
        kind: 'medicacao',
        summary,
        payload: { medId: saved.id, status: nextStatus },
        clientEventUuid: null,
        occurredAt: new Date().toISOString(),
      })
      // ADR-0004: o estado da medicação, a ocorrência e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action,
        entityType: 'med',
        entityId: saved.id,
        before: { status: med.status },
        after: { status: saved.status, careEventId: event.id },
      })
      if (keyword) {
        const alertId = await insertAlert(tx, principal.facilityId, {
          residentId: saved.resident_id,
          careEventId: event.id,
          level: 'critico',
          title: keyword,
          details: summary,
        })
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'alert.open',
          entityType: 'alert',
          entityId: alertId,
          after: { title: keyword, level: 'critico' },
        })
      }
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

export async function administerMed(token: string | null, input: unknown): Promise<NursingBoard> {
  return medEvent(token, input, 'administrado', 'med.administer')
}

export async function refuseMed(token: string | null, input: unknown): Promise<NursingBoard> {
  return medEvent(token, input, 'recusado', 'med.refuse')
}

export async function removeMed(token: string | null, input: unknown): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.meds.write')
  const data = parseInput(medActionSchema, input)
  try {
    await withTransaction(async (tx) => {
      const med = await lockMed(tx, principal.facilityId, data.medId)
      if (!med) throw new HttpError(400, 'medicação não encontrada')
      const historyId = await insertMedHistory(tx, principal.facilityId, {
        residentId: med.resident_id,
        name: med.name,
        dose: med.dose,
        actorId: principal.staffId,
        reason: blankToNull(data.reason),
      })
      const removed = await deleteActiveMed(tx, principal.facilityId, med.id)
      if (!removed) throw new HttpError(400, 'medicação não encontrada')
      // ADR-0004: o histórico e a saída da lista ativa gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'med.remove',
        entityType: 'med_history',
        entityId: historyId,
        before: { name: med.name, dose: med.dose, status: med.status },
        after: { name: med.name, dose: med.dose },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

function payloadOf(reading: VitalReading): Record<string, number> {
  const payload: Record<string, number> = {}
  if (reading.sys !== null) payload.sys = reading.sys
  if (reading.dia !== null) payload.dia = reading.dia
  if (reading.glucose !== null) payload.glucose = reading.glucose
  if (reading.tempTenths !== null) payload.tempTenths = reading.tempTenths
  return payload
}

export async function recordVitals(token: string | null, input: unknown): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.vitals.write')
  const data = parseInput(recordVitalsSchema, input)
  const reading: VitalReading = {
    sys: data.sys,
    dia: data.dia,
    glucose: data.glucose,
    tempTenths: data.tempTenths,
  }
  assertVitalReading(reading)
  const reference = await readClinicalReference({ facilityId: principal.facilityId })
  const note = blankToNull(data.note)
  const summary = vitalSummary(reading, note)
  const findings = vitalFindings(reading, limitsOf(reference))
  const opened = alertFromFindings(findCriticalKeyword(summary), findings)
  try {
    await withTransaction(async (tx) => {
      await requireEpisode(tx, principal.facilityId, data.residentId)
      const event = await insertCareEvent(tx, principal.facilityId, {
        residentId: data.residentId,
        actorId: principal.staffId,
        source: 'enfermaria',
        kind: 'vitais',
        summary,
        payload: payloadOf(reading),
        clientEventUuid: null,
        occurredAt: new Date().toISOString(),
      })
      // ADR-0004: o sinal vital, o alerta e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'vitals.record',
        entityType: 'care_event',
        entityId: event.id,
        after: payloadOf(reading),
      })
      if (opened) {
        const alertId = await insertAlert(tx, principal.facilityId, {
          residentId: data.residentId,
          careEventId: event.id,
          level: opened.level,
          title: opened.title,
          details: opened.details,
        })
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'alert.open',
          entityType: 'alert',
          entityId: alertId,
          after: { level: opened.level, title: opened.title },
        })
      }
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

function noteParts(input: { subjective: string; objective: string; assessment: string; plan: string }) {
  const parts = {
    subjective: blankToNull(input.subjective),
    objective: blankToNull(input.objective),
    assessment: blankToNull(input.assessment),
    plan: blankToNull(input.plan),
  }
  assertNoteBody(parts)
  return parts
}

export async function saveClinicalNote(token: string | null, input: unknown): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.note.write')
  const data = parseInput(saveNoteSchema, input)
  const parts = noteParts(data)
  try {
    await withTransaction(async (tx) => {
      if (data.id) {
        const current = await lockNote(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'nota não encontrada')
        const status = noteStatusSchema.safeParse(current.status)
        if (!status.success || !noteIsMutable(status.data)) throw new HttpError(400, 'nota imutável')
        const saved = await updateNoteDraft(tx, principal.facilityId, current.id, parts)
        if (!saved) throw new HttpError(400, 'nota imutável')
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'note.update',
          entityType: 'clinical_note',
          entityId: saved.id,
          before: { status: current.status },
          after: { status: saved.status },
        })
        return
      }
      await requireEpisode(tx, principal.facilityId, data.residentId)
      const saved = await insertNote(tx, principal.facilityId, {
        residentId: data.residentId,
        actorId: principal.staffId,
        ...parts,
      })
      // ADR-0004: o rascunho e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'note.create',
        entityType: 'clinical_note',
        entityId: saved.id,
        after: { status: saved.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

async function transitionNote(
  token: string | null,
  input: unknown,
  permission: Permission,
  action: 'sign' | 'validate' | 'publish',
  auditAction: string,
): Promise<NursingBoard> {
  const principal = await authorize(token, permission)
  const data = parseInput(noteIdSchema, input)
  const reference = await readClinicalReference({ facilityId: principal.facilityId })
  try {
    await withTransaction(async (tx) => {
      const current = await lockNote(tx, principal.facilityId, data.noteId)
      if (!current) throw new HttpError(400, 'nota não encontrada')
      const status = noteStatusSchema.safeParse(current.status)
      if (!status.success) throw new HttpError(400, 'dados inválidos')
      const next = assertNoteTransition(reference.clinicalNoteMode, status.data, action)
      const saved = await markNote(tx, principal.facilityId, current.id, {
        fromStatus: status.data,
        status: next,
        signedBy: action === 'sign' || action === 'publish' ? principal.staffId : null,
        validatedBy: action === 'validate' ? principal.staffId : null,
      })
      if (!saved) throw new HttpError(400, 'transição da nota inválida')
      // ADR-0004: a transição da nota e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: auditAction,
        entityType: 'clinical_note',
        entityId: saved.id,
        before: { status: current.status },
        after: { status: saved.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

export async function signClinicalNote(token: string | null, input: unknown): Promise<NursingBoard> {
  return transitionNote(token, input, 'clinica.note.sign', 'sign', 'note.sign')
}

export async function validateClinicalNote(token: string | null, input: unknown): Promise<NursingBoard> {
  return transitionNote(token, input, 'clinica.note.validate', 'validate', 'note.validate')
}

export async function publishClinicalNote(token: string | null, input: unknown): Promise<NursingBoard> {
  return transitionNote(token, input, 'clinica.note.write', 'publish', 'note.publish')
}

export async function addClinicalAddendum(token: string | null, input: unknown): Promise<NursingBoard> {
  const principal = await authorize(token, 'clinica.note.sign')
  const data = parseInput(addendumSchema, input)
  try {
    await withTransaction(async (tx) => {
      const current = await lockNote(tx, principal.facilityId, data.noteId)
      if (!current) throw new HttpError(400, 'nota não encontrada')
      const status = noteStatusSchema.safeParse(current.status)
      if (!status.success || !addendumAllowed(status.data)) throw new HttpError(400, 'a nota ainda é um rascunho')
      const addendumId = await insertAddendum(tx, principal.facilityId, {
        noteId: current.id,
        actorId: principal.staffId,
        body: data.body,
      })
      // ADR-0004: a adenda fica ligada à nota imutável, na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'note.addendum',
        entityType: 'clinical_note_addendum',
        entityId: addendumId,
        after: { noteId: current.id },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadNursing(principal.facilityId)
}

function toAlert(row: { id: string; resident_id: string | null; level: string; status: string; title: string; details: string | null; created_at: Date }, residentName: string | null): AlertLine {
  const level = alertLevelSchema.safeParse(row.level)
  const status = alertStatusSchema.safeParse(row.status)
  if (!level.success || !status.success) throw new HttpError(400, 'dados inválidos')
  return {
    id: row.id,
    residentName,
    level: level.data,
    status: status.data,
    title: row.title,
    details: row.details,
    createdAt: iso(row.created_at),
  }
}

export async function listAlerts(token: string | null): Promise<AlertBoard> {
  const principal = await authorize(token, 'clinica.alert.view')
  const [alerts, residents] = await Promise.all([
    listAlertRows(principal.facilityId),
    listResidentRows(principal.facilityId),
  ])
  return {
    alerts: alerts.map((row) => toAlert(row, row.resident_id ? nameOf(residents, row.resident_id) : null)),
  }
}

export async function resolveAlert(token: string | null, input: unknown): Promise<AlertBoard> {
  const principal = await authorize(token, 'clinica.alert.resolve')
  const data = parseInput(resolveAlertSchema, input)
  try {
    await withTransaction(async (tx) => {
      const current = await lockAlert(tx, principal.facilityId, data.alertId)
      if (!current) throw new HttpError(400, 'alerta não encontrado')
      assertAlertTransition(current.status, data.status)
      const saved = await updateAlertStatus(tx, principal.facilityId, current.id, data.status, principal.staffId)
      if (!saved) throw new HttpError(400, 'alerta não encontrado')
      // ADR-0004: o estado do alerta e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'alert.resolve',
        entityType: 'alert',
        entityId: saved.id,
        before: { status: current.status },
        after: { status: saved.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return listAlerts(token)
}

function toHandover(row: { shift_date: string; shift_code: string; body: string; status: string; approved_at: Date | null } | null, shiftDate: string, shiftCode: HandoverView['shiftCode']): HandoverView {
  if (!row) return { shiftDate, shiftCode, body: '', status: 'por_criar', approvedAt: null }
  const status = handoverStatusSchema.safeParse(row.status)
  if (!status.success) throw new HttpError(400, 'dados inválidos')
  const code = row.shift_code === 'M' || row.shift_code === 'T' || row.shift_code === 'N' ? row.shift_code : shiftCode
  return {
    shiftDate: row.shift_date,
    shiftCode: code,
    body: row.body,
    status: status.data,
    approvedAt: row.approved_at ? iso(row.approved_at) : null,
  }
}

export async function readHandoverView(token: string | null, input: unknown): Promise<HandoverView> {
  const principal = await authorize(token, 'clinica.handover.write')
  const data = parseInput(handoverLookupSchema, input)
  const row = await readHandover(principal.facilityId, assertIsoDate(data.shiftDate), data.shiftCode)
  return toHandover(row, data.shiftDate, data.shiftCode)
}

async function draftBody(facilityId: string, shiftDate: string, shiftCode: HandoverView['shiftCode']): Promise<string> {
  const bounds = shiftBounds(shiftDate, shiftCode)
  const [events, residents] = await Promise.all([
    listCareInWindow(facilityId, bounds.start.toISOString(), bounds.end.toISOString()),
    listResidentRows(facilityId),
  ])
  return handoverDraft({
    shiftDate,
    shiftCode,
    events: events.map((event: CareRow) => ({
      occurredAt: iso(event.occurred_at),
      kind: event.kind,
      summary: event.summary,
      residentName: nameOf(residents, event.resident_id),
    })),
  })
}

export async function prepareHandover(token: string | null, input: unknown): Promise<HandoverView> {
  const principal = await authorize(token, 'clinica.handover.write')
  const data = parseInput(handoverLookupSchema, input)
  const shiftDate = assertIsoDate(data.shiftDate)
  const body = await draftBody(principal.facilityId, shiftDate, data.shiftCode)
  try {
    await withTransaction(async (tx) => {
      await insertHandoverDraft(tx, principal.facilityId, { shiftDate, shiftCode: data.shiftCode, body })
      const current = await lockHandover(tx, principal.facilityId, shiftDate, data.shiftCode)
      if (!current) throw new HttpError(400, 'passagem não gravada')
      if (current.status !== 'rascunho') return
      const saved = await updateHandoverDraft(tx, principal.facilityId, { shiftDate, shiftCode: data.shiftCode, body })
      if (!saved) throw new HttpError(400, 'passagem já aprovada')
      // ADR-0004: o rascunho do turno e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'handover.draft',
        entityType: 'handover',
        entityId: principal.facilityId,
        after: { shiftDate, shiftCode: data.shiftCode },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return readHandoverView(token, { shiftDate: data.shiftDate, shiftCode: data.shiftCode })
}

export async function saveHandover(token: string | null, input: unknown): Promise<HandoverView> {
  const principal = await authorize(token, 'clinica.handover.write')
  const data = parseInput(saveHandoverSchema, input)
  const shiftDate = assertIsoDate(data.shiftDate)
  try {
    await withTransaction(async (tx) => {
      await insertHandoverDraft(tx, principal.facilityId, { shiftDate, shiftCode: data.shiftCode, body: data.body })
      const saved = await updateHandoverDraft(tx, principal.facilityId, {
        shiftDate,
        shiftCode: data.shiftCode,
        body: data.body,
      })
      if (!saved) throw new HttpError(400, 'passagem já aprovada')
      // ADR-0004: o texto e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'handover.save',
        entityType: 'handover',
        entityId: principal.facilityId,
        after: { shiftDate, shiftCode: data.shiftCode, status: saved.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return readHandoverView(token, { shiftDate: data.shiftDate, shiftCode: data.shiftCode })
}

export async function approveHandover(token: string | null, input: unknown): Promise<HandoverView> {
  const principal = await authorize(token, 'clinica.handover.write')
  const data = parseInput(saveHandoverSchema, input)
  const shiftDate = assertIsoDate(data.shiftDate)
  try {
    await withTransaction(async (tx) => {
      await insertHandoverDraft(tx, principal.facilityId, { shiftDate, shiftCode: data.shiftCode, body: data.body })
      const saved = await approveHandoverRow(tx, principal.facilityId, {
        shiftDate,
        shiftCode: data.shiftCode,
        body: data.body,
        actorId: principal.staffId,
      })
      if (!saved) throw new HttpError(400, 'passagem já aprovada')
      // ADR-0004: a aprovação e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'handover.approve',
        entityType: 'handover',
        entityId: principal.facilityId,
        after: { shiftDate, shiftCode: data.shiftCode, status: saved.status },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return readHandoverView(token, { shiftDate: data.shiftDate, shiftCode: data.shiftCode })
}

export async function recordFieldCareForTenant(
  ctx: TenantContext & { staffId: string },
  input: unknown,
): Promise<FieldCareResult> {
  // ADR-0003: o módulo chamador valida pda.record.create antes desta escrita.
  // ADR-0002: facilityId e o ator vêm do contexto, e a ocorrência fica nesse lar.
  const facilityId = requireFacilityId(ctx)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.staffId)) {
    throw new HttpError(400, 'dados inválidos')
  }
  const data = parseInput(fieldCareSchema, input)
  const reading: VitalReading = {
    sys: data.sys ?? null,
    dia: data.dia ?? null,
    glucose: data.glucose ?? null,
    tempTenths: data.tempTenths ?? null,
  }
  const reference = await readClinicalReference({ facilityId })
  const findings = vitalFindings(reading, limitsOf(reference))
  const opened = alertFromFindings(findCriticalKeyword(data.summary), findings)
  try {
    return await withTransaction(async (tx) => {
      await requireEpisode(tx, facilityId, data.residentId)
      const event = await insertCareEvent(tx, facilityId, {
        residentId: data.residentId,
        actorId: ctx.staffId,
        source: data.source,
        kind: data.kind,
        summary: data.summary,
        payload: payloadOf(reading),
        clientEventUuid: data.clientEventUuid,
        occurredAt: data.occurredAt,
      })
      if (!event.created) return { eventId: event.id, alertId: null, duplicate: true }
      let alertId: string | null = null
      if (opened) {
        alertId = await insertAlert(tx, facilityId, {
          residentId: data.residentId,
          careEventId: event.id,
          level: opened.level,
          title: opened.title,
          details: data.summary,
        })
      }
      // ADR-0004: a ocorrência de campo, o alerta e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId,
        actorStaffId: ctx.staffId,
        action: 'care.record',
        entityType: 'care_event',
        entityId: event.id,
        after: { kind: data.kind, duplicate: false, alertId },
      })
      return { eventId: event.id, alertId, duplicate: false }
    })
  } catch (error) {
    rethrow(error)
  }
}

export type { ClinicalReference, FieldCareResult, ResidentBoard, ResidentFile }
