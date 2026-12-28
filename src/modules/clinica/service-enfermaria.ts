import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { readClinicalReference } from '../gestao/service.ts'
import {
  addendumSchema,
  medActionSchema,
  medStatusSchema,
  noteIdSchema,
  noteStatusSchema,
  prescribeMedSchema,
  recordVitalsSchema,
  saveNoteSchema,
  type MedHistoryLine,
  type MedLine,
  type NoteLine,
  type NursingBoard,
  type VitalLine,
} from './schemas.ts'
import {
  addendumAllowed,
  alertFromFindings,
  assertMedPending,
  assertNoteBody,
  assertNoteTransition,
  assertVitalReading,
  blankToNull,
  findCriticalKeyword,
  noteIsMutable,
  vitalFindings,
  vitalSummary,
  type VitalReading,
} from './rules.ts'
import {
  deleteActiveMed,
  insertAddendum,
  insertAlert,
  insertCareEvent,
  insertMed,
  insertMedHistory,
  insertNote,
  listAddendumRows,
  listHistoryRows,
  listMedRows,
  listNoteRows,
  listRecentVitals,
  listResidentRows,
  lockMed,
  lockNote,
  markNote,
  updateMedStatus,
  updateNoteDraft,
} from './repo.ts'
import {
  parseInput,
  authorize,
  rethrow,
  asResidentStatus,
  limitsOf,
  iso,
  nameOf,
  requireEpisode,
  payloadOf,
} from './service-comum.ts'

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
    vitalLimits: limitsOf(reference),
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
        abnormal: vitalFindings(reading, limitsOf(reference)),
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
