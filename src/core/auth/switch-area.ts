import { writeAudit } from '../audit/write-audit.ts'
import { getPool } from '../db/pool.ts'
import { withTransaction } from '../db/transaction.ts'
import { HttpError } from './http-error.ts'
import { verifyPassword } from './password.ts'
import { createSession, readSession, revokeSession } from './session-middleware.ts'

export type LoginArea = 'work' | 'personal'

/**
 * Troca entre área de trabalho e página pessoal sem sair: confirma a
 * palavra-passe, revoga a sessão da área atual e cria uma sessão nova presa
 * à outra área. Sessões das duas áreas nunca coexistem no mesmo aparelho.
 */
export async function switchSessionArea(input: {
  token: string | null
  password: string
  targetArea: LoginArea
}): Promise<{ token: string; facilityId: string; staffId: string; area: LoginArea }> {
  if (!input.token) throw new HttpError(401, 'sessão inválida')
  const session = await readSession(input.token)
  if (session.area !== 'work' && session.area !== 'personal') {
    throw new HttpError(403, 'área recusada')
  }
  if (session.area === input.targetArea) {
    throw new HttpError(400, 'já está nessa área')
  }

  const found = await getPool().query<{
    password_hash: string | null
    password_salt: string | null
    work_access: boolean
    personal_access: boolean
    must_change_password: boolean
    failed_attempts: number
    locked_until: Date | null
    active: boolean
  }>(
    `SELECT l.password_hash, l.password_salt, l.work_access, l.personal_access,
            l.must_change_password, l.failed_attempts, l.locked_until, s.active
     FROM staff_logins l
     JOIN staff s ON s.id = l.staff_id AND s.facility_id = l.facility_id
     WHERE l.staff_id = $1 AND l.facility_id = $2`,
    [session.staffId, session.facilityId],
  )
  if (found.rows.length !== 1) throw new HttpError(401, 'sessão inválida')
  const login = found.rows[0]!
  if (!login.active) throw new HttpError(401, 'sessão inválida')
  if (login.locked_until && new Date(login.locked_until).getTime() > Date.now()) {
    throw new HttpError(401, 'credenciais inválidas')
  }
  if (login.must_change_password) {
    throw new HttpError(403, 'troque a palavra-passe temporária antes de continuar')
  }

  const matches =
    login.password_hash && login.password_salt
      ? await verifyPassword(input.password, login.password_hash, login.password_salt)
      : false
  if (!matches) {
    const nextAttempts = Number(login.failed_attempts) + 1
    await getPool().query(
      `UPDATE staff_logins
       SET failed_attempts = $1::integer,
           locked_until = CASE WHEN $2::boolean THEN now() + interval '15 minutes' ELSE locked_until END,
           updated_at = now()
       WHERE staff_id = $3 AND facility_id = $4`,
      [nextAttempts, nextAttempts >= 5, session.staffId, session.facilityId],
    )
    throw new HttpError(401, 'palavra-passe incorreta')
  }

  const allowed = input.targetArea === 'work' ? login.work_access : login.personal_access
  if (!allowed) {
    throw new HttpError(
      403,
      input.targetArea === 'work'
        ? 'esta conta não tem acesso à área de trabalho'
        : 'esta conta não tem acesso à página pessoal',
    )
  }

  await getPool().query(
    `UPDATE staff_logins
     SET failed_attempts = 0, locked_until = NULL, updated_at = now()
     WHERE staff_id = $1 AND facility_id = $2`,
    [session.staffId, session.facilityId],
  )
  await revokeSession(session)
  const created = await createSession({
    facilityId: session.facilityId,
    staffId: session.staffId,
    area: input.targetArea,
  })
  await withTransaction(async (tx) => {
    await writeAudit(tx, {
      facilityId: session.facilityId,
      actorStaffId: session.staffId,
      action: 'staff.session.switch_area',
      entityType: 'staff_sessions',
      entityId: created.session.id,
      after: { from: session.area, to: input.targetArea },
    })
  })
  return {
    token: created.token,
    facilityId: session.facilityId,
    staffId: session.staffId,
    area: input.targetArea,
  }
}
