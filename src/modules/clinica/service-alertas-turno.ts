import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import {
  alertLevelSchema,
  alertStatusSchema,
  handoverLookupSchema,
  handoverStatusSchema,
  resolveAlertSchema,
  saveHandoverSchema,
  type AlertBoard,
  type AlertLine,
  type HandoverView,
} from './schemas.ts'
import { readStaffNamesReference } from '../gestao/service.ts'
import { assertAlertTransition, assertIsoDate, handoverDraft, shiftBounds } from './rules.ts'
import {
  approveHandoverRow,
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
  iso,
  nameOf,
} from './service-comum.ts'

function toAlert(row: { id: string; resident_id: string | null; level: string; status: string; title: string; details: string | null; created_at: Date; assigned_to: string | null; assigned_at: Date | null; resolved_by: string | null; resolved_at: Date | null }, residentName: string | null, staffNames: Map<string, string>): AlertLine {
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
    ownerName: row.assigned_to ? (staffNames.get(row.assigned_to) ?? 'Colaborador') : null,
    ownerSince: row.assigned_at ? iso(row.assigned_at) : null,
    resolvedByName: row.resolved_by ? (staffNames.get(row.resolved_by) ?? 'Colaborador') : null,
    resolvedAt: row.resolved_at ? iso(row.resolved_at) : null,
  }
}

export async function listAlerts(token: string | null): Promise<AlertBoard> {
  const principal = await authorize(token, 'clinica.alert.view')
  const [alerts, residents] = await Promise.all([
    listAlertRows(principal.facilityId),
    listResidentRows(principal.facilityId),
  ])
  const staffNames = await readStaffNamesReference(
    { facilityId: principal.facilityId },
    alerts.flatMap((row) => [row.assigned_to ?? '', row.resolved_by ?? '']),
  )
  return {
    alerts: alerts.map((row) => toAlert(row, row.resident_id ? nameOf(residents, row.resident_id) : null, staffNames)),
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
        after: { status: saved.status, assignedTo: saved.assigned_to },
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
