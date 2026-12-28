import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type ClinicalSettingsRow = {
  clinical_note_mode: string
  vital_sys_high: number
  vital_sys_low: number
  vital_dia_high: number
  vital_glucose_high: number
  vital_glucose_low: number
  vital_temp_high_tenths: number
}

export type RhSettingsRow = {
  payroll_cutoff_day: number
  scale_retroactive_days: number
  attendance_tolerance_min: number
  night_shift_start: string
  night_shift_end: string
  overtime_destination: string
}

export type OvertimeRoleRow = {
  id: string
  name: string
  approver: boolean
  swap_viewer: boolean
}

const clinicalColumns = `
  clinical_note_mode, vital_sys_high, vital_sys_low, vital_dia_high,
  vital_glucose_high, vital_glucose_low, vital_temp_high_tenths
`

const rhColumns = `
  payroll_cutoff_day, scale_retroactive_days, attendance_tolerance_min,
  to_char(night_shift_start, 'HH24:MI') AS night_shift_start,
  to_char(night_shift_end, 'HH24:MI') AS night_shift_end,
  overtime_destination
`

export async function readClinicalSettingsRow(facilityId: string): Promise<ClinicalSettingsRow | null> {
  // ADR-0002: a linha de configuração é a da sessão. Sem criar outra.
  const rows = await query<ClinicalSettingsRow>(
    { facilityId },
    `SELECT ${clinicalColumns} FROM facility_settings WHERE facility_id = $1`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockClinicalSettings(tx: Transaction, facilityId: string): Promise<ClinicalSettingsRow | null> {
  const rows = await queryInTransaction<ClinicalSettingsRow>(
    tx,
    { facilityId },
    `SELECT ${clinicalColumns} FROM facility_settings WHERE facility_id = $1 FOR UPDATE`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function updateClinicalSettings(
  tx: Transaction,
  facilityId: string,
  input: {
    clinicalNoteMode: string
    vitalSysHigh: number
    vitalSysLow: number
    vitalDiaHigh: number
    vitalGlucoseHigh: number
    vitalGlucoseLow: number
    vitalTempHighTenths: number
  },
): Promise<ClinicalSettingsRow | null> {
  // ADR-0003: só as colunas clínicas. O corte de RH e a sessão ficam de fora.
  const rows = await queryInTransaction<ClinicalSettingsRow>(
    tx,
    { facilityId },
    `UPDATE facility_settings
     SET clinical_note_mode = $2,
         vital_sys_high = $3,
         vital_sys_low = $4,
         vital_dia_high = $5,
         vital_glucose_high = $6,
         vital_glucose_low = $7,
         vital_temp_high_tenths = $8,
         updated_at = now()
     WHERE facility_id = $1
     RETURNING ${clinicalColumns}`,
    [
      input.clinicalNoteMode,
      input.vitalSysHigh,
      input.vitalSysLow,
      input.vitalDiaHigh,
      input.vitalGlucoseHigh,
      input.vitalGlucoseLow,
      input.vitalTempHighTenths,
    ],
  )
  return rows[0] ?? null
}

export async function readRhSettingsRow(facilityId: string): Promise<RhSettingsRow | null> {
  // ADR-0002: os campos de RH leem-se na facility_settings do lar da sessão.
  const rows = await query<RhSettingsRow>({ facilityId }, `SELECT ${rhColumns} FROM facility_settings WHERE facility_id = $1`)
  return rows.length === 1 ? rows[0]! : null
}

export async function lockRhSettings(tx: Transaction, facilityId: string): Promise<RhSettingsRow | null> {
  const rows = await queryInTransaction<RhSettingsRow>(
    tx,
    { facilityId },
    `SELECT ${rhColumns} FROM facility_settings WHERE facility_id = $1 FOR UPDATE`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function updateRhSettings(
  tx: Transaction,
  facilityId: string,
  input: {
    payrollCutoffDay: number
    scaleRetroactiveDays: number
    attendanceToleranceMin: number
    nightShiftStart: string
    nightShiftEnd: string
    overtimeDestination: string
  },
): Promise<RhSettingsRow | null> {
  // ADR-0007: grava o corte e o destino das horas extra. Não cria facility_settings.
  const rows = await queryInTransaction<RhSettingsRow>(
    tx,
    { facilityId },
    `UPDATE facility_settings
     SET payroll_cutoff_day = $2,
         scale_retroactive_days = $3,
         attendance_tolerance_min = $4,
         night_shift_start = $5::time,
         night_shift_end = $6::time,
         overtime_destination = $7,
         updated_at = now()
     WHERE facility_id = $1
     RETURNING ${rhColumns}`,
    [
      input.payrollCutoffDay,
      input.scaleRetroactiveDays,
      input.attendanceToleranceMin,
      input.nightShiftStart,
      input.nightShiftEnd,
      input.overtimeDestination,
    ],
  )
  return rows[0] ?? null
}

export async function listOvertimeRoleRows(facilityId: string): Promise<OvertimeRoleRow[]> {
  // ADR-0007: o seletor lista perfis do lar e as permissões rh.overtime.approve e rh.swap.view_all.
  return query<OvertimeRoleRow>(
    { facilityId },
    `SELECT r.id, r.name,
            EXISTS (
              SELECT 1
              FROM role_permissions rp
              WHERE rp.facility_id = r.facility_id
                AND rp.role_id = r.id
                AND rp.permission = 'rh.overtime.approve'
            ) AS approver,
            EXISTS (
              SELECT 1
              FROM role_permissions rp
              WHERE rp.facility_id = r.facility_id
                AND rp.role_id = r.id
                AND rp.permission = 'rh.swap.view_all'
            ) AS swap_viewer
     FROM roles r
     WHERE r.facility_id = $1
     ORDER BY r.name`,
  )
}

async function replaceSinglePermissionForRoles(
  tx: Transaction,
  facilityId: string,
  permission: 'rh.overtime.approve' | 'rh.swap.view_all',
  roleIds: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  const beforeRows = await queryInTransaction<{ role_id: string }>(
    tx,
    { facilityId },
    `SELECT role_id
     FROM role_permissions
     WHERE facility_id = $1 AND permission = $2
     ORDER BY role_id
     FOR UPDATE`,
    [permission],
  )
  if (roleIds.length > 0) {
    const owned = await queryInTransaction<{ id: string }>(
      tx,
      { facilityId },
      `SELECT id
       FROM roles
       WHERE facility_id = $1 AND id = ANY($2::uuid[])
       FOR UPDATE`,
      [roleIds],
    )
    if (owned.length !== roleIds.length) {
      return { before: beforeRows.map((row) => row.role_id), after: [] }
    }
  }
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM role_permissions
     WHERE facility_id = $1
       AND permission = $2
       AND NOT (role_id = ANY($3::uuid[]))`,
    [permission, roleIds],
  )
  if (roleIds.length > 0) {
    await queryInTransaction(
      tx,
      { facilityId },
      `INSERT INTO role_permissions (facility_id, role_id, permission)
       SELECT $1, ids.role_id, $2
       FROM unnest($3::uuid[]) AS ids(role_id)
       WHERE EXISTS (
         SELECT 1 FROM roles r WHERE r.facility_id = $1 AND r.id = ids.role_id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM role_permissions rp
         WHERE rp.facility_id = $1
           AND rp.role_id = ids.role_id
           AND rp.permission = $2
       )`,
      [permission, roleIds],
    )
  }
  const afterRows = await queryInTransaction<{ role_id: string }>(
    tx,
    { facilityId },
    `SELECT role_id
     FROM role_permissions
     WHERE facility_id = $1 AND permission = $2
     ORDER BY role_id`,
    [permission],
  )
  return {
    before: beforeRows.map((row) => row.role_id),
    after: afterRows.map((row) => row.role_id),
  }
}

export async function replaceOvertimeApprovers(
  tx: Transaction,
  facilityId: string,
  roleIds: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  return replaceSinglePermissionForRoles(tx, facilityId, 'rh.overtime.approve', roleIds)
}

export async function replaceSwapViewers(
  tx: Transaction,
  facilityId: string,
  roleIds: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  return replaceSinglePermissionForRoles(tx, facilityId, 'rh.swap.view_all', roleIds)
}
