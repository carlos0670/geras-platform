import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type ResidentRow = {
  id: string
  room_id: string | null
  resident_type_id: string | null
  title: string | null
  full_name: string
  birth_date: string | null
  tax_id: string | null
  health_number: string | null
  id_document: string | null
  admitted_on: string
  discharged_on: string | null
  status: string
  stay_regime: string
  watch_flag: boolean
  notes: string | null
}

export type FamilyRow = {
  id: string
  resident_id: string
  full_name: string
  relation: string
  phone: string | null
  email: string | null
  tax_id: string | null
  billing_address: string | null
  is_financial_responsible: boolean
}

export type MedRow = {
  id: string
  resident_id: string
  name: string
  dose: string
  due_time: string | null
  status: string
}

export type HistoryRow = {
  id: string
  resident_id: string
  name: string
  dose: string
  reason: string | null
  removed_at: Date
}

export type CareRow = {
  id: string
  resident_id: string
  kind: string
  summary: string
  payload_json: unknown
  occurred_at: Date
}

export type AlertRow = {
  id: string
  resident_id: string | null
  level: string
  status: string
  title: string
  details: string | null
  created_at: Date
  assigned_to: string | null
  assigned_at: Date | null
  resolved_by: string | null
  resolved_at: Date | null
}

export type NoteRow = {
  id: string
  resident_id: string
  subjective: string | null
  objective: string | null
  assessment: string | null
  plan: string | null
  status: string
  created_at: Date
}

export type AddendumRow = {
  id: string
  note_id: string
  body: string
  created_at: Date
}

export type HandoverRow = {
  shift_date: string
  shift_code: string
  body: string
  status: string
  approved_at: Date | null
}

const residentColumns = `
  id, room_id, resident_type_id, title, full_name,
  birth_date::text AS birth_date, tax_id, health_number, id_document,
  admitted_on::text AS admitted_on, discharged_on::text AS discharged_on,
  status, stay_regime, watch_flag, notes
`

export type ResidentWrite = {
  roomId: string | null
  stayRegime: string
  residentTypeId: string
  title: string | null
  fullName: string
  birthDate: string | null
  taxId: string | null
  healthNumber: string | null
  idDocument: string | null
  admittedOn: string
  dischargedOn: string | null
  status: string
  notes: string | null
}

export async function listResidentRows(facilityId: string): Promise<ResidentRow[]> {
  // ADR-0002: a lista de utentes fica no lar da sessão.
  return query<ResidentRow>(
    { facilityId },
    `SELECT ${residentColumns}
     FROM residents
     WHERE facility_id = $1
     ORDER BY full_name`,
  )
}

export async function lockResident(tx: Transaction, facilityId: string, residentId: string): Promise<ResidentRow | null> {
  const rows = await queryInTransaction<ResidentRow>(
    tx,
    { facilityId },
    `SELECT ${residentColumns}
     FROM residents
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [residentId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function countActiveResidentsByRoom(
  facilityId: string,
): Promise<Array<{ room_id: string; total: number }>> {
  return query(
    { facilityId },
    `SELECT room_id, COUNT(*)::int AS total
     FROM residents
     WHERE facility_id = $1
       AND room_id IS NOT NULL
       AND status IN ('ativo', 'internado')
     GROUP BY room_id`,
  )
}

export async function lockOccupantIds(tx: Transaction, facilityId: string, roomId: string): Promise<string[]> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT id
     FROM residents
     WHERE facility_id = $1 AND room_id = $2::uuid AND status IN ('ativo', 'internado')
     FOR UPDATE`,
    [roomId],
  )
  return rows.map((row) => row.id)
}

export async function insertResident(tx: Transaction, facilityId: string, input: ResidentWrite): Promise<ResidentRow> {
  const rows = await queryInTransaction<ResidentRow>(
    tx,
    { facilityId },
    `INSERT INTO residents (
       facility_id, room_id, stay_regime, resident_type_id, title, full_name, birth_date, tax_id,
       health_number, id_document, admitted_on, discharged_on, status, notes
     ) VALUES (
       $1, $2::uuid, $3, $4::uuid, $5, $6, $7::date, $8, $9, $10, $11::date, $12::date, $13, $14
     )
     RETURNING ${residentColumns}`,
    [
      input.roomId,
      input.stayRegime,
      input.residentTypeId,
      input.title,
      input.fullName,
      input.birthDate,
      input.taxId,
      input.healthNumber,
      input.idDocument,
      input.admittedOn,
      input.dischargedOn,
      input.status,
      input.notes,
    ],
  )
  const row = rows[0]
  if (!row) throw new Error('utente não gravado')
  return row
}

export async function updateResident(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  input: ResidentWrite,
): Promise<ResidentRow | null> {
  const rows = await queryInTransaction<ResidentRow>(
    tx,
    { facilityId },
    `UPDATE residents
     SET room_id = $3::uuid, stay_regime = $4, resident_type_id = $5::uuid, title = $6, full_name = $7,
         birth_date = $8::date, tax_id = $9, health_number = $10, id_document = $11,
         admitted_on = $12::date, discharged_on = $13::date, status = $14, notes = $15,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING ${residentColumns}`,
    [
      residentId,
      input.roomId,
      input.stayRegime,
      input.residentTypeId,
      input.title,
      input.fullName,
      input.birthDate,
      input.taxId,
      input.healthNumber,
      input.idDocument,
      input.admittedOn,
      input.dischargedOn,
      input.status,
      input.notes,
    ],
  )
  return rows[0] ?? null
}

export async function setWatchFlag(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  watch: boolean,
): Promise<ResidentRow | null> {
  const rows = await queryInTransaction<ResidentRow>(
    tx,
    { facilityId },
    `UPDATE residents
     SET watch_flag = $3, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING ${residentColumns}`,
    [residentId, watch],
  )
  return rows[0] ?? null
}

export async function listFamilyRows(facilityId: string): Promise<FamilyRow[]> {
  // ADR-0002: familiares não atravessam lares.
  return query<FamilyRow>(
    { facilityId },
    `SELECT id, resident_id, full_name, relation, phone, email, tax_id, billing_address, is_financial_responsible
     FROM families
     WHERE facility_id = $1
     ORDER BY full_name`,
  )
}

export async function lockFamilyRows(tx: Transaction, facilityId: string, residentId: string): Promise<FamilyRow[]> {
  return queryInTransaction<FamilyRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, full_name, relation, phone, email, tax_id, billing_address, is_financial_responsible
     FROM families
     WHERE facility_id = $1 AND resident_id = $2::uuid
     FOR UPDATE`,
    [residentId],
  )
}

export async function clearFinancialFlags(tx: Transaction, facilityId: string, residentId: string): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE families
     SET is_financial_responsible = FALSE
     WHERE facility_id = $1 AND resident_id = $2::uuid`,
    [residentId],
  )
}

export async function deleteFamiliesExcept(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  keepIds: readonly string[],
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM families
     WHERE facility_id = $1 AND resident_id = $2::uuid
       AND NOT (id = ANY($3::uuid[]))`,
    [residentId, keepIds],
  )
}

export type FamilyWrite = {
  fullName: string
  relation: string
  phone: string | null
  email: string | null
  taxId: string | null
  billingAddress: string | null
  financialResponsible: boolean
}

export async function insertFamily(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  input: FamilyWrite,
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO families (
       facility_id, resident_id, full_name, relation, phone, email, tax_id, billing_address, is_financial_responsible
     ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9)`,
    [
      residentId,
      input.fullName,
      input.relation,
      input.phone,
      input.email,
      input.taxId,
      input.billingAddress,
      input.financialResponsible,
    ],
  )
}

export async function updateFamily(
  tx: Transaction,
  facilityId: string,
  residentId: string,
  familyId: string,
  input: FamilyWrite,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE families
     SET full_name = $4, relation = $5, phone = $6, email = $7, tax_id = $8,
         billing_address = $9, is_financial_responsible = $10
     WHERE facility_id = $1 AND resident_id = $2::uuid AND id = $3::uuid
     RETURNING id`,
    [
      residentId,
      familyId,
      input.fullName,
      input.relation,
      input.phone,
      input.email,
      input.taxId,
      input.billingAddress,
      input.financialResponsible,
    ],
  )
  return rows.length === 1
}

export async function listMedRows(facilityId: string): Promise<MedRow[]> {
  return query<MedRow>(
    { facilityId },
    `SELECT id, resident_id, name, dose, due_time, status
     FROM meds
     WHERE facility_id = $1
     ORDER BY CASE status WHEN 'aprazado' THEN 0 WHEN 'sos' THEN 1 ELSE 2 END, due_time NULLS LAST, name`,
  )
}

export async function listHistoryRows(facilityId: string): Promise<HistoryRow[]> {
  return query<HistoryRow>(
    { facilityId },
    `SELECT id, resident_id, name, dose, reason, removed_at
     FROM med_history
     WHERE facility_id = $1
     ORDER BY removed_at DESC
     LIMIT 30`,
  )
}

export async function lockMed(tx: Transaction, facilityId: string, medId: string): Promise<MedRow | null> {
  const rows = await queryInTransaction<MedRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, name, dose, due_time, status
     FROM meds
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [medId],
  )
  return rows[0] ?? null
}

export async function insertMed(
  tx: Transaction,
  facilityId: string,
  input: { residentId: string; name: string; dose: string; dueTime: string | null; status: string; actorId: string },
): Promise<MedRow> {
  const rows = await queryInTransaction<MedRow>(
    tx,
    { facilityId },
    `INSERT INTO meds (facility_id, resident_id, name, dose, due_time, status, updated_by)
     VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::uuid)
     RETURNING id, resident_id, name, dose, due_time, status`,
    [input.residentId, input.name, input.dose, input.dueTime, input.status, input.actorId],
  )
  const row = rows[0]
  if (!row) throw new Error('medicação não gravada')
  return row
}

export async function updateMedStatus(
  tx: Transaction,
  facilityId: string,
  medId: string,
  status: string,
  actorId: string,
): Promise<MedRow | null> {
  const rows = await queryInTransaction<MedRow>(
    tx,
    { facilityId },
    `UPDATE meds
     SET status = $3, updated_by = $4::uuid, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, resident_id, name, dose, due_time, status`,
    [medId, status, actorId],
  )
  return rows[0] ?? null
}

export async function insertMedHistory(
  tx: Transaction,
  facilityId: string,
  input: { residentId: string; name: string; dose: string; actorId: string; reason: string | null },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO med_history (facility_id, resident_id, name, dose, removed_by, reason)
     VALUES ($1, $2::uuid, $3, $4, $5::uuid, $6)
     RETURNING id`,
    [input.residentId, input.name, input.dose, input.actorId, input.reason],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('histórico não gravado')
  return id
}

export async function deleteActiveMed(tx: Transaction, facilityId: string, medId: string): Promise<boolean> {
  // A linha ativa sai da lista depois de copiada para med_history. O histórico não se apaga.
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `DELETE FROM meds WHERE facility_id = $1 AND id = $2::uuid RETURNING id`,
    [medId],
  )
  return rows.length === 1
}

export type CareWrite = {
  residentId: string
  actorId: string
  source: string
  kind: string
  summary: string
  payload: unknown
  clientEventUuid: string | null
  occurredAt: string
}

export async function insertCareEvent(
  tx: Transaction,
  facilityId: string,
  input: CareWrite,
): Promise<{ id: string; created: boolean }> {
  if (input.clientEventUuid) {
    const inserted = await queryInTransaction<{ id: string }>(
      tx,
      { facilityId },
      `INSERT INTO care_events (
         facility_id, resident_id, recorded_by, source, kind, summary, payload_json, client_event_uuid, occurred_at
       ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7::jsonb, $8::uuid, $9)
       ON CONFLICT (facility_id, client_event_uuid) WHERE client_event_uuid IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [
        input.residentId,
        input.actorId,
        input.source,
        input.kind,
        input.summary,
        JSON.stringify(input.payload ?? {}),
        input.clientEventUuid,
        input.occurredAt,
      ],
    )
    if (inserted[0]) return { id: inserted[0].id, created: true }
    const existing = await queryInTransaction<{ id: string }>(
      tx,
      { facilityId },
      `SELECT id FROM care_events WHERE facility_id = $1 AND client_event_uuid = $2::uuid`,
      [input.clientEventUuid],
    )
    const id = existing[0]?.id
    if (!id) throw new Error('ocorrência não gravada')
    return { id, created: false }
  }
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO care_events (
       facility_id, resident_id, recorded_by, source, kind, summary, payload_json, occurred_at
     ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7::jsonb, $8)
     RETURNING id`,
    [
      input.residentId,
      input.actorId,
      input.source,
      input.kind,
      input.summary,
      JSON.stringify(input.payload ?? {}),
      input.occurredAt,
    ],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('ocorrência não gravada')
  return { id, created: true }
}

export async function listRecentVitals(facilityId: string): Promise<CareRow[]> {
  return query<CareRow>(
    { facilityId },
    `SELECT id, resident_id, kind, summary, payload_json, occurred_at
     FROM care_events
     WHERE facility_id = $1 AND kind = 'vitais'
     ORDER BY occurred_at DESC
     LIMIT 40`,
  )
}

export async function listCareInWindow(facilityId: string, start: string, end: string): Promise<CareRow[]> {
  return query<CareRow>(
    { facilityId },
    `SELECT id, resident_id, kind, summary, payload_json, occurred_at
     FROM care_events
     WHERE facility_id = $1 AND occurred_at >= $2 AND occurred_at < $3
     ORDER BY occurred_at`,
    [start, end],
  )
}

export async function listAlertRows(facilityId: string): Promise<AlertRow[]> {
  return query<AlertRow>(
    { facilityId },
    `SELECT id, resident_id, level, status, title, details, created_at, assigned_to, assigned_at, resolved_by, resolved_at
     FROM alerts
     WHERE facility_id = $1 AND category = 'clinico'
     ORDER BY CASE WHEN status = 'resolvido' THEN 1 ELSE 0 END,
              CASE level WHEN 'critico' THEN 0 WHEN 'prioridade' THEN 1 ELSE 2 END,
              CASE WHEN status = 'resolvido' THEN created_at END DESC,
              created_at ASC
     LIMIT 100`,
  )
}

export async function lockAlert(tx: Transaction, facilityId: string, alertId: string): Promise<AlertRow | null> {
  const rows = await queryInTransaction<AlertRow>(
    tx,
    { facilityId },
    `SELECT id, resident_id, level, status, title, details, created_at, assigned_to, assigned_at, resolved_by, resolved_at
     FROM alerts
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [alertId],
  )
  return rows[0] ?? null
}

export async function insertAlert(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    careEventId: string | null
    level: string
    title: string
    details: string | null
  },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO alerts (facility_id, resident_id, care_event_id, level, category, status, title, details)
     VALUES ($1, $2::uuid, $3::uuid, $4, 'clinico', 'aberto', $5, $6)
     RETURNING id`,
    [input.residentId, input.careEventId, input.level, input.title, input.details],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('alerta não gravado')
  return id
}

export async function updateAlertStatus(
  tx: Transaction,
  facilityId: string,
  alertId: string,
  status: string,
  actorId: string,
): Promise<AlertRow | null> {
  const rows = await queryInTransaction<AlertRow>(
    tx,
    { facilityId },
    `UPDATE alerts
     SET status = $3,
         assigned_to = CASE WHEN $3 = 'visto' THEN $4::uuid ELSE COALESCE(assigned_to, $4::uuid) END,
         assigned_at = CASE WHEN $3 = 'visto' OR assigned_to IS NULL THEN now() ELSE assigned_at END,
         resolved_by = CASE WHEN $3 = 'resolvido' THEN $4::uuid ELSE resolved_by END,
         resolved_at = CASE WHEN $3 = 'resolvido' THEN now() ELSE resolved_at END
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, resident_id, level, status, title, details, created_at, assigned_to, assigned_at, resolved_by, resolved_at`,
    [alertId, status, actorId],
  )
  return rows[0] ?? null
}

const noteColumns = `
  id, resident_id, subjective, objective, assessment, plan, status, created_at
`

export async function listNoteRows(facilityId: string): Promise<NoteRow[]> {
  return query<NoteRow>(
    { facilityId },
    `SELECT ${noteColumns}
     FROM clinical_notes
     WHERE facility_id = $1
     ORDER BY created_at DESC
     LIMIT 50`,
  )
}

export async function listAddendumRows(facilityId: string): Promise<AddendumRow[]> {
  return query<AddendumRow>(
    { facilityId },
    `SELECT id, note_id, body, created_at
     FROM clinical_note_addenda
     WHERE facility_id = $1
     ORDER BY created_at`,
  )
}

export async function lockNote(tx: Transaction, facilityId: string, noteId: string): Promise<NoteRow | null> {
  const rows = await queryInTransaction<NoteRow>(
    tx,
    { facilityId },
    `SELECT ${noteColumns}
     FROM clinical_notes
     WHERE facility_id = $1 AND id = $2::uuid
     FOR UPDATE`,
    [noteId],
  )
  return rows[0] ?? null
}

export async function insertNote(
  tx: Transaction,
  facilityId: string,
  input: {
    residentId: string
    actorId: string
    subjective: string | null
    objective: string | null
    assessment: string | null
    plan: string | null
  },
): Promise<NoteRow> {
  const rows = await queryInTransaction<NoteRow>(
    tx,
    { facilityId },
    `INSERT INTO clinical_notes (facility_id, resident_id, author_id, subjective, objective, assessment, plan, status)
     VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, 'rascunho')
     RETURNING ${noteColumns}`,
    [input.residentId, input.actorId, input.subjective, input.objective, input.assessment, input.plan],
  )
  const row = rows[0]
  if (!row) throw new Error('nota não gravada')
  return row
}

export async function updateNoteDraft(
  tx: Transaction,
  facilityId: string,
  noteId: string,
  input: { subjective: string | null; objective: string | null; assessment: string | null; plan: string | null },
): Promise<NoteRow | null> {
  const rows = await queryInTransaction<NoteRow>(
    tx,
    { facilityId },
    `UPDATE clinical_notes
     SET subjective = $3, objective = $4, assessment = $5, plan = $6, updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid AND status = 'rascunho'
     RETURNING ${noteColumns}`,
    [noteId, input.subjective, input.objective, input.assessment, input.plan],
  )
  return rows[0] ?? null
}

export async function markNote(
  tx: Transaction,
  facilityId: string,
  noteId: string,
  input: { fromStatus: string; status: string; signedBy: string | null; validatedBy: string | null },
): Promise<NoteRow | null> {
  const rows = await queryInTransaction<NoteRow>(
    tx,
    { facilityId },
    `UPDATE clinical_notes
     SET status = $3,
         signed_by = COALESCE($4::uuid, signed_by),
         signed_at = CASE WHEN $4::uuid IS NOT NULL THEN now() ELSE signed_at END,
         validated_by = COALESCE($5::uuid, validated_by),
         validated_at = CASE WHEN $5::uuid IS NOT NULL THEN now() ELSE validated_at END,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2::uuid AND status = $6
     RETURNING ${noteColumns}`,
    [noteId, input.status, input.signedBy, input.validatedBy, input.fromStatus],
  )
  return rows[0] ?? null
}

export async function insertAddendum(
  tx: Transaction,
  facilityId: string,
  input: { noteId: string; actorId: string; body: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO clinical_note_addenda (facility_id, note_id, author_id, body)
     VALUES ($1, $2::uuid, $3::uuid, $4)
     RETURNING id`,
    [input.noteId, input.actorId, input.body],
  )
  const id = rows[0]?.id
  if (!id) throw new Error('adenda não gravada')
  return id
}

export async function readHandover(
  facilityId: string,
  shiftDate: string,
  shiftCode: string,
): Promise<HandoverRow | null> {
  const rows = await query<HandoverRow>(
    { facilityId },
    `SELECT shift_date::text AS shift_date, shift_code, body, status, approved_at
     FROM handovers
     WHERE facility_id = $1 AND shift_date = $2::date AND shift_code = $3`,
    [shiftDate, shiftCode],
  )
  return rows[0] ?? null
}

export async function lockHandover(
  tx: Transaction,
  facilityId: string,
  shiftDate: string,
  shiftCode: string,
): Promise<HandoverRow | null> {
  const rows = await queryInTransaction<HandoverRow>(
    tx,
    { facilityId },
    `SELECT shift_date::text AS shift_date, shift_code, body, status, approved_at
     FROM handovers
     WHERE facility_id = $1 AND shift_date = $2::date AND shift_code = $3
     FOR UPDATE`,
    [shiftDate, shiftCode],
  )
  return rows[0] ?? null
}

export async function insertHandoverDraft(
  tx: Transaction,
  facilityId: string,
  input: { shiftDate: string; shiftCode: string; body: string },
): Promise<boolean> {
  const rows = await queryInTransaction<{ shift_code: string }>(
    tx,
    { facilityId },
    `INSERT INTO handovers (facility_id, shift_date, shift_code, body, status)
     VALUES ($1, $2::date, $3, $4, 'rascunho')
     ON CONFLICT (facility_id, shift_date, shift_code) DO NOTHING
     RETURNING shift_code`,
    [input.shiftDate, input.shiftCode, input.body],
  )
  return rows.length === 1
}

export async function updateHandoverDraft(
  tx: Transaction,
  facilityId: string,
  input: { shiftDate: string; shiftCode: string; body: string },
): Promise<HandoverRow | null> {
  const rows = await queryInTransaction<HandoverRow>(
    tx,
    { facilityId },
    `UPDATE handovers
     SET body = $4
     WHERE facility_id = $1 AND shift_date = $2::date AND shift_code = $3 AND status = 'rascunho'
     RETURNING shift_date::text AS shift_date, shift_code, body, status, approved_at`,
    [input.shiftDate, input.shiftCode, input.body],
  )
  return rows[0] ?? null
}

export async function approveHandoverRow(
  tx: Transaction,
  facilityId: string,
  input: { shiftDate: string; shiftCode: string; body: string; actorId: string },
): Promise<HandoverRow | null> {
  const rows = await queryInTransaction<HandoverRow>(
    tx,
    { facilityId },
    `UPDATE handovers
     SET body = $4, status = 'aprovado', approved_by = $5::uuid, approved_at = now()
     WHERE facility_id = $1 AND shift_date = $2::date AND shift_code = $3 AND status = 'rascunho'
     RETURNING shift_date::text AS shift_date, shift_code, body, status, approved_at`,
    [input.shiftDate, input.shiftCode, input.body, input.actorId],
  )
  return rows[0] ?? null
}
