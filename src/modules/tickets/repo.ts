import type { Pool, QueryResultRow } from 'pg'
import { isTransaction, requireFacilityId, type Transaction } from '../../core/db/index.ts'
import type {
  ClosureMode,
  CommentKind,
  CommentVisibility,
  SubtaskStatus,
  TicketSector,
  TicketSource,
  TicketStatus,
} from './schemas.ts'

export type DbLike = Pool | Transaction

async function execRows<T extends QueryResultRow>(
  db: DbLike,
  sql: string,
  params: readonly unknown[],
): Promise<T[]> {
  if (isTransaction(db)) {
    return db.query<T>(sql, params)
  }
  const result = await db.query<T>(sql, params as unknown[])
  return result.rows
}

export type TemplateRow = {
  id: string
  code: string
  name: string
  description: string
  default_sectors: TicketSector[]
  default_order: number
  is_avaria: boolean
  usage_90d: string | number
}

export type TicketRow = {
  id: string
  code: string
  template_id: string | null
  template_code: string | null
  template_name: string | null
  title: string
  description: string
  status: TicketStatus
  closure_mode: ClosureMode
  source: TicketSource
  resident_id: string | null
  resident_safe_label: string | null
  room_code: string | null
  maintenance_order_id: string | null
  requester_staff_id: string
  requester_name: string
  requester_sector: TicketSector | null
  closed_by: string | null
  closed_by_name: string | null
  closed_at: string | Date | null
  cancel_reason: string | null
  created_at: string | Date
  updated_at: string | Date
}

export type SubtaskRow = {
  id: string
  ticket_id: string
  sector: TicketSector
  title: string
  sector_instructions: string
  required: boolean
  status: SubtaskStatus
  completed_by: string | null
  completed_by_name: string | null
  completed_at: string | Date | null
  created_at: string | Date
}

export type CommentRow = {
  id: string
  ticket_id: string
  subtask_id: string | null
  visibility: CommentVisibility
  sector: TicketSector | null
  author_staff_id: string
  author_name: string
  body: string
  kind: CommentKind
  created_at: string | Date
}

export async function listTemplatesByUsage(db: DbLike, facilityId: string): Promise<TemplateRow[]> {
  const tenant = requireFacilityId({ facilityId })
  return execRows<TemplateRow>(
    db,
    `SELECT tt.id, tt.code, tt.name, tt.description, tt.default_sectors, tt.default_order, tt.is_avaria,
            COUNT(t.id) FILTER (WHERE t.created_at >= NOW() - INTERVAL '90 days') AS usage_90d
     FROM ticket_templates tt
     LEFT JOIN tickets t
       ON t.template_id = tt.id
      AND t.facility_id = tt.facility_id
     WHERE tt.facility_id = $1
       AND tt.active = TRUE
     GROUP BY tt.id
     ORDER BY usage_90d DESC, tt.default_order ASC, tt.name ASC`,
    [tenant],
  )
}

export async function findTemplateByCode(
  db: DbLike,
  facilityId: string,
  code: string,
): Promise<{ id: string; code: string; name: string; default_sectors: TicketSector[]; is_avaria: boolean } | null> {
  const tenant = requireFacilityId({ facilityId })
  const rows = await execRows<{
    id: string
    code: string
    name: string
    default_sectors: TicketSector[]
    is_avaria: boolean
  }>(
    db,
    `SELECT id, code, name, default_sectors, is_avaria
     FROM ticket_templates
     WHERE facility_id = $1 AND code = $2 AND active = TRUE`,
    [tenant, code],
  )
  return rows[0] ?? null
}

export async function nextTicketCode(tx: Transaction, facilityId: string): Promise<string> {
  const tenant = requireFacilityId({ facilityId })
  const year = new Date().getUTCFullYear()
  const prefix = `TK-${year}-`
  const rows = await tx.query<{ seq: string }>(
    `SELECT COALESCE(MAX(SUBSTRING(code FROM '[0-9]+$')::INT), 0) + 1 AS seq
     FROM tickets
     WHERE facility_id = $1 AND code LIKE $2`,
    [tenant, `${prefix}%`],
  )
  const seq = Number(rows[0]?.seq ?? 1)
  return `${prefix}${String(seq).padStart(4, '0')}`
}

export async function insertTicket(
  tx: Transaction,
  input: {
    facilityId: string
    code: string
    templateId: string | null
    title: string
    description: string
    closureMode: ClosureMode
    source: TicketSource
    residentId: string | null
    residentSafeLabel: string | null
    roomCode: string | null
    maintenanceOrderId: string | null
    requesterStaffId: string
    requesterSector: TicketSector | null
  },
): Promise<{ id: string; code: string }> {
  const tenant = requireFacilityId({ facilityId: input.facilityId })
  const rows = await tx.query<{ id: string; code: string }>(
    `INSERT INTO tickets (
       facility_id, code, template_id, title, description, status, closure_mode, source,
       resident_id, resident_safe_label, room_code, maintenance_order_id, requester_staff_id, requester_sector
     ) VALUES ($1, $2, $3, $4, $5, 'aberto', $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id, code`,
    [
      tenant,
      input.code,
      input.templateId,
      input.title,
      input.description,
      input.closureMode,
      input.source,
      input.residentId,
      input.residentSafeLabel,
      input.roomCode,
      input.maintenanceOrderId,
      input.requesterStaffId,
      input.requesterSector,
    ],
  )
  return rows[0]!
}

export async function insertSubtask(
  tx: Transaction,
  input: {
    facilityId: string
    ticketId: string
    sector: TicketSector
    title: string
    sectorInstructions: string
    required: boolean
  },
): Promise<{ id: string }> {
  const tenant = requireFacilityId({ facilityId: input.facilityId })
  const rows = await tx.query<{ id: string }>(
    `INSERT INTO ticket_subtasks (
       facility_id, ticket_id, sector, title, sector_instructions, required, status
     ) VALUES ($1, $2, $3, $4, $5, $6, 'pendente')
     RETURNING id`,
    [tenant, input.ticketId, input.sector, input.title, input.sectorInstructions, input.required],
  )
  return rows[0]!
}

export async function insertComment(
  tx: Transaction,
  input: {
    facilityId: string
    ticketId: string
    subtaskId: string | null
    visibility: CommentVisibility
    sector: TicketSector | null
    authorStaffId: string
    body: string
    kind: CommentKind
  },
): Promise<{ id: string }> {
  const tenant = requireFacilityId({ facilityId: input.facilityId })
  const rows = await tx.query<{ id: string }>(
    `INSERT INTO ticket_comments (
       facility_id, ticket_id, subtask_id, visibility, sector, author_staff_id, body, kind
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      tenant,
      input.ticketId,
      input.subtaskId,
      input.visibility,
      input.sector,
      input.authorStaffId,
      input.body,
      input.kind,
    ],
  )
  return rows[0]!
}

export async function listTicketsForFacility(db: DbLike, facilityId: string): Promise<TicketRow[]> {
  const tenant = requireFacilityId({ facilityId })
  return execRows<TicketRow>(
    db,
    `SELECT t.id, t.code, t.template_id, tt.code AS template_code, tt.name AS template_name,
            t.title, t.description, t.status, t.closure_mode, t.source,
            t.resident_id, t.resident_safe_label, t.room_code, t.maintenance_order_id,
            t.requester_staff_id, req.full_name AS requester_name, t.requester_sector,
            t.closed_by, cls.full_name AS closed_by_name, t.closed_at, t.cancel_reason,
            t.created_at, t.updated_at
     FROM tickets t
     JOIN staff req
       ON req.id = t.requester_staff_id
      AND req.facility_id = t.facility_id
     LEFT JOIN staff cls
       ON cls.id = t.closed_by
      AND cls.facility_id = t.facility_id
     LEFT JOIN ticket_templates tt
       ON tt.id = t.template_id
      AND tt.facility_id = t.facility_id
     WHERE t.facility_id = $1
     ORDER BY
       CASE t.status
         WHEN 'aguardando_confirmacao' THEN 1
         WHEN 'em_curso' THEN 2
         WHEN 'aberto' THEN 3
         WHEN 'aguardando_info' THEN 4
         WHEN 'concluido' THEN 5
         ELSE 6
       END,
       t.created_at DESC
     LIMIT 300`,
    [tenant],
  )
}

export async function findTicketById(db: DbLike, facilityId: string, ticketId: string): Promise<TicketRow | null> {
  const tenant = requireFacilityId({ facilityId })
  const rows = await execRows<TicketRow>(
    db,
    `SELECT t.id, t.code, t.template_id, tt.code AS template_code, tt.name AS template_name,
            t.title, t.description, t.status, t.closure_mode, t.source,
            t.resident_id, t.resident_safe_label, t.room_code, t.maintenance_order_id,
            t.requester_staff_id, req.full_name AS requester_name, t.requester_sector,
            t.closed_by, cls.full_name AS closed_by_name, t.closed_at, t.cancel_reason,
            t.created_at, t.updated_at
     FROM tickets t
     JOIN staff req
       ON req.id = t.requester_staff_id
      AND req.facility_id = t.facility_id
     LEFT JOIN staff cls
       ON cls.id = t.closed_by
      AND cls.facility_id = t.facility_id
     LEFT JOIN ticket_templates tt
       ON tt.id = t.template_id
      AND tt.facility_id = t.facility_id
     WHERE t.facility_id = $1 AND t.id = $2`,
    [tenant, ticketId],
  )
  return rows[0] ?? null
}

export async function listSubtasksForTickets(
  db: DbLike,
  facilityId: string,
  ticketIds: readonly string[],
): Promise<SubtaskRow[]> {
  const tenant = requireFacilityId({ facilityId })
  if (ticketIds.length === 0) return []
  return execRows<SubtaskRow>(
    db,
    `SELECT st.id, st.ticket_id, st.sector, st.title, st.sector_instructions, st.required, st.status,
            st.completed_by, comp.full_name AS completed_by_name, st.completed_at, st.created_at
     FROM ticket_subtasks st
     LEFT JOIN staff comp
       ON comp.id = st.completed_by
      AND comp.facility_id = st.facility_id
     WHERE st.facility_id = $1
       AND st.ticket_id = ANY($2::uuid[])
     ORDER BY st.created_at ASC, st.sector ASC`,
    [tenant, ticketIds],
  )
}

export async function listCommentsForTicket(db: DbLike, facilityId: string, ticketId: string): Promise<CommentRow[]> {
  const tenant = requireFacilityId({ facilityId })
  return execRows<CommentRow>(
    db,
    `SELECT c.id, c.ticket_id, c.subtask_id, c.visibility, c.sector,
            c.author_staff_id, a.full_name AS author_name, c.body, c.kind, c.created_at
     FROM ticket_comments c
     JOIN staff a
       ON a.id = c.author_staff_id
      AND a.facility_id = c.facility_id
     WHERE c.facility_id = $1
       AND c.ticket_id = $2
     ORDER BY c.created_at ASC`,
    [tenant, ticketId],
  )
}

export async function updateSubtaskRow(
  tx: Transaction,
  input: {
    facilityId: string
    ticketId: string
    subtaskId: string
    status: SubtaskStatus
    actorStaffId: string
  },
): Promise<SubtaskRow | null> {
  const tenant = requireFacilityId({ facilityId: input.facilityId })
  const completedBy = input.status === 'concluida' ? input.actorStaffId : null
  const completedAtSql = input.status === 'concluida' ? 'NOW()' : 'NULL'
  const rows = await tx.query<SubtaskRow>(
    `UPDATE ticket_subtasks
     SET status = $4,
         completed_by = $5,
         completed_at = ${completedAtSql}
     WHERE facility_id = $1
       AND ticket_id = $2
       AND id = $3
     RETURNING id, ticket_id, sector, title, sector_instructions, required, status,
               completed_by, NULL::text AS completed_by_name, completed_at, created_at`,
    [tenant, input.ticketId, input.subtaskId, input.status, completedBy],
  )
  return rows[0] ?? null
}

export async function updateTicketStatusRow(
  tx: Transaction,
  input: {
    facilityId: string
    ticketId: string
    status: TicketStatus
    closedBy?: string | null
    setClosedAt?: boolean
    cancelReason?: string | null
  },
): Promise<void> {
  const tenant = requireFacilityId({ facilityId: input.facilityId })
  await tx.query(
    `UPDATE tickets
     SET status = $3,
         closed_by = COALESCE($4, closed_by),
         closed_at = CASE WHEN $5::boolean THEN NOW() ELSE closed_at END,
         cancel_reason = COALESCE($6, cancel_reason),
         updated_at = NOW()
     WHERE facility_id = $1 AND id = $2`,
    [
      tenant,
      input.ticketId,
      input.status,
      input.closedBy ?? null,
      Boolean(input.setClosedAt),
      input.cancelReason ?? null,
    ],
  )
}

export async function touchTicketUpdatedAt(tx: Transaction, facilityId: string, ticketId: string): Promise<void> {
  const tenant = requireFacilityId({ facilityId })
  await tx.query(
    `UPDATE tickets SET updated_at = NOW() WHERE facility_id = $1 AND id = $2`,
    [tenant, ticketId],
  )
}

export async function countOpenTicketsForSectors(
  db: DbLike,
  facilityId: string,
  staffId: string,
  sectors: readonly TicketSector[],
  canViewAll: boolean,
): Promise<number> {
  const tenant = requireFacilityId({ facilityId })
  if (canViewAll) {
    const rows = await execRows<{ total: string }>(
      db,
      `SELECT COUNT(*)::text AS total
       FROM tickets
       WHERE facility_id = $1
         AND status IN ('aberto', 'em_curso', 'aguardando_info', 'aguardando_confirmacao')`,
      [tenant],
    )
    return Number(rows[0]?.total ?? 0)
  }
  const rows = await execRows<{ total: string }>(
    db,
    `SELECT COUNT(DISTINCT t.id)::text AS total
     FROM tickets t
     LEFT JOIN ticket_subtasks st
       ON st.ticket_id = t.id
      AND st.facility_id = t.facility_id
     WHERE t.facility_id = $1
       AND t.status IN ('aberto', 'em_curso', 'aguardando_info', 'aguardando_confirmacao')
       AND (
         t.requester_staff_id = $2
         OR (st.sector = ANY($3::text[]) AND st.status <> 'concluida')
       )`,
    [tenant, staffId, sectors],
  )
  return Number(rows[0]?.total ?? 0)
}
