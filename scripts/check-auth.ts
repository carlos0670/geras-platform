import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { authenticate } from '../src/core/auth/authenticate.ts'
import { assertLastAdminSurvives } from '../src/core/auth/last-admin.ts'
import { HttpError } from '../src/core/auth/http-error.ts'
import { consumePasswordLink, issueInitialPasswordLink } from '../src/core/auth/password-link.ts'
import { hashPassword, verifyPassword } from '../src/core/auth/password.ts'
import { requirePermission } from '../src/core/auth/require-permission.ts'
import { createSession, readSession, sessionTtlMs } from '../src/core/auth/session-middleware.ts'
import { hashToken } from '../src/core/auth/token.ts'
import { closePool, getPool } from '../src/core/db/index.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const source = readFileSync(new URL('../src/core/auth/authenticate.ts', import.meta.url), 'utf8')
if (source.includes('ENABLE_DEV_AUTH') || source.includes('enableDevAuth') || source.includes('switchBadge')) {
  throw new Error('a autenticação não pode abrir sessão pela flag de dev')
}

assertLastAdminSurvives({ activeAdminCount: 2, targetIsActiveAdmin: true, willRemainActiveAdmin: false })
assertLastAdminSurvives({ activeAdminCount: 1, targetIsActiveAdmin: true, willRemainActiveAdmin: true })
let lastAdminBlocked = false
try {
  assertLastAdminSurvives({ activeAdminCount: 1, targetIsActiveAdmin: true, willRemainActiveAdmin: false })
} catch {
  lastAdminBlocked = true
}
if (!lastAdminBlocked) throw new Error('o último admin devia ser recusado')

let weakBlocked = false
try {
  await hashPassword('fraca')
} catch (error) {
  weakBlocked = error instanceof HttpError && error.status === 400
}
if (!weakBlocked) throw new Error('palavra-passe fraca devia ser recusada')
const hashed = await hashPassword('Forte!2026')
if (!(await verifyPassword('Forte!2026', hashed.password_hash, hashed.password_salt))) {
  throw new Error('scrypt não verificou a palavra-passe boa')
}

const admin = await getPool().query<{ password_hash: string | null }>(
  `SELECT password_hash FROM staff_logins WHERE facility_id = $1 AND username = 'admin'`,
  [FACILITY_ID],
)
if (admin.rows.length !== 1) throw new Error('admin do seed não encontrado')
if (!admin.rows[0]?.password_hash) {
  const token = await issueInitialPasswordLink('admin')
  let weakLink = false
  try {
    await consumePasswordLink(token, 'fraca')
  } catch (error) {
    weakLink = error instanceof HttpError && error.status === 400
  }
  if (!weakLink) throw new Error('a ligação devia recusar palavra-passe fraca')
  const password = `Aa1!${randomBytes(9).toString('base64url')}`
  await consumePasswordLink(token, password)
  writeFileSync('/tmp/geras-admin-password', password, { mode: 0o600 })
}

const password = readFileSync('/tmp/geras-admin-password', 'utf8').trim()
const session = await authenticate('admin', password, 'work')
if (session.mustChangePassword || !session.token) throw new Error('admin não devia estar com temporária por trocar')
if (session.token === session.tokenHash) throw new Error('o cookie e o token_hash coincidem')
const stored = await getPool().query<{ token_hash: string }>(
  `SELECT token_hash FROM staff_sessions WHERE facility_id = $1 AND token_hash = $2`,
  [session.facilityId, hashToken(session.token)],
)
if (stored.rows[0]?.token_hash !== session.tokenHash || stored.rows[0]?.token_hash === session.token) {
  throw new Error('a base não guardou só o hash')
}

let wrote = false
let missingStatus = 0
try {
  await requirePermission({
    token: null,
    area: 'work',
    permission: 'dashboard.view',
    write: async () => {
      wrote = true
    },
  })
} catch (error) {
  missingStatus = error instanceof HttpError ? error.status : 0
}
if (missingStatus !== 401 || wrote) throw new Error('pedido sem cookie devia ser 401 sem escrita')

let areaStatus = 0
wrote = false
try {
  await requirePermission({
    token: session.token,
    area: 'personal',
    permission: 'dashboard.view',
    write: async () => {
      wrote = true
    },
  })
} catch (error) {
  areaStatus = error instanceof HttpError ? error.status : 0
}
if (areaStatus !== 403 || wrote) throw new Error('área errada devia ser 403 sem escrita')

const probe = randomBytes(4).toString('hex')
const role = await getPool().query<{ id: string }>(
  `INSERT INTO roles (facility_id, code, name, is_system)
   VALUES ($1, $2, 'Sonda', FALSE)
   RETURNING id`,
  [FACILITY_ID, `probe_${probe}`],
)
const roleId = role.rows[0]!.id
const staff = await getPool().query<{ id: string }>(
  `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on, active)
   VALUES ($1, $2, $3, 'Sonda', DATE '2026-12-05', TRUE)
   RETURNING id`,
  [FACILITY_ID, roleId, `PROBE-${probe}`],
)
const staffId = staff.rows[0]!.id
const probePassword = 'Sonda!2026'
const probeHash = await hashPassword(probePassword)
await getPool().query(
  `INSERT INTO staff_logins (staff_id, facility_id, username, password_hash, password_salt, work_access, personal_access)
   VALUES ($1, $2, $3, $4, $5, TRUE, FALSE)`,
  [staffId, FACILITY_ID, `probe_${probe}`, probeHash.password_hash, probeHash.password_salt],
)

try {
  const probeSession = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
  wrote = false
  let denied = 0
  try {
    await requirePermission({
      token: probeSession.token,
      area: 'work',
      permission: 'dashboard.view',
      write: async () => {
        wrote = true
      },
    })
  } catch (error) {
    denied = error instanceof HttpError ? error.status : 0
  }
  if (denied !== 403 || wrote) throw new Error('sessão sem permissão devia ser 403 sem escrita')

  for (let attempt = 0; attempt < 5; attempt += 1) {
    let status = 0
    let detail = ''
    try {
      await authenticate(`probe_${probe}`, 'errada!A1', 'work')
    } catch (error) {
      status = error instanceof HttpError ? error.status : 0
      detail = error instanceof Error ? error.message : String(error)
    }
    if (status !== 401) {
      throw new Error(`falha de palavra-passe devia ser 401, veio ${status} ${detail}`)
    }
  }
  let locked = 0
  try {
    await authenticate(`probe_${probe}`, probePassword, 'work')
  } catch (error) {
    locked = error instanceof HttpError ? error.status : 0
  }
  if (locked !== 401) throw new Error('a conta devia continuar bloqueada')

  const settings = { desktop_idle_minutes: 20, personal_idle_minutes: 480, pda_idle_minutes: 5 }
  const pda = sessionTtlMs('pda', settings)
  const desk = sessionTtlMs('work', settings)
  const personal = sessionTtlMs('personal', settings)
  if (pda !== 5 * 60_000 || desk !== 20 * 60_000 || personal !== 480 * 60_000) {
    throw new Error('TTL de trabalho, pessoal e pda misturados')
  }
  const pdaSession = await createSession({ facilityId: FACILITY_ID, staffId, area: 'pda' })
  const before = await getPool().query<{ expires_at: Date }>(
    `SELECT expires_at FROM staff_sessions WHERE id = $1 AND facility_id = $2`,
    [pdaSession.session.id, FACILITY_ID],
  )
  await readSession(pdaSession.token)
  const after = await getPool().query<{ expires_at: Date }>(
    `SELECT expires_at FROM staff_sessions WHERE id = $1 AND facility_id = $2`,
    [pdaSession.session.id, FACILITY_ID],
  )
  if (new Date(before.rows[0]!.expires_at).getTime() !== new Date(after.rows[0]!.expires_at).getTime()) {
    throw new Error('a área pda não devia deslizar o prazo')
  }
} finally {
  await getPool().query(`DELETE FROM staff WHERE id = $1 AND facility_id = $2`, [staffId, FACILITY_ID])
  await getPool().query(`DELETE FROM roles WHERE id = $1 AND facility_id = $2`, [roleId, FACILITY_ID])
  await closePool()
}

console.log('auth ok')
