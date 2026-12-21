import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type VisitRow = {
  id: string
  resident_id: string
  family_id: string | null
  visitor_name: string
  kind: string
  scheduled_at: Date
  status: string
  notes: string | null
}

export type GateRow = {
  id: string
  pass_day: string
  person_kind: string
  person_id: string | null
  person_name: string
  visit_id: string | null
  opened_at: Date
  closed_at: Date | null
  note: string | null
}

export type MessageRow = {
  id: string
  family_id: string
  direction: string
  channel: string
  body: string
  created_at: Date
}

const visitColumns = `id, resident_id, family_id, visitor_name, kind, scheduled_at, status, notes`
const gateColumns = `id, pass_day::text AS pass_day, person_kind, person_id, person_name, visit_id, opened_at, closed_at, note`

export async function listVisitRows(facilityId: string): Promise<VisitRow[]> {
  return query<VisitRow>(
    { facilityId },
    `SELECT ${visitColumns}
     FROM visits
     WHERE facility_id = $1
     ORDER BY scheduled_at DESC, created_at DESC`,
  )
}

export async function listGateRows(facilityId: string, day: string): Promise<GateRow[]> {
  return query<GateRow>(
    { facilityId },
    `SELECT ${gateColumns}
     FROM gate_passes
     WHERE facility_id = $1 AND (pass_day = $2::date OR closed_at IS NULL)
     ORDER BY opened_at DESC`,
    [day],
  )
}

export async function listMessageRows(facilityId: string): Promise<MessageRow[]> {
  return query<MessageRow>(
    { facilityId },
    `SELECT id, family_id, direction, channel, body, created_at
     FROM family_messages
     WHERE facility_id = $1
     ORDER BY created_at ASC`,
  )
}

export async function readGateRow(facilityId: string, passId: string): Promise<GateRow | null> {
  const rows = await query<GateRow>(
    { facilityId },
    `SELECT ${gateColumns}
     FROM gate_passes
     WHERE facility_id = $1 AND id = $2::uuid`,
    [passId],
  )
  return rows[0] ?? null
}

export async function findOpenGateForPerson(
  facilityId: string,
  personKind: string,
  personId: string,
): Promise<string | null> {
  const rows = await query<{ id: string }>(
    { facilityId },
    `SELECT id
     FROM gate_passes
     WHERE facility_id = $1 AND person_kind = $2 AND person_id = $3::uuid AND closed_at IS NULL
     LIMIT 1`,
    [personKind, personId],
  )
  return rows[0]?.id ?? null
}

export async function findOpenGateForVisit(facilityId: string, visitId: string): Promise<string | null> {
  const rows = await query<{ id: string }>(
    { facilityId },
    `SELECT id
     FROM gate_passes
     WHERE facility_id = $1 AND visit_id = $2::uuid AND closed_at IS NULL
     LIMIT 1`,
    [visitId],
  )
  return rows[0]?.id ?? null
}

export async function lockVisit(tx: Transaction, facilityId: string, visitId: string): Promise<VisitRow | null> {
  const rows = await queryInTransaction<VisitRow>(
    tx,
    { facilityId },
    `SELECT ${visitColumns}
     FROM visits
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [visitId],
  )
  return rows[0] ?? null
}

export async function lockGate(tx: Transaction, facilityId: string, passId: string): Promise<GateRow | null> {
  const rows = await queryInTransaction<GateRow>(
    tx,
    { facilityId },
    `SELECT ${gateColumns}
     FROM gate_passes
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [passId],
  )
  return rows[0] ?? null
}

export async function insertVisit(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    familyId: string | null
    visitorName: string
    kind: string
    scheduledAt: string
    status: string
    notes: string | null
    decidedBy: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO visits (
       facility_id, resident_id, family_id, visitor_name, kind, scheduled_at, status, notes, decided_by
     ) VALUES (
       $1, $2::uuid, $3::uuid, $4, $5, $6::timestamptz, $7, $8, $9::uuid
     )
     RETURNING id`,
    [
      input.residentId,
      input.familyId,
      input.visitorName,
      input.kind,
      input.scheduledAt,
      input.status,
      input.notes,
      input.decidedBy,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('visita não gravada')
  return id
}

export async function setVisitStatus(
  tx: Transaction,
  facilityId: string,
  visitId: string,
  status: string,
  decidedBy: string,
): Promise<void> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE visits
     SET status = $3, decided_by = $4::uuid, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id`,
    [visitId, status, decidedBy],
  )
  if (!rows[0]) throw new Error('visita não encontrada')
}

export async function insertGatePass(
  tx: Transaction,
  facilityId: string,
  input: {
    passDay: string
    personKind: string
    personId: string | null
    personName: string
    visitId: string | null
    note: string | null
    recordedBy: string
    openedAt?: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO gate_passes (
       facility_id, pass_day, person_kind, person_id, person_name, visit_id, note, recorded_by, opened_at
     ) VALUES (
       $1, $2::date, $3, $4::uuid, $5, $6::uuid, $7, $8::uuid, COALESCE($9::timestamptz, now())
     )
     RETURNING id`,
    [
      input.passDay,
      input.personKind,
      input.personId,
      input.personName,
      input.visitId,
      input.note,
      input.recordedBy,
      input.openedAt ?? null,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('passagem não gravada')
  return id
}

export async function markGateClosed(
  tx: Transaction,
  facilityId: string,
  passId: string,
  options?: { closedAt?: string | null; note?: string | null },
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE gate_passes
     SET closed_at = COALESCE($3::timestamptz, now()),
         note = COALESCE($4, note)
     WHERE facility_id = $1 AND id = $2::uuid AND closed_at IS NULL
     RETURNING id`,
    [passId, options?.closedAt ?? null, options?.note ?? null],
  )
  return Boolean(rows[0])
}

export async function markGateOpen(tx: Transaction, facilityId: string, passId: string): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE gate_passes
     SET closed_at = NULL
     WHERE facility_id = $1 AND id = $2::uuid`,
    [passId],
  )
}

export async function insertFamilyMessage(
  tx: Transaction,
  facilityId: string,
  input: { familyId: string; channel: string; body: string; sentBy: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO family_messages (facility_id, family_id, direction, channel, body, sent_by)
     VALUES ($1, $2::uuid, 'outbound', $3, $4, $5::uuid)
     RETURNING id`,
    [input.familyId, input.channel, input.body, input.sentBy],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('mensagem não gravada')
  return id
}

export async function insertInvoiceOutbox(
  tx: Transaction,
  facilityId: string,
  input: { phone: string; body: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO whatsapp_outbox (facility_id, phone_to, context_kind, body)
     VALUES ($1, $2, 'invoice', $3)
     RETURNING id`,
    [input.phone, input.body],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('aviso não gravado')
  return id
}

export async function insertWhatsappOutbox(
  tx: Transaction,
  facilityId: string,
  input: { phone: string; body: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO whatsapp_outbox (facility_id, phone_to, context_kind, body)
     VALUES ($1, $2, 'report', $3)
     RETURNING id`,
    [input.phone, input.body],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('aviso não gravado')
  return id
}
