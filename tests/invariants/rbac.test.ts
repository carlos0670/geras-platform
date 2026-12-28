import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { authenticate } from '../../src/core/auth/authenticate.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { assertLastAdminSurvives } from '../../src/core/auth/last-admin.ts'
import { hashPassword } from '../../src/core/auth/password.ts'
import { requirePermission } from '../../src/core/auth/require-permission.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { PERMISSIONS, ROLE_CODES } from '../../src/core/rbac/permissions.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'

function permissionsFromMarkdown(markdown: string): string[] {
  return [...markdown.matchAll(/^\| `([a-z0-9_.]+)` \|/gm)].map((match) => match[1] ?? '')
}

function grantsFromMarkdown(markdown: string): Map<string, Set<string>> {
  const roles = [...ROLE_CODES]
  const grants = new Map<string, Set<string>>(roles.map((role) => [role, new Set()]))
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('| `')) continue
    const cells = line.split('|').slice(1).map((cell) => cell.trim())
    const permission = cells[0]?.replaceAll('`', '') ?? ''
    const marks = cells.slice(2, 11)
    marks.forEach((mark, index) => {
      const role = roles[index]
      if (mark === '✓' && role) grants.get(role)?.add(permission)
    })
  }
  return grants
}

after(async () => {
  await closePool()
})

test('ADR-0003: contexto de trabalho fail-closed por facility', () => {
  // ADR-0003
  const source = readFileSync('src/core/auth/work-context.ts', 'utf8')
  const logout = readFileSync('src/core/auth/login.ts', 'utf8')
  const sessions = readFileSync('src/core/auth/session-middleware.ts', 'utf8')
  assert.match(source, /facility_id = \$2/)
  assert.match(source, /actor\.active !== true/)
  assert.equal(/role\s*===/.test(source), false)
  assert.match(sessions, /WHERE id = \$1 AND facility_id = \$2/)
  assert.match(logout, /revokeSession/)
  assert.match(logout, /deleteCookie/)
  assert.match(logout, /setResponseStatus\(403\)/)
})

test('ADR-0003: catálogo, 401/403, flag e último admin', async () => {
  // ADR-0003
  const markdown = readFileSync('docs/RBAC.md', 'utf8')
  const seed = readFileSync('db/seed/0001_minimo.sql', 'utf8')
  const fromMarkdown = permissionsFromMarkdown(markdown)
  const fromCode = [...PERMISSIONS]
  const fromSeed = [...seed.matchAll(/'([a-z0-9_.]+)'\)(?:,|;)/g)]
    .map((match) => match[1] ?? '')
    .filter((value) => value.includes('.'))
  assert.equal(fromCode.length, 60)
  assert.deepEqual(fromCode, fromMarkdown)
  assert.deepEqual(new Set(fromSeed), new Set(fromCode))
  assert.deepEqual([...ROLE_CODES], [
    'admin',
    'direcao',
    'enfermagem',
    'aad',
    'rececao',
    'financeiro',
    'manutencao',
    'chefia_cuidados',
    'rh',
  ])
  for (const code of ROLE_CODES) assert.match(seed, new RegExp(`'${code}'`))

  const markdownGrants = grantsFromMarkdown(markdown)
  const seedGrants = [...seed.matchAll(/'([0-9a-f-]{36})', '([a-z0-9_.]+)'\)/g)]
  const roleById = new Map<string, string>()
  for (const match of seed.matchAll(/'([0-9a-f-]{36})', '([a-z_]+)', '/g)) {
    const id = match[1] ?? ''
    const code = match[2] ?? ''
    if ((ROLE_CODES as readonly string[]).includes(code)) roleById.set(id, code)
  }
  assert.equal(seedGrants.length, 206)
  for (const match of seedGrants) {
    const role = roleById.get(match[1] ?? '')
    const permission = match[2] ?? ''
    assert.equal(markdownGrants.get(role ?? '')?.has(permission), true, `${role} ${permission}`)
  }
  const overtime = seedGrants.filter((match) => match[2] === 'rh.overtime.approve')
  assert.deepEqual(overtime.map((match) => roleById.get(match[1] ?? '')), ['admin', 'rh'])

  const authSource = readFileSync('src/core/auth/authenticate.ts', 'utf8')
  assert.equal(authSource.includes('ENABLE_DEV_AUTH'), false)
  assert.equal(authSource.includes('enableDevAuth'), false)

  let wrote = false
  await assert.rejects(
    () =>
      requirePermission({
        token: null,
        area: 'work',
        permission: 'dashboard.view',
        write: async () => {
          wrote = true
        },
      }),
    (error: unknown) => error instanceof HttpError && error.status === 401,
  )
  assert.equal(wrote, false)

  assert.throws(
    () => assertLastAdminSurvives({ activeAdminCount: 1, targetIsActiveAdmin: true, willRemainActiveAdmin: false }),
    /último admin/,
  )
  assertLastAdminSurvives({ activeAdminCount: 1, targetIsActiveAdmin: true, willRemainActiveAdmin: true })

  const probe = randomBytes(4).toString('hex')
  const role = await getPool().query<{ id: string }>(
    `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sonda', FALSE) RETURNING id`,
    [FACILITY_ID, `probe_${probe}`],
  )
  const roleId = role.rows[0]!.id
  const staff = await getPool().query<{ id: string }>(
    `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, 'Sonda', DATE '2026-12-05') RETURNING id`,
    [FACILITY_ID, roleId, `PROBE-${probe}`],
  )
  const staffId = staff.rows[0]!.id
  const password = await hashPassword('Sonda!2026')
  await getPool().query(
    `INSERT INTO staff_logins (staff_id, facility_id, username, password_hash, password_salt, work_access)
     VALUES ($1, $2, $3, $4, $5, TRUE)`,
    [staffId, FACILITY_ID, `probe_${probe}`, password.password_hash, password.password_salt],
  )
  try {
    const session = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
    wrote = false
    await assert.rejects(
      () =>
        requirePermission({
          token: session.token,
          area: 'work',
          permission: 'dashboard.view',
          write: async () => {
            wrote = true
          },
        }),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
    assert.equal(wrote, false)
    await assert.rejects(
      () => authenticate(`probe_${probe}`, 'errada!A1', 'work'),
      (error: unknown) => error instanceof HttpError && error.status === 401,
    )
  } finally {
    await getPool().query(`DELETE FROM staff WHERE id = $1 AND facility_id = $2`, [staffId, FACILITY_ID])
    await getPool().query(`DELETE FROM roles WHERE id = $1 AND facility_id = $2`, [roleId, FACILITY_ID])
  }
})
