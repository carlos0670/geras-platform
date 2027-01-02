import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type ActivePinRow = {
  id: string
  full_name: string
  badge_code: string
  pin_defined: boolean
  pin_must_change: boolean
  locked_until: Date | null
}

export type PinSecretRow = {
  id: string
  active: boolean
  full_name: string
  birth_date: string | null
  pda_pin_hash: string | null
  pda_pin_salt: string | null
  pda_pin_fails: number
  pda_pin_locked_until: Date | null
  pda_pin_must_change: boolean
}

export type StaffRow = {
  id: string
  role_id: string
  badge_code: string
  full_name: string
  tax_id: string | null
  social_security_id: string | null
  phone: string | null
  email: string | null
  job_title: string | null
  contract_type: string | null
  hired_on: string
  terminated_on: string | null
  termination_reason: string | null
  active: boolean
  default_shift: string | null
  daily_shift_minutes: number
  vacation_left: number
  vacation_previous: number
  base_salary_cents: string | null
  username: string | null
  birth_date: string | null
  work_access: boolean | null
  personal_access: boolean | null
  login_password_defined: boolean
  login_must_change: boolean
  temporary_password_expires_at: Date | null
  pin_defined: boolean
  pin_must_change: boolean
  active_sessions: number
}

export type StaffWrite = {
  roleId: string
  badgeCode: string
  fullName: string
  taxId: string | null
  socialSecurityId: string | null
  phone: string | null
  email: string | null
  jobTitle: string | null
  contractType: string | null
  hiredOn: string
  defaultShift: string | null
  dailyShiftMinutes: number
  vacationLeft: number
  vacationPrevious: number
  baseSalaryCents: number | null
  birthDate: string | null
}

const staffSelect = `
  s.id, s.role_id, s.badge_code, s.full_name, s.tax_id, s.social_security_id,
  s.phone, s.email, s.job_title, s.contract_type,
  to_char(s.hired_on, 'YYYY-MM-DD') AS hired_on,
  to_char(s.terminated_on, 'YYYY-MM-DD') AS terminated_on,
  s.termination_reason, s.active, s.default_shift, s.daily_shift_minutes, s.vacation_left, s.vacation_previous,
  s.base_salary_cents::text AS base_salary_cents,
  l.username,
  to_char(s.birth_date, 'YYYY-MM-DD') AS birth_date,
  l.work_access,
  l.personal_access,
  (l.password_hash IS NOT NULL) AS login_password_defined,
  COALESCE(l.must_change_password, FALSE) AS login_must_change,
  l.temporary_password_expires_at,
  (s.pda_pin_hash IS NOT NULL) AS pin_defined,
  s.pda_pin_must_change AS pin_must_change,
  COALESCE(sess.active_sessions, 0)::int AS active_sessions
`

const staffFrom = `
  FROM staff s
  LEFT JOIN staff_logins l ON l.staff_id = s.id AND l.facility_id = s.facility_id
  LEFT JOIN (
    SELECT staff_id, count(*)::int AS active_sessions
    FROM staff_sessions
    WHERE facility_id = $1 AND revoked_at IS NULL AND expires_at > now()
    GROUP BY staff_id
  ) sess ON sess.staff_id = s.id
`

export async function listStaffRows(facilityId: string): Promise<StaffRow[]> {
  return query<StaffRow>(
    { facilityId },
    `SELECT ${staffSelect}
     ${staffFrom}
     WHERE s.facility_id = $1
     ORDER BY s.active DESC, s.full_name`,
  )
}

export async function lockStaff(tx: Transaction, facilityId: string, staffId: string): Promise<StaffRow | null> {
  const rows = await queryInTransaction<StaffRow>(
    tx,
    { facilityId },
    `SELECT s.id, s.role_id, s.badge_code, s.full_name, s.tax_id, s.social_security_id,
            s.phone, s.email, s.job_title, s.contract_type,
            to_char(s.hired_on, 'YYYY-MM-DD') AS hired_on,
            to_char(s.terminated_on, 'YYYY-MM-DD') AS terminated_on,
            s.termination_reason, s.active, s.default_shift, s.daily_shift_minutes, s.vacation_left, s.vacation_previous,
            s.base_salary_cents::text AS base_salary_cents,
            NULL::text AS username,
            to_char(s.birth_date, 'YYYY-MM-DD') AS birth_date,
            NULL::boolean AS work_access,
            NULL::boolean AS personal_access,
            FALSE AS login_password_defined,
            FALSE AS login_must_change,
            NULL::timestamptz AS temporary_password_expires_at,
            (s.pda_pin_hash IS NOT NULL) AS pin_defined,
            s.pda_pin_must_change AS pin_must_change,
            0::int AS active_sessions
     FROM staff s
     WHERE s.facility_id = $1 AND s.id = $2
     FOR UPDATE`,
    [staffId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function countActiveWithRoles(tx: Transaction, facilityId: string, roleIds: readonly string[]): Promise<number> {
  const rows = await queryInTransaction<{ n: number }>(
    tx,
    { facilityId },
    `SELECT count(*)::int AS n
     FROM staff
     WHERE facility_id = $1 AND active = TRUE AND role_id = ANY($2::uuid[])`,
    [roleIds],
  )
  return rows[0]?.n ?? 0
}

export async function insertStaff(tx: Transaction, facilityId: string, input: StaffWrite): Promise<string> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `INSERT INTO staff (
       facility_id, role_id, badge_code, full_name, tax_id, social_security_id, phone, email,
       job_title, contract_type, hired_on, default_shift, daily_shift_minutes, vacation_left, vacation_previous, base_salary_cents,
       birth_date
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $13, $14, $15, $16, $17::date
     )
     RETURNING id`,
    [
      input.roleId,
      input.badgeCode,
      input.fullName,
      input.taxId,
      input.socialSecurityId,
      input.phone,
      input.email,
      input.jobTitle,
      input.contractType,
      input.hiredOn,
      input.defaultShift,
      input.dailyShiftMinutes,
      input.vacationLeft,
      input.vacationPrevious,
      input.baseSalaryCents,
      input.birthDate,
    ],
  )
  return rows[0]!.id
}

export async function updateStaff(tx: Transaction, facilityId: string, staffId: string, input: StaffWrite): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET role_id = $3,
         badge_code = $4,
         full_name = $5,
         tax_id = $6,
         social_security_id = $7,
         phone = $8,
         email = $9,
         job_title = $10,
         contract_type = $11,
         hired_on = $12::date,
         default_shift = $13,
         daily_shift_minutes = $14,
         vacation_left = $15,
         vacation_previous = $16,
         base_salary_cents = $17,
         birth_date = $18::date,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [
      staffId,
      input.roleId,
      input.badgeCode,
      input.fullName,
      input.taxId,
      input.socialSecurityId,
      input.phone,
      input.email,
      input.jobTitle,
      input.contractType,
      input.hiredOn,
      input.defaultShift,
      input.dailyShiftMinutes,
      input.vacationLeft,
      input.vacationPrevious,
      input.baseSalaryCents,
      input.birthDate,
    ],
  )
  return rows.length === 1
}

export async function updateVacationBalance(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  previous: number,
  current: number,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET vacation_previous = $3, vacation_left = $4, updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [staffId, previous, current],
  )
  return rows.length === 1
}

export async function deactivateStaffRow(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  terminatedOn: string,
  reason: string,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET active = FALSE, terminated_on = $3::date, termination_reason = $4, updated_at = now()
     WHERE facility_id = $1 AND id = $2 AND active = TRUE
     RETURNING id`,
    [staffId, terminatedOn, reason],
  )
  return rows.length === 1
}

export async function revokeActiveSessions(tx: Transaction, facilityId: string, staffId: string): Promise<number> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff_sessions
     SET revoked_at = now()
     WHERE facility_id = $1 AND staff_id = $2 AND revoked_at IS NULL
     RETURNING id`,
    [staffId],
  )
  return rows.length
}

export async function lockLogin(
  tx: Transaction,
  facilityId: string,
  staffId: string,
): Promise<{
  username: string
  password_defined: boolean
  must_change_password: boolean
  work_access: boolean
  personal_access: boolean
} | null> {
  const rows = await queryInTransaction<{
    username: string
    password_defined: boolean
    must_change_password: boolean
    work_access: boolean
    personal_access: boolean
  }>(
    tx,
    { facilityId },
    `SELECT username, (password_hash IS NOT NULL) AS password_defined, must_change_password,
            work_access, personal_access
     FROM staff_logins WHERE facility_id = $1 AND staff_id = $2 FOR UPDATE`,
    [staffId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function listLoginUsernames(tx: Transaction, facilityId: string): Promise<string[]> {
  const rows = await queryInTransaction<{ username: string }>(
    tx,
    { facilityId },
    `SELECT username FROM staff_logins WHERE facility_id = $1`,
  )
  return rows.map((row) => row.username)
}

export async function insertLogin(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  username: string,
  access: { workAccess: boolean; personalAccess: boolean } = { workAccess: true, personalAccess: true },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `INSERT INTO staff_logins (staff_id, facility_id, username, work_access, personal_access)
     VALUES ($2, $1, $3, $4, $5)`,
    [staffId, username, access.workAccess, access.personalAccess],
  )
}

export async function updateLoginAccess(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  access: { workAccess: boolean; personalAccess: boolean },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE staff_logins
     SET work_access = $3, personal_access = $4, updated_at = now()
     WHERE facility_id = $1 AND staff_id = $2`,
    [staffId, access.workAccess, access.personalAccess],
  )
}

export async function updateLoginUsername(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  username: string,
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE staff_logins SET username = $3, updated_at = now() WHERE facility_id = $1 AND staff_id = $2`,
    [staffId, username],
  )
}

export async function listActivePinRows(facilityId: string): Promise<ActivePinRow[]> {
  return query<ActivePinRow>(
    { facilityId },
    `SELECT id, full_name, badge_code,
            (pda_pin_hash IS NOT NULL) AS pin_defined,
            pda_pin_must_change AS pin_must_change,
            pda_pin_locked_until AS locked_until
     FROM staff
     WHERE facility_id = $1 AND active = TRUE
     ORDER BY full_name, badge_code`,
  )
}

export async function readPinDefined(facilityId: string, staffId: string): Promise<boolean> {
  const state = await readPinState(facilityId, staffId)
  return state.defined
}

export async function readPinState(
  facilityId: string,
  staffId: string,
): Promise<{ defined: boolean; mustChange: boolean }> {
  const rows = await query<{ defined: boolean; must_change: boolean }>(
    { facilityId },
    `SELECT (pda_pin_hash IS NOT NULL) AS defined, pda_pin_must_change AS must_change
     FROM staff
     WHERE facility_id = $1 AND id = $2`,
    [staffId],
  )
  if (rows.length !== 1) return { defined: false, mustChange: false }
  return { defined: rows[0]!.defined === true, mustChange: rows[0]!.must_change === true }
}

export async function lockPin(tx: Transaction, facilityId: string, staffId: string): Promise<PinSecretRow | null> {
  const rows = await queryInTransaction<PinSecretRow>(
    tx,
    { facilityId },
    `SELECT id, active, full_name, to_char(birth_date, 'YYYY-MM-DD') AS birth_date,
            pda_pin_hash, pda_pin_salt, pda_pin_fails, pda_pin_locked_until, pda_pin_must_change
     FROM staff
     WHERE facility_id = $1 AND id = $2
     FOR UPDATE`,
    [staffId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function writePinFailure(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  fails: number,
  lockedUntil: Date | null,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET pda_pin_fails = $3,
         pda_pin_locked_until = $4,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [staffId, fails, lockedUntil],
  )
  return rows.length === 1
}

export async function clearPinFailure(tx: Transaction, facilityId: string, staffId: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET pda_pin_fails = 0, pda_pin_locked_until = NULL, updated_at = now()
     WHERE facility_id = $1 AND id = $2
     RETURNING id`,
    [staffId],
  )
  return rows.length === 1
}

export async function writePinSecret(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  pinHash: string,
  pinSalt: string,
  mustChange = false,
): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `UPDATE staff
     SET pda_pin_hash = $3,
         pda_pin_salt = $4,
         pda_pin_must_change = $5,
         pda_pin_fails = 0,
         pda_pin_locked_until = NULL,
         updated_at = now()
     WHERE facility_id = $1 AND id = $2 AND active = TRUE
     RETURNING id`,
    [staffId, pinHash, pinSalt, mustChange],
  )
  return rows.length === 1
}
