import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readClinicalReference, type ClinicalReference } from '../gestao/service.ts'
import { fieldCareSchema, type FieldCareResult, type ResidentBoard, type ResidentFile } from './schemas.ts'
import { alertFromFindings, findCriticalKeyword, vitalFindings, type VitalReading } from './rules.ts'
import { insertAlert, insertCareEvent } from './repo.ts'
import {
  parseInput,
  rethrow,
  limitsOf,
  requireEpisode,
  payloadOf,
} from './service-comum.ts'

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
export { approveHandover, listAlerts, prepareHandover, readHandoverView, resolveAlert, saveHandover } from './service-alertas-turno.ts'
