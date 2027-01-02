import { getPool } from '../db/pool.ts'
import { HttpError } from './http-error.ts'
import { isTemporaryPasswordExpired, verifyPassword } from './password.ts'
import { createSession, type SessionArea } from './session-middleware.ts'

const LOCK_AFTER = 5

type LoginRow = {
  staff_id: string
  facility_id: string
  password_hash: string | null
  password_salt: string | null
  work_access: boolean
  personal_access: boolean
  failed_attempts: number
  locked_until: Date | null
  must_change_password: boolean
  temporary_password_expires_at: Date | null
}

export type AuthenticateResult =
  | { mustChangePassword: false; token: string; tokenHash: string; facilityId: string; staffId: string }
  | { mustChangePassword: true; token: null; tokenHash: null; facilityId: string; staffId: string }

export async function authenticate(
  username: string,
  password: string,
  area: SessionArea,
): Promise<AuthenticateResult> {
  if (area === 'pda') {
    // ADR-0001 §3: a palavra-passe do painel não abre a área pda.
    throw new HttpError(403, 'área recusada')
  }

  const found = await getPool().query<LoginRow>(
    `SELECT staff_id, facility_id, password_hash, password_salt, work_access, personal_access,
            failed_attempts, locked_until, must_change_password, temporary_password_expires_at
     FROM staff_logins
     WHERE username = $1`,
    [username],
  )
  if (found.rows.length !== 1) {
    // ADR-0003: ator em falta não devolve dados.
    throw new HttpError(401, 'credenciais inválidas')
  }
  const login = found.rows[0]!
  if (login.locked_until && new Date(login.locked_until).getTime() > Date.now()) {
    // ADR-0003: conta bloqueada não autentica.
    throw new HttpError(401, 'credenciais inválidas')
  }

  const staff = await getPool().query<{ active: boolean }>(
    `SELECT active
     FROM staff
     WHERE id = $1 AND facility_id = $2`,
    [login.staff_id, login.facility_id],
  )
  if (staff.rows.length !== 1 || staff.rows[0]!.active !== true) {
    // ADR-0003: colaborador inativo não autentica.
    throw new HttpError(401, 'credenciais inválidas')
  }

  const matches =
    login.password_hash && login.password_salt
      ? await verifyPassword(password, login.password_hash, login.password_salt)
      : false
  if (!matches) {
    await registerFailure(login)
    // ADR-0003
    throw new HttpError(401, 'credenciais inválidas')
  }

  // Só depois da palavra-passe certa se diz que a área não está atribuída:
  // mensagem clara para a pessoa, sem vazar dados a quem não sabe a palavra-passe.
  const allowed = area === 'work' ? login.work_access : login.personal_access
  if (!allowed) {
    throw new HttpError(
      403,
      area === 'work'
        ? 'esta conta não tem acesso à área de trabalho; entre na página pessoal'
        : 'esta conta não tem acesso à página pessoal; entre na área de trabalho',
    )
  }

  await getPool().query(
    `UPDATE staff_logins
     SET failed_attempts = 0, locked_until = NULL, updated_at = now()
     WHERE staff_id = $1 AND facility_id = $2`,
    [login.staff_id, login.facility_id],
  )
  if (login.must_change_password) {
    // Temporária certa mas expirada não entra; válida obriga a trocar antes
    // de qualquer sessão utilizável existir.
    if (isTemporaryPasswordExpired(login.temporary_password_expires_at)) {
      throw new HttpError(
        401,
        'a palavra-passe temporária expirou; peça uma nova a quem gere os acessos',
      )
    }
    return {
      mustChangePassword: true,
      token: null,
      tokenHash: null,
      facilityId: login.facility_id,
      staffId: login.staff_id,
    }
  }
  const session = await createSession({
    facilityId: login.facility_id,
    staffId: login.staff_id,
    area,
  })
  return {
    mustChangePassword: false,
    token: session.token,
    tokenHash: session.tokenHash,
    facilityId: login.facility_id,
    staffId: login.staff_id,
  }
}

async function registerFailure(login: LoginRow): Promise<void> {
  const nextAttempts = Number(login.failed_attempts) + 1
  await getPool().query(
    `UPDATE staff_logins
     SET failed_attempts = $1::integer,
         locked_until = CASE WHEN $2::boolean THEN now() + interval '15 minutes' ELSE locked_until END,
         updated_at = now()
     WHERE staff_id = $3 AND facility_id = $4`,
    [nextAttempts, nextAttempts >= LOCK_AFTER, login.staff_id, login.facility_id],
  )
}
