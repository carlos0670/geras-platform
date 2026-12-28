import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readClinicalReference, type ClinicalReference } from '../gestao/service.ts'
import {
  alertLevelSchema,
  alertStatusSchema,
  fieldCareSchema,
  handoverLookupSchema,
  handoverStatusSchema,
  resolveAlertSchema,
  saveHandoverSchema,
  type AlertBoard,
  type AlertLine,
  type FieldCareResult,
  type HandoverView,
  type ResidentBoard,
  type ResidentFile,
} from './schemas.ts'
import {
  alertFromFindings,
  assertAlertTransition,
  assertIsoDate,
  findCriticalKeyword,
  handoverDraft,
  shiftBounds,
  vitalFindings,
  type VitalReading,
} from './rules.ts'
import {
  approveHandoverRow,
  insertAlert,
  insertCareEvent,
  insertHandoverDraft,
  listAlertRows,
  listCareInWindow,
  listResidentRows,
  lockAlert,
  lockHandover,
  readHandover,
  updateAlertStatus,
  updateHandoverDraft,
  type CareRow,
} from './repo.ts'
import {
  parseInput,
  authorize,
  rethrow,
  limitsOf,
  iso,
  nameOf,
  requireEpisode,
  payloadOf,
} from './service-comum.ts'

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
export { countActiveResidentsByRoom, listResidents, listResidentsForTenant, readResidentFileForTenant, readResidentTicketLabelForTenant, saveResident, setResidentWatch } from './service-utentes.ts'
export { addClinicalAddendum, administerMed, prescribeMed, publishClinicalNote, readNursing, recordVitals, refuseMed, removeMed, saveClinicalNote, signClinicalNote, validateClinicalNote } from './service-enfermaria.ts'
