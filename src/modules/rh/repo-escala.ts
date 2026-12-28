import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type ScaleMonthRow = {
  year: number
  month: number
  status: string
  published_by_name: string | null
  published_at: Date | string | null
}

export async function readScaleMonth(
  facilityId: string,
  year: number,
  month: number,
): Promise<ScaleMonthRow | null> {
  const rows = await query<ScaleMonthRow>(
    { facilityId },
    `SELECT m.year, m.month, m.status, s.full_name AS published_by_name, m.published_at FROM scale_months m LEFT JOIN staff s ON s.id = m.published_by AND s.facility_id = m.facility_id WHERE m.facility_id = $1 AND m.year = $2 AND m.month = $3`,
    [year, month],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function ensureScaleMonth(
  tx: Transaction,
  facilityId: string,
  year: number,
  month: number,
): Promise<ScaleMonthRow> {
  const rows = await queryInTransaction<ScaleMonthRow>(
    tx,
    { facilityId },
    `INSERT INTO scale_months (facility_id, year, month, status)
     VALUES ($1, $2, $3, 'rascunho')
     ON CONFLICT (facility_id, year, month) DO UPDATE SET status = scale_months.status
     RETURNING year, month, status, NULL AS published_by_name, published_at`,
    [year, month],
  )
  return rows[0]!
}

export async function publishScaleMonth(
  tx: Transaction,
  facilityId: string,
  year: number,
  month: number,
  staffId: string,
): Promise<ScaleMonthRow | null> {
  const rows = await queryInTransaction<ScaleMonthRow>(
    tx,
    { facilityId },
    `UPDATE scale_months
     SET status = 'publicado', published_by = $4, published_at = now()
     WHERE facility_id = $1 AND year = $2 AND month = $3
     RETURNING year, month, status, NULL AS published_by_name, published_at`,
    [year, month, staffId],
  )
  return rows[0] ?? null
}

export type CellRow = {
  staff_id: string
  staff_name: string
  work_date: string
  cell_code: string
  is_rectified: boolean
}

export async function listCellsBetween(facilityId: string, start: string, end: string): Promise<CellRow[]> {
  return query<CellRow>(
    { facilityId },
    `SELECT c.staff_id, s.full_name AS staff_name, to_char(c.work_date, 'YYYY-MM-DD') AS work_date,
            c.cell_code, c.is_rectified
     FROM scale_cells c
     JOIN staff s ON s.id = c.staff_id AND s.facility_id = c.facility_id
     WHERE c.facility_id = $1 AND c.work_date BETWEEN $2::date AND $3::date
     ORDER BY c.work_date, s.full_name`,
    [start, end],
  )
}

export async function lockCell(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  workDate: string,
): Promise<{ cell_code: string } | null> {
  const rows = await queryInTransaction<{ cell_code: string }>(
    tx,
    { facilityId },
    `SELECT cell_code
     FROM scale_cells
     WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date
     FOR UPDATE`,
    [staffId, workDate],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function upsertCell(
  tx: Transaction,
  facilityId: string,
  input: { staffId: string; workDate: string; cellCode: string; rectified: boolean; updatedBy: string },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO scale_cells (facility_id, staff_id, work_date, cell_code, is_rectified, updated_by)
     VALUES ($1, $2, $3::date, $4, $5, $6)
     ON CONFLICT (facility_id, staff_id, work_date)
     DO UPDATE SET cell_code = EXCLUDED.cell_code,
                   is_rectified = EXCLUDED.is_rectified,
                   updated_by = EXCLUDED.updated_by,
                   updated_at = now()`,
    [input.staffId, input.workDate, input.cellCode, input.rectified, input.updatedBy],
  )
}

export async function deleteFerCell(tx: Transaction, facilityId: string, staffId: string, workDate: string): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM scale_cells
     WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date AND cell_code = 'FER'`,
    [staffId, workDate],
  )
}

export async function insertRevision(
  tx: Transaction,
  facilityId: string,
  input: { staffId: string; workDate: string; previousCode: string | null; newCode: string; reason: string; changedBy: string },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO scale_revisions (facility_id, staff_id, work_date, previous_code, new_code, reason, changed_by)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7)`,
    [input.staffId, input.workDate, input.previousCode, input.newCode, input.reason, input.changedBy],
  )
}

export async function listClosedPeriods(
  facilityId: string,
  start: string,
  end: string,
): Promise<Array<{ period_start: string; period_end: string }>> {
  return query(
    { facilityId },
    `SELECT to_char(period_start, 'YYYY-MM-DD') AS period_start,
            to_char(period_end, 'YYYY-MM-DD') AS period_end
     FROM timesheet_closings
     WHERE facility_id = $1
       AND status = 'fechado'
       AND period_end >= $2::date
       AND period_start <= $3::date`,
    [start, end],
  )
}

export async function dateIsClosed(tx: Transaction, facilityId: string, workDate: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT id
     FROM timesheet_closings
     WHERE facility_id = $1 AND status = 'fechado'
       AND period_start <= $2::date AND period_end >= $2::date
     LIMIT 1`,
    [workDate],
  )
  return rows.length === 1
}

export type SwapRow = {
  id: string
  proposer_id: string
  proposer_name: string
  colleague_id: string
  colleague_name: string
  work_date: string
  status: string
  ticket_id: string | null
  proposer_cell: string | null
  colleague_cell: string | null
}

export async function listSwapsBetween(
  facilityId: string,
  start: string,
  end: string,
  viewer: { staffId: string; viewAll: boolean },
): Promise<SwapRow[]> {
  return query<SwapRow>(
    { facilityId },
    `SELECT w.id, w.proposer_id, p.full_name AS proposer_name, w.colleague_id, c.full_name AS colleague_name,
            to_char(w.work_date, 'YYYY-MM-DD') AS work_date, w.status, w.ticket_id,
            pc.cell_code AS proposer_cell, cc.cell_code AS colleague_cell
     FROM shift_swaps w
     JOIN staff p ON p.id = w.proposer_id AND p.facility_id = w.facility_id
     JOIN staff c ON c.id = w.colleague_id AND c.facility_id = w.facility_id
     LEFT JOIN scale_cells pc ON pc.facility_id = w.facility_id AND pc.staff_id = w.proposer_id AND pc.work_date = w.work_date
     LEFT JOIN scale_cells cc ON cc.facility_id = w.facility_id AND cc.staff_id = w.colleague_id AND cc.work_date = w.work_date
     WHERE w.facility_id = $1
       AND w.work_date BETWEEN $2::date AND $3::date
       AND ($4::boolean = TRUE OR w.proposer_id = $5::uuid OR w.colleague_id = $5::uuid)
     ORDER BY w.work_date, w.created_at`,
    [start, end, viewer.viewAll, viewer.staffId],
  )
}

export async function listSwapsForViewer(
  facilityId: string,
  viewer: { staffId: string; viewAll: boolean },
): Promise<SwapRow[]> {
  return query<SwapRow>(
    { facilityId },
    `SELECT w.id, w.proposer_id, p.full_name AS proposer_name, w.colleague_id, c.full_name AS colleague_name,
            to_char(w.work_date, 'YYYY-MM-DD') AS work_date, w.status, w.ticket_id,
            pc.cell_code AS proposer_cell, cc.cell_code AS colleague_cell
     FROM shift_swaps w
     JOIN staff p ON p.id = w.proposer_id AND p.facility_id = w.facility_id
     JOIN staff c ON c.id = w.colleague_id AND c.facility_id = w.facility_id
     LEFT JOIN scale_cells pc ON pc.facility_id = w.facility_id AND pc.staff_id = w.proposer_id AND pc.work_date = w.work_date
     LEFT JOIN scale_cells cc ON cc.facility_id = w.facility_id AND cc.staff_id = w.colleague_id AND cc.work_date = w.work_date
     WHERE w.facility_id = $1
       AND ($2::boolean = TRUE OR w.proposer_id = $3::uuid OR w.colleague_id = $3::uuid)
     ORDER BY w.work_date DESC, w.created_at DESC`,
    [viewer.viewAll, viewer.staffId],
  )
}

export async function lockSwap(tx: Transaction, facilityId: string, swapId: string): Promise<SwapRow | null> {
  const rows = await queryInTransaction<SwapRow>(
    tx,
    { facilityId },
    `SELECT w.id, w.proposer_id, p.full_name AS proposer_name, w.colleague_id, c.full_name AS colleague_name,
            to_char(w.work_date, 'YYYY-MM-DD') AS work_date, w.status, w.ticket_id,
            pc.cell_code AS proposer_cell, cc.cell_code AS colleague_cell
     FROM shift_swaps w
     JOIN staff p ON p.id = w.proposer_id AND p.facility_id = w.facility_id
     JOIN staff c ON c.id = w.colleague_id AND c.facility_id = w.facility_id
     LEFT JOIN scale_cells pc ON pc.facility_id = w.facility_id AND pc.staff_id = w.proposer_id AND pc.work_date = w.work_date
     LEFT JOIN scale_cells cc ON cc.facility_id = w.facility_id AND cc.staff_id = w.colleague_id AND cc.work_date = w.work_date
     WHERE w.facility_id = $1 AND w.id = $2
     FOR UPDATE OF w`,
    [swapId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function insertSwap(
  tx: Transaction,
  facilityId: string,
  input: { proposerId: string; colleagueId: string; workDate: string },
): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO shift_swaps (facility_id, proposer_id, colleague_id, work_date)
     VALUES ($1, $2, $3, $4::date)
     RETURNING id`,
    [input.proposerId, input.colleagueId, input.workDate],
  )
  return rows[0]!.id
}

export async function updateSwapStatus(
  tx: Transaction,
  facilityId: string,
  swapId: string,
  status: string,
  confirmedBy: string | null,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE shift_swaps
     SET status = $3, confirmed_by = $4, updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [swapId, status, confirmedBy],
  )
  return rows.length === 1
}

export async function linkSwapTicket(
  tx: Transaction,
  facilityId: string,
  swapId: string,
  ticketId: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE shift_swaps SET ticket_id = $3, updated_at = now()
     WHERE facility_id = $1 AND id = $2 AND ticket_id IS NULL
     RETURNING id`,
    [swapId, ticketId],
  )
  return rows.length === 1
}
