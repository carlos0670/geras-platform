import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { resetEnvCache } from '../../src/config/env.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession, readSession } from '../../src/core/auth/session-middleware.ts'
import { loadWorkContext } from '../../src/core/auth/work-context.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import {
  assertQaEnabled,
  listQaStaffForFacility,
  restoreQaOriginSession,
  switchQaStaffSession,
} from '../../src/core/qa/impersonation.ts'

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

test('ADR-0011: vite build:test recusa executar quando APP_ENV=production', () => {
  const run = spawnSync('npm', ['run', 'build:test'], {
    env: { ...process.env, APP_ENV: 'production', ENABLE_DEV_AUTH: 'false' },
    encoding: 'utf8',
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

test('ADR-0011: Ver como cria sessão real sem senha, respeita tenant e restaura conta original com auditoria', async () => {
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
      (err: unknown) => err instanceof HttpError && err.status === 400,
    )

    await assert.rejects(
      () =>
        switchQaStaffSession({
          currentToken: origin.token,
          originToken: null,
          targetStaffId: otherStaffId,
          compiled: true,
        }),
      (err: unknown) => err instanceof HttpError && err.status === 400,
    )

    // Troca para colaborador ativo SEM login/password_hash e valida permissões reais da base
    const switched = await switchQaStaffSession({
      currentToken: origin.token,
      originToken: null,
      targetStaffId: nurseId,
      compiled: true,
    })
    createdSessionTokens.push(switched.nextSessionToken)
    assert.equal(switched.originTokenToKeep, origin.token)

    const nurseCtx = await loadWorkContext(switched.nextSessionToken)
    assert.equal(nurseCtx.authenticated, true)
    if (nurseCtx.authenticated) {
      assert.equal(nurseCtx.staff.id, nurseId)
      assert.ok(nurseCtx.permissions.includes('clinica.nursing.view'))
      assert.equal(nurseCtx.permissions.includes('config.facility.manage'), false)
    }

    // Selecionar a conta original pelo dropdown também restaura e limpa a origem
    const backViaSelect = await switchQaStaffSession({
      currentToken: switched.nextSessionToken,
      originToken: switched.originTokenToKeep,
      targetStaffId: ADMIN_ID,
      compiled: true,
    })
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
    await pool.query(
      `DELETE FROM audit_log
       WHERE facility_id = $1
         AND action IN ('qa.impersonate.start', 'qa.impersonate.stop')
         AND (after_json->>'targetStaffId' = $2 OR after_json->>'fromStaffId' = $2)`,
      [FACILITY_ID, nurseId],
    )
    await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id IN ($2, $3)`, [
      FACILITY_ID,
      nurseId,
      inactiveId,
    ])
    if (createdSessionTokens[0]) {
      const originSession = await pool.query(`SELECT id FROM staff_sessions WHERE facility_id = $1 AND staff_id = $2`, [
        FACILITY_ID,
        ADMIN_ID,
      ])
      void originSession
    }
    await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, ADMIN_ID])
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

test('ADR-0011: bundle de produção (npm run build) remove fisicamente src/core/qa mesmo com BUILD_QA_LAYER=true no caller env', () => {
  const build = spawnSync('npm', ['run', 'build'], {
    env: { ...process.env, BUILD_QA_LAYER: 'true' },
    encoding: 'utf8',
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
})

after(async () => {
  await closePool()
})
