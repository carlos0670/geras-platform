import { getPool } from '../db/pool.ts'
import { withTransaction } from '../db/transaction.ts'
import { HttpError } from './http-error.ts'
import { hashPassword } from './password.ts'
import { hashToken, newOpaqueToken } from './token.ts'

const ADMIN_USERNAME = 'admin'

export async function issueInitialPasswordLink(username: string = ADMIN_USERNAME): Promise<string> {
  const found = await getPool().query<{
    staff_id: string
    facility_id: string
    password_hash: string | null
  }>(
    `SELECT staff_id, facility_id, password_hash
     FROM staff_logins
     WHERE username = $1`,
    [username],
  )
  if (found.rows.length !== 1) throw new HttpError(401, 'conta não encontrada')
  const login = found.rows[0]!
  if (login.password_hash) throw new HttpError(403, 'a palavra-passe já está definida')

  const token = newOpaqueToken()
  await getPool().query(
    `INSERT INTO password_links (facility_id, staff_id, token_hash, purpose, expires_at)
     VALUES ($1, $2, $3, 'initial_setup', now() + interval '7 days')`,
    [login.facility_id, login.staff_id, hashToken(token)],
  )
  return token
}

export async function consumePasswordLink(token: string, newPassword: string): Promise<void> {
  const tokenHash = hashToken(token)
  await withTransaction(async (tx) => {
    const links = await tx.query<{ id: string; facility_id: string; staff_id: string }>(
      `SELECT id, facility_id, staff_id
       FROM password_links
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() AND purpose = 'initial_setup'`,
      [tokenHash],
    )
    if (links.length !== 1) throw new HttpError(401, 'ligação inválida')
    const link = links[0]!
    const hashed = await hashPassword(newPassword)
    const updated = await tx.query<{ staff_id: string }>(
      `UPDATE staff_logins
       SET password_hash = $1, password_salt = $2, failed_attempts = 0, locked_until = NULL,
           must_change_password = FALSE, temporary_password_expires_at = NULL, updated_at = now()
       WHERE staff_id = $3 AND facility_id = $4 AND password_hash IS NULL
       RETURNING staff_id`,
      [hashed.password_hash, hashed.password_salt, link.staff_id, link.facility_id],
    )
    if (updated.length !== 1) throw new HttpError(403, 'a palavra-passe já está definida')
    await tx.query(
      `UPDATE password_links
       SET used_at = now()
       WHERE id = $1 AND facility_id = $2`,
      [link.id, link.facility_id],
    )
  })
}
