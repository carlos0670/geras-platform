import { getPool } from '../db/pool.ts'
import { HttpError } from './http-error.ts'
import { verifyPassword } from './password.ts'

type AuthorizerRow = {
  staff_id: string
  full_name: string
  password_hash: string | null
  password_salt: string | null
  failed_attempts: number
  locked_until: Date | null
}

/**
 * Segunda autorização real para reabrir um fecho: outra pessoa, ativa, com a
 * permissão exigida, a confirmar com a própria palavra-passe. Nunca basta
 * escolher um nome numa lista.
 */
export async function verifySecondAuthorizer(input: {
  facilityId: string
  actorStaffId: string
  authorizerStaffId: string
  password: string
  permission: string
}): Promise<{ staffId: string; fullName: string }> {
  if (input.authorizerStaffId === input.actorStaffId) {
    throw new HttpError(403, 'a segunda autorização tem de ser de outra pessoa')
  }
  const found = await getPool().query<AuthorizerRow>(
    `SELECT s.id AS staff_id, s.full_name, l.password_hash, l.password_salt,
            l.failed_attempts, l.locked_until
     FROM staff s
     JOIN staff_logins l ON l.staff_id = s.id AND l.facility_id = s.facility_id
     JOIN role_permissions rp ON rp.role_id = s.role_id AND rp.facility_id = s.facility_id
     WHERE s.facility_id = $1 AND s.id = $2 AND s.active = TRUE
       AND l.work_access = TRUE AND rp.permission = $3`,
    [input.facilityId, input.authorizerStaffId, input.permission],
  )
  const authorizer = found.rows[0]
  if (!authorizer || (authorizer.locked_until && new Date(authorizer.locked_until).getTime() > Date.now())) {
    throw new HttpError(403, 'segunda autorização inválida')
  }
  const matches =
    authorizer.password_hash && authorizer.password_salt
      ? await verifyPassword(input.password, authorizer.password_hash, authorizer.password_salt)
      : false
  if (!matches) {
    const attempts = Number(authorizer.failed_attempts) + 1
    await getPool().query(
      `UPDATE staff_logins
       SET failed_attempts = $1::integer,
           locked_until = CASE WHEN $2::boolean THEN now() + interval '15 minutes' ELSE locked_until END,
           updated_at = now()
       WHERE staff_id = $3 AND facility_id = $4`,
      [attempts, attempts >= 5, authorizer.staff_id, input.facilityId],
    )
    throw new HttpError(403, 'segunda autorização inválida')
  }
  await getPool().query(
    `UPDATE staff_logins SET failed_attempts = 0, locked_until = NULL, updated_at = now()
     WHERE staff_id = $1 AND facility_id = $2`,
    [authorizer.staff_id, input.facilityId],
  )
  return { staffId: authorizer.staff_id, fullName: authorizer.full_name }
}


export async function listSecondAuthorizers(input: {
  facilityId: string
  permission: string
}): Promise<Array<{ staffId: string; fullName: string }>> {
  const found = await getPool().query<{ staff_id: string; full_name: string }>(
    `SELECT DISTINCT s.id AS staff_id, s.full_name
     FROM staff s
     JOIN staff_logins l ON l.staff_id = s.id AND l.facility_id = s.facility_id
     JOIN role_permissions rp ON rp.role_id = s.role_id AND rp.facility_id = s.facility_id
     WHERE s.facility_id = $1 AND s.active = TRUE
       AND l.work_access = TRUE AND rp.permission = $2
     ORDER BY s.full_name`,
    [input.facilityId, input.permission],
  )
  return found.rows.map((row) => ({ staffId: row.staff_id, fullName: row.full_name }))
}
