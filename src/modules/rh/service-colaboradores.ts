import { writeAudit } from '../../core/audit/write-audit.ts'
import { assertLastAdminSurvives } from '../../core/auth/last-admin.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readRhReference, type RhReference } from '../gestao/service.ts'
import {
  countActiveWithRoles,
  deactivateStaffRow,
  insertLogin,
  insertStaff,
  listStaffRows,
  lockLogin,
  lockStaff,
  revokeActiveSessions,
  updateLoginUsername,
  updateStaff,
  type StaffRow,
  type StaffWrite,
} from './repo.ts'
import {
  assertEmail,
  assertIsoDate,
  assertUsername,
  blankToNull,
  centsFromDb,
} from './rules.ts'
import {
  contractTypeSchema,
  deactivateStaffSchema,
  saveStaffSchema,
  shiftCodeSchema,
  type ContractType,
  type ShiftCode,
  type StaffBoard,
  type StaffMember,
} from './schemas.ts'
import {
  allowed,
  authorize,
  enumValue,
  parseInput,
  rethrow,
  roleName,
} from './service-comum.ts'

function guardLastAdmin(input: { activeAdminCount: number; targetIsActiveAdmin: boolean; willRemainActiveAdmin: boolean }) {
  try {
    assertLastAdminSurvives(input)
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : 'o último admin ativo não pode ser desativado')
  }
}

function toMember(row: StaffRow, reference: RhReference, salaryVisible: boolean): StaffMember {
  return {
    id: row.id,
    badgeCode: row.badge_code,
    fullName: row.full_name,
    taxId: row.tax_id,
    socialSecurityId: row.social_security_id,
    phone: row.phone,
    email: row.email,
    jobTitle: row.job_title,
    contractType: enumValue(contractTypeSchema, row.contract_type),
    hiredOn: row.hired_on,
    terminatedOn: row.terminated_on,
    terminationReason: row.termination_reason,
    active: row.active === true,
    defaultShift: enumValue(shiftCodeSchema, row.default_shift),
    dailyShiftMinutes: Number(row.daily_shift_minutes),
    vacationLeft: Number(row.vacation_left),
    vacationPrevious: Number(row.vacation_previous),
    baseSalaryCents: salaryVisible ? centsFromDb(row.base_salary_cents) : null,
    roleId: row.role_id,
    roleName: roleName(reference, row.role_id),
    username: row.username,
    activeSessions: Number(row.active_sessions),
  }
}

function staffAudit(row: StaffRow) {
  return {
    badgeCode: row.badge_code,
    fullName: row.full_name,
    roleId: row.role_id,
    active: row.active === true,
    vacationLeft: Number(row.vacation_left),
    vacationPrevious: Number(row.vacation_previous),
    baseSalaryCents: centsFromDb(row.base_salary_cents),
    dailyShiftMinutes: Number(row.daily_shift_minutes),
  }
}

async function loadStaff(facilityId: string, salaryVisible: boolean): Promise<StaffBoard> {
  const [rows, reference] = await Promise.all([listStaffRows(facilityId), readRhReference({ facilityId })])
  return {
    staff: rows.map((row) => toMember(row, reference, salaryVisible)),
    roles: reference.roles.map((role) => ({ id: role.id, name: role.name })),
    salaryVisible,
  }
}

export async function listStaffForTenant(ctx: TenantContext): Promise<StaffBoard> {
  return loadStaff(requireFacilityId(ctx), false)
}

export async function listStaff(token: string | null): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.view')
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  return loadStaff(principal.facilityId, salaryVisible)
}

function writeFrom(input: {
  roleId: string
  badgeCode: string
  fullName: string
  taxId: string
  socialSecurityId: string
  phone: string
  email: string
  jobTitle: string
  contractType: ContractType | null
  hiredOn: string
  defaultShift: ShiftCode | null
  dailyShiftMinutes: number
  vacationLeft: number
  vacationPrevious: number
  baseSalaryCents: number | null
}): StaffWrite {
  return {
    roleId: input.roleId,
    badgeCode: input.badgeCode.trim(),
    fullName: input.fullName.trim(),
    taxId: blankToNull(input.taxId),
    socialSecurityId: blankToNull(input.socialSecurityId),
    phone: blankToNull(input.phone),
    email: assertEmail(input.email),
    jobTitle: blankToNull(input.jobTitle),
    contractType: input.contractType,
    hiredOn: assertIsoDate(input.hiredOn),
    defaultShift: input.defaultShift,
    dailyShiftMinutes: input.dailyShiftMinutes,
    vacationLeft: input.vacationLeft,
    vacationPrevious: input.vacationPrevious,
    baseSalaryCents: input.baseSalaryCents,
  }
}

async function syncLogin(tx: Transaction, facilityId: string, staffId: string, username: string): Promise<void> {
  const existing = await lockLogin(tx, facilityId, staffId)
  const next = username.trim()
  if (!next) return
  assertUsername(next)
  if (!existing) {
    await insertLogin(tx, facilityId, staffId, next)
    return
  }
  if (existing.username !== next) await updateLoginUsername(tx, facilityId, staffId, next)
}

export async function saveStaff(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(saveStaffSchema, input)
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  if (!salaryVisible && data.baseSalaryCents !== null) throw new HttpError(403, 'permissão recusada')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  if (!reference.roles.some((role) => role.id === data.roleId)) throw new HttpError(400, 'perfil não encontrado')
  const write = writeFrom(data)
  try {
    await withTransaction(async (tx) => {
      const current = data.id ? await lockStaff(tx, principal.facilityId, data.id) : null
      if (data.id && !current) throw new HttpError(400, 'colaborador não encontrado')
      const salary = salaryVisible ? data.baseSalaryCents : centsFromDb(current?.base_salary_cents ?? null)
      const savedWrite = { ...write, baseSalaryCents: salary }
      const adminIds = reference.roles.filter((role) => role.admin).map((role) => role.id)
      if (current?.active) {
        const activeAdmins = await countActiveWithRoles(tx, principal.facilityId, adminIds)
        guardLastAdmin({
          activeAdminCount: activeAdmins,
          targetIsActiveAdmin: adminIds.includes(current.role_id),
          willRemainActiveAdmin: adminIds.includes(data.roleId),
        })
      }
      const staffId = current
        ? (await updateStaff(tx, principal.facilityId, current.id, savedWrite), current.id)
        : await insertStaff(tx, principal.facilityId, savedWrite)
      await syncLogin(tx, principal.facilityId, staffId, data.username)
      const after = await lockStaff(tx, principal.facilityId, staffId)
      if (!after) throw new HttpError(400, 'colaborador não encontrado')
      // ADR-0004: a ficha, o acesso e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: current ? 'staff.update' : 'staff.admit',
        entityType: 'staff',
        entityId: staffId,
        before: current ? staffAudit(current) : null,
        after: staffAudit(after),
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStaff(principal.facilityId, salaryVisible)
}

export async function deactivateStaff(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(deactivateStaffSchema, input)
  if (data.staffId === principal.staffId) throw new HttpError(400, 'não pode desativar a própria conta')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  try {
    await withTransaction(async (tx) => {
      const current = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!current || !current.active) throw new HttpError(400, 'colaborador não encontrado')
      const adminIds = reference.roles.filter((role) => role.admin).map((role) => role.id)
      const activeAdmins = await countActiveWithRoles(tx, principal.facilityId, adminIds)
      guardLastAdmin({
        activeAdminCount: activeAdmins,
        targetIsActiveAdmin: adminIds.includes(current.role_id),
        willRemainActiveAdmin: false,
      })
      const saved = await deactivateStaffRow(tx, principal.facilityId, current.id, assertIsoDate(data.terminatedOn), data.reason.trim())
      if (!saved) throw new HttpError(400, 'colaborador não encontrado')
      // ADR-0003: desativar revoga as sessões ativas do colaborador.
      const revoked = await revokeActiveSessions(tx, principal.facilityId, current.id)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'staff.deactivate',
        entityType: 'staff',
        entityId: current.id,
        reason: data.reason.trim(),
        before: { active: true },
        after: { active: false, terminatedOn: data.terminatedOn, revokedSessions: revoked },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadStaff(principal.facilityId, salaryVisible)
}
