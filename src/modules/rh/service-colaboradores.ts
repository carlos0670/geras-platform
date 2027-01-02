import { writeAudit } from '../../core/audit/write-audit.ts'
import { assertLastAdminSurvives } from '../../core/auth/last-admin.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { issueTemporaryPassword } from '../../core/auth/temporary-password.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readRhReference, type RhReference } from '../gestao/service.ts'
import {
  countActiveWithRoles,
  deactivateStaffRow,
  insertLogin,
  insertStaff,
  listLoginUsernames,
  listStaffRows,
  lockLogin,
  lockPin,
  lockStaff,
  revokeActiveSessions,
  updateLoginAccess,
  updateLoginUsername,
  updateStaff,
  writePinSecret,
  type StaffRow,
  type StaffWrite,
} from './repo.ts'
import { hashDefaultPdaPin } from './pin.ts'
import {
  assertEmail,
  assertIsoDate,
  assertUsername,
  blankToNull,
  centsFromDb,
  defaultPdaPin,
  todayLisbon,
  uniqueUsername,
  usernameFromName,
} from './rules.ts'
import {
  contractTypeSchema,
  deactivateStaffSchema,
  saveStaffSchema,
  shiftCodeSchema,
  staffAccessSchema,
  type ContractType,
  type IssuedStaffAccess,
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
    workAccess: row.work_access ?? true,
    personalAccess: row.personal_access ?? true,
    birthDate: row.birth_date,
    loginState: !row.username
      ? 'sem_login'
      : row.login_must_change || !row.login_password_defined
        ? 'temporaria'
        : 'definida',
    temporaryPasswordExpiresAt: row.temporary_password_expires_at
      ? new Date(row.temporary_password_expires_at).toISOString()
      : null,
    pinState: !row.pin_defined ? 'por_definir' : row.pin_must_change ? 'por_defeito' : 'proprio',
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
    issuedAccess: null,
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

function assertBirthDate(value: string): string {
  const date = assertIsoDate(value)
  if (date < '1900-01-01' || date > todayLisbon()) {
    throw new HttpError(400, 'data de nascimento inválida')
  }
  return date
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
  birthDate: string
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
    birthDate: input.birthDate ? assertBirthDate(input.birthDate) : null,
  }
}

/**
 * Garante o login do colaborador e devolve a temporária quando ela nasce
 * agora (login criado ou login antigo ainda sem palavra-passe). Utilizador
 * vazio gera primeironome.ultimonome com sufixo em colisão; utilizador
 * preenchido é manual, como antes. Login existente com palavra-passe
 * definida nunca é reposto ao guardar a ficha.
 */
async function syncLogin(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  fullName: string,
  username: string,
  access: { workAccess?: boolean; personalAccess?: boolean },
): Promise<IssuedStaffAccess | null> {
  const existing = await lockLogin(tx, facilityId, staffId)
  const manual = username.trim()
  if (!existing) {
    const next = manual
      ? assertUsername(manual)
      : uniqueUsername(usernameFromName(fullName), new Set(await listLoginUsernames(tx, facilityId)))
    await insertLogin(tx, facilityId, staffId, next, {
      workAccess: access.workAccess ?? true,
      personalAccess: access.personalAccess ?? true,
    })
    const issued = await issueTemporaryPassword(tx, { facilityId, staffId })
    return { staffId, fullName, username: next, ...issued }
  }
  if (manual && existing.username !== manual) {
    assertUsername(manual)
    await updateLoginUsername(tx, facilityId, staffId, manual)
  }
  if (access.workAccess !== undefined || access.personalAccess !== undefined) {
    await updateLoginAccess(tx, facilityId, staffId, {
      workAccess: access.workAccess ?? existing.work_access,
      personalAccess: access.personalAccess ?? existing.personal_access,
    })
  }
  if (!existing.password_defined) {
    // Login criado antes desta decisão, sem palavra-passe: liberta-se agora.
    const issued = await issueTemporaryPassword(tx, { facilityId, staffId })
    return { staffId, fullName, username: manual || existing.username, ...issued }
  }
  return null
}

/**
 * PIN por defeito do PDA quando ainda não há PIN e a ficha tem data de
 * nascimento. Sem data, fica por definir; com PIN (próprio ou por defeito),
 * nunca se sobrescreve ao guardar a ficha.
 */
async function ensureDefaultPin(
  tx: Transaction,
  facilityId: string,
  staffId: string,
  fullName: string,
  birthDate: string | null,
): Promise<boolean> {
  const pin = defaultPdaPin(fullName, birthDate)
  if (!pin) return false
  const row = await lockPin(tx, facilityId, staffId)
  if (!row || row.pda_pin_hash) return false
  const sealed = await hashDefaultPdaPin(pin)
  return writePinSecret(tx, facilityId, staffId, sealed.hash, sealed.salt, true)
}

export async function saveStaff(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(saveStaffSchema, input)
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  if (!salaryVisible && data.baseSalaryCents !== null) throw new HttpError(403, 'permissão recusada')
  const reference = await readRhReference({ facilityId: principal.facilityId })
  if (!reference.roles.some((role) => role.id === data.roleId)) throw new HttpError(400, 'perfil não encontrado')
  const write = writeFrom(data)
  let issuedAccess: IssuedStaffAccess | null = null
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
      if (staffId === principal.staffId && data.workAccess === false) {
        throw new HttpError(400, 'não pode retirar o próprio acesso à área de trabalho')
      }
      issuedAccess = await syncLogin(tx, principal.facilityId, staffId, savedWrite.fullName, data.username, {
        workAccess: data.workAccess,
        personalAccess: data.personalAccess,
      })
      const pinIssued = await ensureDefaultPin(
        tx,
        principal.facilityId,
        staffId,
        savedWrite.fullName,
        savedWrite.birthDate,
      )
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
        // Sem o valor da temporária nem do PIN: só que foram gerados.
        after: {
          ...staffAudit(after),
          username: issuedAccess?.username ?? (data.username.trim() || null),
          temporaryPasswordIssued: issuedAccess !== null,
          defaultPinIssued: pinIssued,
        },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const board = await loadStaff(principal.facilityId, salaryVisible)
  return { ...board, issuedAccess }
}

/**
 * Criar/liberar o acesso ou gerar nova temporária (reposição por quem gere
 * os acessos). Mostra o valor uma vez, revoga as sessões do colaborador e
 * audita quem gerou, sem registar o valor.
 */
export async function issueStaffAccess(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(staffAccessSchema, input)
  if (data.staffId === principal.staffId) {
    throw new HttpError(400, 'não pode gerar a palavra-passe temporária da própria conta')
  }
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  let issuedAccess: IssuedStaffAccess | null = null
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff || !staff.active) throw new HttpError(400, 'colaborador não encontrado')
      const existing = await lockLogin(tx, principal.facilityId, staff.id)
      let username = existing?.username ?? null
      if (!existing) {
        username = uniqueUsername(
          usernameFromName(staff.full_name),
          new Set(await listLoginUsernames(tx, principal.facilityId)),
        )
        await insertLogin(tx, principal.facilityId, staff.id, username)
      }
      const issued = await issueTemporaryPassword(tx, {
        facilityId: principal.facilityId,
        staffId: staff.id,
      })
      issuedAccess = { staffId: staff.id, fullName: staff.full_name, username: username!, ...issued }
      const revoked = await revokeActiveSessions(tx, principal.facilityId, staff.id)
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'staff.access.temporary_password',
        entityType: 'staff',
        entityId: staff.id,
        after: { username, expiresAt: issued.expiresAt, revokedSessions: revoked },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  const board = await loadStaff(principal.facilityId, salaryVisible)
  return { ...board, issuedAccess }
}

/**
 * Repõe o PIN do PDA para o por defeito (iniciais + ano de nascimento),
 * válido só para a primeira entrada, onde o colaborador escolhe o dele.
 */
export async function resetStaffPdaPin(token: string | null, input: unknown): Promise<StaffBoard> {
  const principal = await authorize(token, 'rh.staff.manage')
  const data = parseInput(staffAccessSchema, input)
  const salaryVisible = await allowed(token, 'rh.staff.salary_view')
  try {
    await withTransaction(async (tx) => {
      const staff = await lockStaff(tx, principal.facilityId, data.staffId)
      if (!staff || !staff.active) throw new HttpError(400, 'colaborador não encontrado')
      const pin = defaultPdaPin(staff.full_name, staff.birth_date)
      if (!pin) {
        throw new HttpError(
          400,
          'falta a data de nascimento na ficha para gerar o PIN por defeito do PDA',
        )
      }
      const sealed = await hashDefaultPdaPin(pin)
      const saved = await writePinSecret(tx, principal.facilityId, staff.id, sealed.hash, sealed.salt, true)
      if (!saved) throw new HttpError(400, 'colaborador não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'staff.pda_pin.reset_default',
        entityType: 'staff',
        entityId: staff.id,
        after: { pinMustChange: true },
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
