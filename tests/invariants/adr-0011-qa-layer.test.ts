import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { resetEnvCache } from '../../src/config/env.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { closePool } from '../../src/core/db/index.ts'
import {
  assertQaEnabled,
  restoreQaOriginSession,
  switchQaStaffSession,
} from '../../src/core/qa/impersonation.ts'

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
          targetStaffId: '00000000-0000-4000-8000-000000000020',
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

test('ADR-0011: bundle de produção (npm run build) remove fisicamente src/core/qa', () => {
  const build = spawnSync('npm', ['run', 'build'], {
    env: { ...process.env, BUILD_QA_LAYER: 'false' },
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
  }
})

after(async () => {
  await closePool()
})
