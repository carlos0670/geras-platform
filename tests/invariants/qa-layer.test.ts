import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  assertQaEnabled,
  createQaSessionForStaff,
  listQaLoginUsers,
} from '../../src/core/qa/service.ts'
import { resolveQaBuildConfig } from '../../vite.config.ts'

function collectFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...collectFiles(full))
    else out.push(full)
  }
  return out
}

test('QA: camada falha sempre fechada quando não compilada ou em produção', async () => {
  assert.throws(
    () => assertQaEnabled(false),
    /camada de QA indisponível/,
  )
  await assert.rejects(
    () => listQaLoginUsers(false),
    /camada de QA indisponível/,
  )
  await assert.rejects(
    () => createQaSessionForStaff({ staffId: '00000000-0000-4000-8000-000000000001', compiled: false }),
    /camada de QA indisponível/,
  )

  const previousAppEnv = process.env.APP_ENV
  const previousDevAuth = process.env.ENABLE_DEV_AUTH
  const previousDbUrl = process.env.DATABASE_URL
  try {
    process.env.APP_ENV = 'production'
    process.env.ENABLE_DEV_AUTH = 'false'
    process.env.DATABASE_URL = 'postgres://localhost/test'
    assert.throws(() => assertQaEnabled(true), /APP_ENV=production|camada de QA/)
  } finally {
    if (previousAppEnv === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = previousAppEnv
    if (previousDevAuth === undefined) delete process.env.ENABLE_DEV_AUTH
    else process.env.ENABLE_DEV_AUTH = previousDevAuth
    if (previousDbUrl === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = previousDbUrl
  }
})

test('QA: resolveQaBuildConfig exige APP_ENV !== production e remove no build padrão', () => {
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
  const run = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/run-vite.ts', 'BUILD_QA_LAYER=true', 'build'], {
    env: { ...process.env, APP_ENV: 'production', ENABLE_DEV_AUTH: 'false' },
    encoding: 'utf8',
  })
  assert.notEqual(run.status, 0)
  assert.match(run.stderr + run.stdout, /BUILD_QA_LAYER=true é recusado quando APP_ENV=production/)
})

test('QA: AppShell, login e logout não mantêm código de impersonation', () => {
  const appShell = readFileSync('src/ui/AppShell.tsx', 'utf8')
  const login = readFileSync('src/core/auth/login.ts', 'utf8')
  const logout = readFileSync('src/core/auth/logout.ts', 'utf8')
  assert.equal(appShell.includes('EnvBanner'), false)
  assert.equal(appShell.includes('EnvWatermark'), false)
  assert.equal(login.includes('geras_qa_origin'), false)
  assert.equal(logout.includes('qaOriginCookieName'), false)
})

test('QA: bundle de produção (npm run build) remove fisicamente src/core/qa', () => {
  execFileSync('npm', ['run', 'build'], {
    env: { ...process.env, BUILD_QA_LAYER: 'true' },
    stdio: 'pipe',
  })
  const files = collectFiles('dist')
  for (const file of files) {
    if (!file.endsWith('.js') && !file.endsWith('.mjs')) continue
    const content = readFileSync(file, 'utf8')
    assert.equal(content.includes('src/core/qa'), false, `${file} ainda referencia src/core/qa`)
    assert.equal(content.includes('qaLoginAsStaff'), false, `${file} ainda contém qaLoginAsStaff`)
    assert.equal(content.includes('geras_qa_origin'), false, `${file} ainda contém cookie de QA`)
  }
})
