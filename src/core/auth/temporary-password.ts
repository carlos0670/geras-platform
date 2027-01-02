import { writeAudit } from '../audit/write-audit.ts'
import { getPool } from '../db/pool.ts'
import { requireFacilityId } from '../db/query.ts'
import { withTransaction, type Transaction } from '../db/transaction.ts'
import { HttpError } from './http-error.ts'
import {
  assertPasswordPolicy,
  generateTemporaryPassword,
  hashPassword,
  isTemporaryPasswordExpired,
  isTemporaryPasswordShape,
  temporaryPasswordExpiry,
  verifyPassword,
} from './password.ts'
import { createSession } from './session-middleware.ts'

export type IssuedTemporaryPassword = {
  temporaryPassword: string
  expiresAt: string
}

/**
 * Gera uma palavra-passe temporária nova para um login já existente, dentro da
 * transação do chamador. Guarda só o hash, marca a troca obrigatória e a
 * validade de 7 dias, e devolve o valor em claro uma única vez a quem chamou.
 * Nunca regista o valor em auditoria nem em logs.
 */
export async function issueTemporaryPassword(
  tx: Transaction,
  input: { facilityId: string; staffId: string },
): Promise<IssuedTemporaryPassword> {
  const facilityId = requireFacilityId({ facilityId: input.facilityId })
  const temporaryPassword = generateTemporaryPassword()
  const hashed = await hashPassword(temporaryPassword)
  const expiresAt = temporaryPasswordExpiry()
  const updated = await tx.query<{ staff_id: string }>(
    `UPDATE staff_logins
     SET password_hash = $1,
         password_salt = $2,
         must_change_password = TRUE,
         temporary_password_expires_at = $3,
         failed_attempts = 0,
         locked_until = NULL,
         updated_at = now()
     WHERE staff_id = $4 AND facility_id = $5
     RETURNING staff_id`,
    [hashed.password_hash, hashed.password_salt, expiresAt, input.staffId, facilityId],
  )
  if (updated.length !== 1) throw new HttpError(400, 'acesso não encontrado')
  return { temporaryPassword, expiresAt: expiresAt.toISOString() }
}

type LoginRow = {
  staff_id: string
  facility_id: string
  password_hash: string | null
  password_salt: string | null
  work_access: boolean
  personal_access: boolean
  must_change_password: boolean
  temporary_password_expires_at: Date | null
  failed_attempts: number
  locked_until: Date | null
  active: boolean
}

/**
 * Troca obrigatória no primeiro acesso: confirma utilizador + temporária,
 * exige uma palavra-passe nova que cumpra a política (e que não seja outra
 * temporária), limpa a marca de troca e só então cria a sessão de trabalho.
 */
export async function changeTemporaryPassword(input: {
  username: string
  currentPassword: string
  newPassword: string
  area?: 'work' | 'personal'
}): Promise<{ token: string; facilityId: string; staffId: string; area: 'work' | 'personal' }> {
  const area = input.area ?? 'work'
  if (input.newPassword === input.currentPassword || isTemporaryPasswordShape(input.newPassword)) {
    throw new HttpError(400, 'escolha uma palavra-passe nova, diferente da temporária')
  }
  assertPasswordPolicy(input.newPassword)

  const found = await getPool().query<LoginRow>(
    `SELECT l.staff_id, l.facility_id, l.password_hash, l.password_salt, l.work_access, l.personal_access,
            l.must_change_password, l.temporary_password_expires_at,
            l.failed_attempts, l.locked_until, s.active
     FROM staff_logins l
     JOIN staff s ON s.id = l.staff_id AND s.facility_id = l.facility_id
     WHERE l.username = $1`,
    [input.username],
  )
  if (found.rows.length !== 1) throw new HttpError(401, 'credenciais inválidas')
  const login = found.rows[0]!
  if (login.locked_until && new Date(login.locked_until).getTime() > Date.now()) {
    throw new HttpError(401, 'credenciais inválidas')
  }
  if (!login.active) throw new HttpError(401, 'credenciais inválidas')

  const matches =
    login.password_hash && login.password_salt
      ? await verifyPassword(input.currentPassword, login.password_hash, login.password_salt)
      : false
  if (!matches) {
    const nextAttempts = Number(login.failed_attempts) + 1
    await getPool().query(
      `UPDATE staff_logins
       SET failed_attempts = $1::integer,
           locked_until = CASE WHEN $2::boolean THEN now() + interval '15 minutes' ELSE locked_until END,
           updated_at = now()
       WHERE staff_id = $3 AND facility_id = $4`,
      [nextAttempts, nextAttempts >= 5, login.staff_id, login.facility_id],
    )
    throw new HttpError(401, 'credenciais inválidas')
  }
  const allowed = area === 'work' ? login.work_access : login.personal_access
  if (!allowed) {
    throw new HttpError(
      403,
      area === 'work'
        ? 'esta conta não tem acesso à área de trabalho; entre na página pessoal'
        : 'esta conta não tem acesso à página pessoal; entre na área de trabalho',
    )
  }
  if (!login.must_change_password) {
    throw new HttpError(400, 'esta palavra-passe não é temporária; entre normalmente')
  }
  if (isTemporaryPasswordExpired(login.temporary_password_expires_at)) {
    throw new HttpError(
      401,
      'a palavra-passe temporária expirou; peça uma nova a quem gere os acessos',
    )
  }

  const hashed = await hashPassword(input.newPassword)
  await withTransaction(async (tx) => {
    const updated = await tx.query<{ staff_id: string }>(
      `UPDATE staff_logins
       SET password_hash = $1,
           password_salt = $2,
           must_change_password = FALSE,
           temporary_password_expires_at = NULL,
           failed_attempts = 0,
           locked_until = NULL,
           updated_at = now()
       WHERE staff_id = $3 AND facility_id = $4 AND must_change_password = TRUE
       RETURNING staff_id`,
      [hashed.password_hash, hashed.password_salt, login.staff_id, login.facility_id],
    )
    if (updated.length !== 1) throw new HttpError(401, 'credenciais inválidas')
    await writeAudit(tx, {
      facilityId: login.facility_id,
      actorStaffId: login.staff_id,
      action: 'staff.password.change_temporary',
      entityType: 'staff',
      entityId: login.staff_id,
      after: { mustChangePassword: false },
    })
  })

  const session = await createSession({
    facilityId: login.facility_id,
    staffId: login.staff_id,
    area,
  })
  return { token: session.token, facilityId: login.facility_id, staffId: login.staff_id, area }
}
