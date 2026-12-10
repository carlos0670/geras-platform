import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { resetEnvCache } from '../../src/config/env.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { performWorkLogout } from '../../src/core/auth/logout.ts'
import { createSession, readSession, SESSION_COOKIE } from '../../src/core/auth/session-middleware.ts'
import { hashToken } from '../../src/core/auth/token.ts'
import { loadWorkContext } from '../../src/core/auth/work-context.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import {
  assertQaEnabled,
  listQaStaffForFacility,
  QA_ORIGIN_COOKIE,
  restoreQaOriginSession,
  switchQaStaffSession,
} from '../../src/core/qa/service.ts'
import { resolveQaBuildConfig } from '../../vite.config.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const NURSE_ROLE_ID = '00000000-0000-4000-8000-000000000012'
const OTHER_FACILITY_ID = '00000000-0000-4000-8000-0000000000fa'

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const info = statSync(full)
    if (info.isDirectory()) out.push(...walkFiles(full))
    else out.push(full)
  }
  return out
}

test('ADR-0011: camada QA falha sempre fechada em produção', async () => {
  const previousAppEnv = process.env.APP_ENV
  const previousDevAuth = process.env.ENABLE_DEV_AUTH
  try {
    process.env.APP_ENV = 'production'
    process.env.ENABLE_DEV_AUTH = 'false'
    resetEnvCache()

    assert.throws(
      () => assertQaEnabled(false),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    )
    assert.throws(
      () => assertQaEnabled(true),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    )

    await assert.rejects(
      () =>
        switchQaStaffSession({
          currentToken: null,
          originToken: null,
          targetStaffId: ADMIN_ID,
          compiled: true,
        }),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    )

    await assert.rejects(
      () =>
        restoreQaOriginSession({
          currentToken: null,
          originToken: null,
          compiled: true,
        }),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    )
  } finally {
    if (previousAppEnv === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = previousAppEnv
    if (previousDevAuth === undefined) delete process.env.ENABLE_DEV_AUTH
    else process.env.ENABLE_DEV_AUTH = previousDevAuth
    resetEnvCache()
  }
})

test('ADR-0011: resolveQaBuildConfig blinda vite build contra .env e recusa produção + QA', () => {
  assert.deepEqual(
    resolveQaBuildConfig({
      command: 'build',
      explicitBuildQa: undefined,
      env: { BUILD_QA_LAYER: 'true', APP_ENV: 'development' },
    }),
    { buildQaLayer: false },
  )

  assert.throws(
    () =>
      resolveQaBuildConfig({
        command: 'build',
        explicitBuildQa: 'true',
        env: { APP_ENV: 'production' },
      }),
    /BUILD_QA_LAYER=true é recusado quando APP_ENV=production/,
  )

  assert.deepEqual(
    resolveQaBuildConfig({
      command: 'serve',
      explicitBuildQa: undefined,
      env: { BUILD_QA_LAYER: 'true', APP_ENV: 'development' },
    }),
    { buildQaLayer: true },
  )

  assert.throws(
    () =>
      resolveQaBuildConfig({
        command: 'serve',
        explicitBuildQa: 'true',
        env: { APP_ENV: 'production' },
      }),
    /BUILD_QA_LAYER=true é recusado quando APP_ENV=production/,
  )
})

test('ADR-0011: vite build:test recusa executar quando APP_ENV=production', () => {
  const run = spawnSync('npm', ['run', 'build:test'], {
    env: { ...process.env, APP_ENV: 'production', ENABLE_DEV_AUTH: 'false' },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  assert.notEqual(run.status, 0)
  assert.match(run.stderr + run.stdout, /BUILD_QA_LAYER=true é recusado quando APP_ENV=production/)
})

test('ADR-0011: seed-demo recusa executar quando APP_ENV=production', () => {
  const run = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'scripts/seed-demo.ts'],
    {
      env: { ...process.env, APP_ENV: 'production' },
      encoding: 'utf8',
    },
  )
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /APP_ENV=production/)
})

test('ADR-0011: scripts multiplataforma e higiene Docker (.dockerignore)', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>
  }
  for (const name of ['build', 'build:test', 'dev:test'] as const) {
    const cmd = pkg.scripts[name] ?? ''
    assert.equal(cmd.startsWith('BUILD_QA_LAYER='), false, `script ${name} não pode depender de sintaxe POSIX`)
    assert.match(cmd, /scripts\/run-vite\.ts/)
  }

  const dockerignore = readFileSync('.dockerignore', 'utf8')
  const lines = dockerignore.split(/\r?\n/).map((line) => line.trim())
  assert.ok(lines.includes('.env'))
  assert.ok(lines.includes('.env.*'))
  assert.ok(lines.includes('!.env.example'))
  assert.ok(lines.includes('geras-platform-export.txt'))
  assert.ok(lines.includes('*-export.txt'))

  const dockerfile = readFileSync('Dockerfile', 'utf8')
  const argIdx = dockerfile.indexOf('ARG BUILD_QA_LAYER=false')
  const envIdx = dockerfile.indexOf('ENV BUILD_QA_LAYER=$BUILD_QA_LAYER')
  const buildIdx = dockerfile.indexOf('RUN npm run build')
  assert.ok(argIdx !== -1 && envIdx > argIdx && buildIdx > envIdx, 'Dockerfile deve declarar BUILD_QA_LAYER=false antes de npm run build')

  const compose = readFileSync('docker-compose.yml', 'utf8')
  assert.match(compose, /BUILD_QA_LAYER:\s*["']?true["']?/)
  assert.match(compose, /ENABLE_DEV_AUTH:\s*["']?true["']?/)
  assert.match(compose, /env_file:/)
  assert.match(compose, /npm run dev:test/)

  const loginSource = readFileSync('src/core/auth/login.ts', 'utf8')
  const occurrences = [...loginSource.matchAll(/geras_qa_origin/g)]
  assert.equal(occurrences.length, 1)
  assert.match(loginSource, /__BUILD_QA_LAYER__/)
})

test('ADR-0011: Ver como cria sessão real sem senha, respeita tenant, restaura e revoga no logout', async () => {
  const previousAppEnv = process.env.APP_ENV
  const previousDevAuth = process.env.ENABLE_DEV_AUTH
  const pool = getPool()
  const probe = randomBytes(3).toString('hex')
  const nurseId = randomUUID()
  const inactiveId = randomUUID()
  const otherRoleId = randomUUID()
  const otherStaffId = randomUUID()
  const createdSessionTokens: string[] = []

  try {
    process.env.APP_ENV = 'test'
    process.env.ENABLE_DEV_AUTH = 'true'
    resetEnvCache()

    await pool.query(
      `INSERT INTO staff (id, facility_id, role_id, badge_code, full_name, job_title, hired_on, active)
       VALUES
         ($1, $2, $3, $4, $5, 'Enfermagem', DATE '2026-12-01', TRUE),
         ($6, $2, $3, $7, $8, 'Enfermagem', DATE '2026-12-01', FALSE)`,
      [
        nurseId,
        FACILITY_ID,
        NURSE_ROLE_ID,
        `QA-N-${probe}`,
        `Enf QA ${probe}`,
        inactiveId,
        `QA-I-${probe}`,
        `Inativo QA ${probe}`,
      ],
    )
    await pool.query(
      `INSERT INTO staff_logins (staff_id, facility_id, username, password_hash, password_salt, work_access)
       VALUES ($1, $2, $3, NULL, NULL, FALSE)`,
      [nurseId, FACILITY_ID, `qa_nurse_${probe}`],
    )

    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [
      OTHER_FACILITY_ID,
      'Lar Outro QA',
    ])
    await pool.query(
      `INSERT INTO facility_settings (facility_id) VALUES ($1) ON CONFLICT (facility_id) DO NOTHING`,
      [OTHER_FACILITY_ID],
    )
    await pool.query(
      `INSERT INTO roles (id, facility_id, code, name, is_system)
       VALUES ($1, $2, $3, 'Enfermagem', FALSE)`,
      [otherRoleId, OTHER_FACILITY_ID, `enf_qa_${probe}`],
    )
    await pool.query(
      `INSERT INTO staff (id, facility_id, role_id, badge_code, full_name, hired_on, active)
       VALUES ($1, $2, $3, $4, $5, DATE '2026-12-01', TRUE)`,
      [otherStaffId, OTHER_FACILITY_ID, otherRoleId, `QA-O-${probe}`, `Outro QA ${probe}`],
    )

    const listed = await listQaStaffForFacility(FACILITY_ID)
    assert.ok(listed.some((item) => item.id === nurseId && item.groupLabel === 'Enfermagem'))
    assert.equal(listed.some((item) => item.id === inactiveId), false)
    assert.equal(listed.some((item) => item.id === otherStaffId), false)

    const origin = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
    createdSessionTokens.push(origin.token)

    await assert.rejects(
      () =>
        switchQaStaffSession({
          currentToken: origin.token,
          originToken: null,
          targetStaffId: inactiveId,
          compiled: true,
        }),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    )

    await assert.rejects(
      () =>
        switchQaStaffSession({
          currentToken: origin.token,
          originToken: null,
          targetStaffId: otherStaffId,
          compiled: true,
        }),
      (err: unknown) => err instanceof HttpError && err.status === 403,
    )

    // Selecionar a própria conta sem impersonation ativa é um no-op limpo
    const selfNoop = await switchQaStaffSession({
      currentToken: origin.token,
      originToken: null,
      targetStaffId: ADMIN_ID,
      compiled: true,
    })
    assert.equal(selfNoop.noop, true)
    assert.equal(selfNoop.nextSessionToken, origin.token)
    assert.equal(selfNoop.originTokenToKeep, null)
    await readSession(origin.token)

    // Troca para colaborador ativo com password_hash = NULL e valida permissões reais da base
    const switched = await switchQaStaffSession({
      currentToken: origin.token,
      originToken: null,
      targetStaffId: nurseId,
      compiled: true,
    })
    createdSessionTokens.push(switched.nextSessionToken)
    assert.equal(switched.noop, false)
    assert.equal(switched.originTokenToKeep, origin.token)

    const nurseCtx = await loadWorkContext(switched.nextSessionToken)
    assert.equal(nurseCtx.authenticated, true)
    if (nurseCtx.authenticated) {
      assert.equal(nurseCtx.staff.id, nurseId)
      assert.ok(nurseCtx.permissions.includes('clinica.nursing.view'))
      assert.equal(nurseCtx.permissions.includes('config.facility.manage'), false)
    }

    // Selecionar a conta original pelo dropdown restaura e limpa a origem
    const backViaSelect = await switchQaStaffSession({
      currentToken: switched.nextSessionToken,
      originToken: switched.originTokenToKeep,
      targetStaffId: ADMIN_ID,
      compiled: true,
    })
    assert.equal(backViaSelect.noop, false)
    assert.equal(backViaSelect.nextSessionToken, origin.token)
    assert.equal(backViaSelect.originTokenToKeep, null)
    await assert.rejects(
      () => readSession(switched.nextSessionToken),
      (err: unknown) => err instanceof HttpError && err.status === 401,
    )

    // Troca novamente e restaura pelo botão dedicado ("Voltar à minha conta")
    const switched2 = await switchQaStaffSession({
      currentToken: origin.token,
      originToken: null,
      targetStaffId: nurseId,
      compiled: true,
    })
    createdSessionTokens.push(switched2.nextSessionToken)

    const restored = await restoreQaOriginSession({
      currentToken: switched2.nextSessionToken,
      originToken: switched2.originTokenToKeep,
      compiled: true,
    })
    assert.equal(restored.restoredToken, origin.token)
    await assert.rejects(
      () => readSession(switched2.nextSessionToken),
      (err: unknown) => err instanceof HttpError && err.status === 401,
    )

    const restoredCtx = await loadWorkContext(origin.token)
    assert.equal(restoredCtx.authenticated, true)
    if (restoredCtx.authenticated) {
      assert.equal(restoredCtx.staff.id, ADMIN_ID)
      assert.ok(restoredCtx.permissions.includes('config.facility.manage'))
    }

    // Logout durante impersonation revoga ambas as sessões na DB e apaga ambas as cookies com maxAge=0
    const switched3 = await switchQaStaffSession({
      currentToken: origin.token,
      originToken: null,
      targetStaffId: nurseId,
      compiled: true,
    })
    createdSessionTokens.push(switched3.nextSessionToken)

    const cookieJar = new Map<string, string>([
      [SESSION_COOKIE, switched3.nextSessionToken],
      [QA_ORIGIN_COOKIE, switched3.originTokenToKeep ?? ''],
    ])
    const deletedCookies: Array<{ name: string; maxAge?: number }> = []
    await performWorkLogout({
      getCookie: (name) => cookieJar.get(name),
      deleteCookie: (name, options) => {
        deletedCookies.push({ name, maxAge: options?.maxAge })
        cookieJar.delete(name)
      },
      qaOriginCookieName: QA_ORIGIN_COOKIE,
    })

    assert.deepEqual(deletedCookies, [
      { name: SESSION_COOKIE, maxAge: 0 },
      { name: QA_ORIGIN_COOKIE, maxAge: 0 },
    ])
    await assert.rejects(
      () => readSession(switched3.nextSessionToken),
      (err: unknown) => err instanceof HttpError && err.status === 401,
    )
    await assert.rejects(
      () => readSession(origin.token),
      (err: unknown) => err instanceof HttpError && err.status === 401,
    )

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_log
       WHERE facility_id = $1
         AND action IN ('qa.impersonate.start', 'qa.impersonate.stop')
         AND (after_json->>'targetStaffId' = $2 OR after_json->>'fromStaffId' = $2)`,
      [FACILITY_ID, nurseId],
    )
    assert.ok(audit.rows.some((row) => row.action === 'qa.impersonate.start'))
    assert.ok(audit.rows.some((row) => row.action === 'qa.impersonate.stop'))
  } finally {
    const tokenHashes = createdSessionTokens.map((token) => hashToken(token))
    if (tokenHashes.length > 0) {
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND token_hash = ANY($2::text[])`, [
        FACILITY_ID,
        tokenHashes,
      ])
    }
    await pool.query(
      `DELETE FROM audit_log
       WHERE facility_id = $1
         AND action IN ('qa.impersonate.start', 'qa.impersonate.stop')
         AND (after_json->>'targetStaffId' = $2 OR after_json->>'fromStaffId' = $2)`,
      [FACILITY_ID, nurseId],
    )
    await pool.query(`DELETE FROM staff_logins WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, nurseId])
    await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id IN ($2, $3)`, [FACILITY_ID, nurseId, inactiveId])
    await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = $2`, [OTHER_FACILITY_ID, otherStaffId])
    await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [OTHER_FACILITY_ID, otherRoleId])
    await pool.query(`DELETE FROM facility_settings WHERE facility_id = $1`, [OTHER_FACILITY_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_FACILITY_ID])

    if (previousAppEnv === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = previousAppEnv
    if (previousDevAuth === undefined) delete process.env.ENABLE_DEV_AUTH
    else process.env.ENABLE_DEV_AUTH = previousDevAuth
    resetEnvCache()
  }
})

test('ADR-0011: build:test inclui camada QA na UI sem vazar pg, sessões nem env de servidor para dist/client', () => {
  const build = spawnSync('npm', ['run', 'build:test'], {
    env: { ...process.env, APP_ENV: 'development', ENABLE_DEV_AUTH: 'true' },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  assert.equal(build.status, 0, build.stderr || build.stdout)

  const clientFiles = walkFiles('dist/client').filter((file) => /\.(js|mjs|cjs)$/.test(file))
  assert.ok(clientFiles.length > 0, 'dist/client deve conter bundles cliente')
  let sawQaBanner = false
  for (const file of clientFiles) {
    const content = readFileSync(file, 'utf8')
    if (content.includes('AMBIENTE DE TESTE')) sawQaBanner = true
    assert.equal(content.includes('pg-pool'), false, `${file} vazou pg-pool para o cliente`)
    assert.equal(content.includes('staff_sessions'), false, `${file} vazou staff_sessions para o cliente`)
    assert.equal(content.includes('SECRETS_MASTER_KEY'), false, `${file} vazou SECRETS_MASTER_KEY para o cliente`)
    assert.equal(content.includes('APP_ENV=production'), false, `${file} vazou validação env.ts para o cliente`)
  }
  assert.equal(sawQaBanner, true, 'dist/client de build:test deve conter a tarja QA')
})

test('ADR-0011: bundle de produção (npm run build) remove fisicamente src/core/qa mesmo com BUILD_QA_LAYER=true no caller env', () => {
  const build = spawnSync('npm', ['run', 'build'], {
    env: { ...process.env, BUILD_QA_LAYER: 'true' },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  assert.equal(build.status, 0, build.stderr || build.stdout)

  const distFiles = walkFiles('dist').filter((file) => /\.(js|mjs|cjs)$/.test(file))
  assert.ok(distFiles.length > 0, 'dist deve conter bundles compilados')
  for (const file of distFiles) {
    const content = readFileSync(file, 'utf8')
    assert.equal(content.includes('AMBIENTE DE TESTE'), false, `${file} ainda contém texto de QA`)
    assert.equal(content.includes('src/core/qa'), false, `${file} ainda referencia src/core/qa`)
    assert.equal(content.includes('geras_qa_origin'), false, `${file} ainda contém cookie de QA`)
    assert.equal(content.includes('impersonateStaff'), false, `${file} ainda contém impersonateStaff`)
    assert.equal(content.includes('loadQaState'), false, `${file} ainda contém loadQaState`)
  }

  const clientFiles = walkFiles('dist/client').filter((file) => /\.(js|mjs|cjs)$/.test(file))
  for (const file of clientFiles) {
    const content = readFileSync(file, 'utf8')
    assert.equal(content.includes('pg-pool'), false, `${file} vazou pg-pool para o cliente`)
    assert.equal(content.includes('staff_sessions'), false, `${file} vazou staff_sessions para o cliente`)
    assert.equal(content.includes('SECRETS_MASTER_KEY'), false, `${file} vazou SECRETS_MASTER_KEY para o cliente`)
    assert.equal(content.includes('APP_ENV=production'), false, `${file} vazou validação env.ts para o cliente`)
  }
})

after(async () => {
  await closePool()
})
