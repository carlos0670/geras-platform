import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { hashToken } from '../../src/core/auth/token.ts'
import { openSecret } from '../../src/core/crypto/secrets.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { loadEnv } from '../../src/config/env.ts'
import { PERMISSIONS } from '../../src/core/rbac/permissions.ts'
import { formatPtDateTime } from '../../src/modules/gestao/routes/display-units.ts'
import { permissionLabel } from '../../src/modules/gestao/routes/permission-labels.ts'
import {
  assertAdminProfileRemains,
  assertDeviceTransition,
  assertEditablePermissions,
  assertIntegrationSecret,
  assertLastAdminKeepsRbac,
  assertPublicConfig,
} from '../../src/modules/gestao/rules.ts'
import {
  readAccessProfiles,
  readAuditTrail,
  readDevices,
  readIntegrations,
  registerDevice,
  removeAccessProfile,
  saveAccessProfile,
  saveIntegration,
  setDeviceStatus,
} from '../../src/modules/gestao/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const ADMIN_ROLE = '00000000-0000-4000-8000-000000000010'
const DIRECAO_ROLE = '00000000-0000-4000-8000-000000000011'
const ENFERMAGEM_ROLE = '00000000-0000-4000-8000-000000000012'
const OTHER_ID = '00000000-0000-4000-8000-0000000000a6'
const SECRET = 'chave-whatsapp-9F3K'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  assert.ok(start >= 0, name)
  const next = text.indexOf('export async function', start + 10)
  return text.slice(start, next === -1 ? undefined : next)
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

function dumped(value: unknown): string {
  return JSON.stringify(value)
}

test('ADR-0003: o último admin fica, e a chave pública não leva o segredo', () => {
  assert.throws(
    () => assertAdminProfileRemains({ roleCode: 'admin', adminRoleCount: 1, nextCode: 'admin', removing: true }),
    /último admin/,
  )
  assert.throws(
    () => assertAdminProfileRemains({ roleCode: 'admin', adminRoleCount: 1, nextCode: 'gestor', removing: false }),
    /último admin/,
  )
  assert.doesNotThrow(() =>
    assertAdminProfileRemains({ roleCode: 'enfermagem', adminRoleCount: 1, nextCode: 'enfermagem', removing: true }),
  )
  assert.doesNotThrow(() =>
    assertAdminProfileRemains({ roleCode: 'admin', adminRoleCount: 1, nextCode: 'admin', removing: false }),
  )
  assert.deepEqual(assertEditablePermissions(['dashboard.view', 'rh.overtime.approve']), ['dashboard.view'])
  assert.throws(
    () => assertLastAdminKeepsRbac({ roleCode: 'admin', nextCode: 'admin', adminRoleCount: 1, permissions: ['dashboard.view'] }),
    rejected(400),
  )
  assert.doesNotThrow(() =>
    assertLastAdminKeepsRbac({ roleCode: 'admin', nextCode: 'admin', adminRoleCount: 1, permissions: ['config.rbac.manage'] }),
  )
  assert.doesNotThrow(() =>
    assertLastAdminKeepsRbac({ roleCode: 'admin', nextCode: 'admin', adminRoleCount: 2, permissions: ['dashboard.view'] }),
  )
  assert.doesNotThrow(() =>
    assertLastAdminKeepsRbac({ roleCode: 'direcao', nextCode: 'direcao', adminRoleCount: 1, permissions: [] }),
  )
  for (const permission of PERMISSIONS) {
    const label = permissionLabel(permission)
    assert.equal(label.includes('.'), false, permission)
    assert.notEqual(label, permission)
  }
  assert.equal(formatPtDateTime('2026-12-05T19:52:00Z'), '05/12/2026 19:52')
  assert.equal(formatPtDateTime('2026-07-15T12:00:00Z'), '15/07/2026 13:00')
  assert.throws(() => assertEditablePermissions(['dashboard.view', 'dashboard.view']), rejected(400))
  assert.throws(() => assertEditablePermissions(['nao.existe']), rejected(400))
  assert.equal(assertDeviceTransition('pending', 'authorized'), 'authorized')
  assert.throws(() => assertDeviceTransition('authorized', 'pending'), rejected(400))
  assert.equal(assertIntegrationSecret(''), null)
  assert.throws(() => assertIntegrationSecret('curta'), rejected(400))
  assert.throws(() => assertPublicConfig({ api_key: 'x' }, null), /segredo/)
  assert.throws(() => assertPublicConfig({ reference: SECRET }, SECRET), /segredo/)
  assert.deepEqual(assertPublicConfig({ reference: '351210000000' }, SECRET), { reference: '351210000000' })
})

test('ADR-0003: acessos, aparelhos, integrações e auditoria exigem a permissão certa', () => {
  const service = ['service', 'service-comum', 'service-acessos', 'service-aparelhos-integracoes', 'service-identidade'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  for (const name of ['saveAccessProfile', 'removeAccessProfile']) {
    const fn = sliceFn(service, name)
    assert.ok(fn.indexOf('await authorizeRbac') < fn.indexOf('withTransaction'), name)
    assert.ok(fn.indexOf('withTransaction') < fn.indexOf('writeAudit'), name)
  }
  const saveProfile = sliceFn(service, 'saveAccessProfile')
  assert.ok(saveProfile.indexOf('assertLastAdminKeepsRbac') < saveProfile.indexOf('replaceRolePermissions'))
  for (const name of ['registerDevice', 'setDeviceStatus']) {
    const fn = sliceFn(service, name)
    assert.ok(fn.indexOf('await authorizeDevices') < fn.indexOf('withTransaction'), name)
    assert.ok(fn.indexOf('withTransaction') < fn.indexOf('writeAudit'), name)
  }
  const saveIntegration = sliceFn(service, 'saveIntegration')
  assert.ok(saveIntegration.indexOf('await authorizeIntegrations') < saveIntegration.indexOf('sealSecret'))
  assert.ok(saveIntegration.indexOf('sealSecret') < saveIntegration.indexOf('withTransaction'))
  assert.ok(saveIntegration.indexOf('withTransaction') < saveIntegration.indexOf('writeAudit'))
  assert.equal(saveIntegration.includes('openSecret'), false)
  for (const name of ['readAccessProfiles', 'readDevices', 'readIntegrations', 'readAuditTrail']) {
    const fn = sliceFn(service, name)
    assert.equal(fn.includes('withTransaction'), false, name)
    assert.equal(fn.includes('openSecret'), false, name)
  }
  assert.equal(service.includes("DEVICES_PERMISSION = 'config.devices.manage'"), true)
  assert.equal(service.includes("INTEGRATIONS_PERMISSION = 'config.integrations.manage'"), true)
  assert.equal(service.includes("AUDIT_PERMISSION = 'config.audit.view'"), true)
  assert.equal(service.includes('openSecret'), false)
  assert.equal(/role\s*===|job_function\s*===/.test(service), false)

  const repo = ['repo', 'repo-acessos', 'repo-aparelhos-integracoes', 'repo-identidade'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  assert.equal(/\bLIMIT\s+1\b/i.test(repo), false)
  assert.match(repo, /FROM roles r/)
  assert.match(repo, /WHERE r\.facility_id = \$1/)
  assert.match(repo, /FROM kiosk_devices/)
  assert.match(repo, /LEFT JOIN staff st ON st\.id = a\.actor_staff_id/)
  assert.match(repo, /token_hash/)
  assert.match(repo, /\(secrets_ciphertext IS NOT NULL\) AS has_secret/)
  assert.equal(sliceFn(repo, 'listIntegrationRows').includes('secrets_iv'), false)
  assert.equal(sliceFn(repo, 'listDeviceRows').includes('token_hash'), false)
  assert.match(sliceFn(repo, 'replaceRolePermissions'), /permission <> 'rh.overtime.approve'/)
  for (const table of ['residents', 'invoices', 'overtime_requests']) {
    assert.equal(new RegExp(`\\b${table}\\b`).test(repo), false, table)
    assert.equal(new RegExp(`\\b${table}\\b`).test(service), false, table)
  }

  const panel = source('src/modules/gestao/routes/AccessPanel.tsx')
  assert.match(panel, /Perfis/)
  assert.match(panel, /Aparelhos PDA e ponto/)
  assert.match(panel, /Integrações/)
  assert.match(panel, /Auditoria/)
  assert.match(panel, /Remover perfil/)
  assert.match(panel, /A aprovação de horas extra marca-se na aba Clínica e RH/)
  assert.match(panel, /permissionLabel/)
  assert.match(panel, /formatPtDateTime/)
  assert.equal(panel.includes('rh.overtime.approve'), false)
  assert.equal(panel.includes('>{permission}<'), false)
  assert.match(panel, /\{permissionLabel\(permission\)\}/)
  assert.match(panel, /type="password"/)
  assert.match(panel, /••••/)
  assert.match(panel, /DataTable/)
  assert.match(panel, /StatusBadge/)
  assert.match(panel, /<Sheet/)
  assert.match(panel, /<Notice/)
  assert.match(panel, /<Btn/)
  assert.equal(panel.includes('openSecret'), false)
  assert.equal(panel.includes('secrets_ciphertext'), false)
  assert.equal(panel.includes(SECRET), false)
  assert.equal(/role\s*===|job_function\s*===/.test(panel), false)
  assert.match(source('src/modules/gestao/routes/ConfiguracaoPage.tsx'), /AccessPanel/)
})

after(async () => {
  await closePool()
})

test('ADR-0002: último admin, token de aparelho e chave cifrada ficam no lar da sessão', async () => {
  const pool = getPool()
  const key = loadEnv().secretsMasterKey
  assert.ok(key, 'SECRETS_MASTER_KEY em falta')
  const probe = randomBytes(4).toString('hex')
  const code = `coord_${probe}`
  const label = `M16 PDA ${probe}`
  let rbacStaff: string | null = null
  let deviceStaff: string | null = null
  let integrationStaff: string | null = null
  let auditStaff: string | null = null
  let deniedStaff: string | null = null
  let rbacRole: string | null = null
  let deviceRole: string | null = null
  let integrationRole: string | null = null
  let auditRole: string | null = null
  let deniedRole: string | null = null
  const direcaoBefore = await pool.query<{ permission: string }>(
    `SELECT permission FROM role_permissions WHERE facility_id = $1 AND role_id = $2 ORDER BY permission`,
    [FACILITY_ID, DIRECAO_ROLE],
  )
  const adminBefore = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM role_permissions WHERE facility_id = $1 AND role_id = $2`,
    [FACILITY_ID, ADMIN_ROLE],
  )

  try {
    await pool.query(`DELETE FROM facility_integrations WHERE facility_id = $1`, [FACILITY_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Acessos')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    const foreign = await pool.query<{ id: string }>(
      `INSERT INTO kiosk_devices (facility_id, device_kind, label, token_hash, status)
       VALUES ($1, 'pda', $2, $3, 'authorized') RETURNING id`,
      [OTHER_ID, `alheio ${probe}`, hashToken(`alheio-${probe}`)],
    )
    await pool.query(
      `INSERT INTO facility_integrations (facility_id, category, provider, environment, enabled, secrets_hint)
       VALUES ($1, 'whatsapp', 'manual', 'sandbox', FALSE, 'XXXX')`,
      [OTHER_ID],
    )

    const insertRole = async (roleCode: string, name: string, permission: string | null) => {
      const role = await pool.query<{ id: string }>(
        `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, $3, FALSE) RETURNING id`,
        [FACILITY_ID, roleCode, name],
      )
      const id = role.rows[0]!.id
      if (permission) {
        await pool.query(
          `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
          [FACILITY_ID, id, permission],
        )
      }
      return id
    }
    rbacRole = await insertRole(`rbac_${probe}`, 'So perfis', 'config.rbac.manage')
    deviceRole = await insertRole(`dev_${probe}`, 'So aparelhos', 'config.devices.manage')
    integrationRole = await insertRole(`int_${probe}`, 'So integracoes', 'config.integrations.manage')
    auditRole = await insertRole(`aud_${probe}`, 'So auditoria', 'config.audit.view')
    deniedRole = await insertRole(`sem_${probe}`, 'Sem acessos', null)

    const insertStaff = async (roleId: string, badge: string, name: string) => {
      const staff = await pool.query<{ id: string }>(
        `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
         VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
        [FACILITY_ID, roleId, badge, name],
      )
      return staff.rows[0]!.id
    }
    rbacStaff = await insertStaff(rbacRole, `RB-${probe}`, 'So perfis')
    deviceStaff = await insertStaff(deviceRole, `DV-${probe}`, 'So aparelhos')
    integrationStaff = await insertStaff(integrationRole, `IN-${probe}`, 'So integracoes')
    auditStaff = await insertStaff(auditRole, `AU-${probe}`, 'So auditoria')
    deniedStaff = await insertStaff(deniedRole, `NA-${probe}`, 'Sem acessos')

    const admin = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
    const personal = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'personal' })
    const rbac = await createSession({ facilityId: FACILITY_ID, staffId: rbacStaff, area: 'work' })
    const devices = await createSession({ facilityId: FACILITY_ID, staffId: deviceStaff, area: 'work' })
    const integrations = await createSession({ facilityId: FACILITY_ID, staffId: integrationStaff, area: 'work' })
    const audit = await createSession({ facilityId: FACILITY_ID, staffId: auditStaff, area: 'work' })
    const denied = await createSession({ facilityId: FACILITY_ID, staffId: deniedStaff, area: 'work' })

    await assert.rejects(() => readAccessProfiles(null), rejected(401))
    await assert.rejects(() => readDevices(null), rejected(401))
    await assert.rejects(() => readIntegrations(null), rejected(401))
    await assert.rejects(() => readAuditTrail(null), rejected(401))
    await assert.rejects(() => readAccessProfiles(personal.token), rejected(403))
    await assert.rejects(() => readDevices(denied.token), rejected(403))
    await assert.rejects(() => readIntegrations(devices.token), rejected(403))
    await assert.rejects(() => readAuditTrail(integrations.token), rejected(403))
    await assert.rejects(() => readAccessProfiles(devices.token), rejected(403))
    await assert.rejects(() => registerDevice(audit.token, { label, deviceKind: 'pda' }), rejected(403))
    await assert.rejects(
      () =>
        saveIntegration(rbac.token, {
          category: 'whatsapp',
          provider: 'meta_whatsapp',
          environment: 'sandbox',
          enabled: true,
          configPublic: { reference: '351210000000' },
          secret: SECRET,
        }),
      rejected(403),
    )
    const untouched = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM facility_integrations WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.equal(untouched.rows[0]!.n, '0')

    const profiles = await readAccessProfiles(rbac.token)
    const adminRole = profiles.roles.find((role) => role.id === ADMIN_ROLE)
    assert.ok(adminRole)
    assert.equal(adminRole.code, 'admin')
    await assert.rejects(() => removeAccessProfile(rbac.token, { roleId: ADMIN_ROLE }), /último admin/)
    await assert.rejects(
      () =>
        saveAccessProfile(admin.token, {
          id: ADMIN_ROLE,
          code: 'gestor',
          name: adminRole.name,
          permissions: adminRole.permissions.filter((permission) => permission !== 'rh.overtime.approve'),
        }),
      /último admin/,
    )
    await assert.rejects(
      () =>
        saveAccessProfile(admin.token, {
          id: ADMIN_ROLE,
          code: 'admin',
          name: adminRole.name,
          permissions: adminRole.permissions.filter((permission) => permission !== 'config.rbac.manage'),
        }),
      (error: unknown) => error instanceof HttpError && error.status === 400 && /gestão de acessos/.test(error.message),
    )
    const rbacKept = await pool.query(
      `SELECT permission FROM role_permissions
       WHERE facility_id = $1 AND role_id = $2 AND permission = 'config.rbac.manage'`,
      [FACILITY_ID, ADMIN_ROLE],
    )
    assert.equal(rbacKept.rows.length, 1)
    await assert.rejects(() => removeAccessProfile(admin.token, { roleId: ENFERMAGEM_ROLE }), /perfil de sistema/)
    const stillAdmin = await pool.query<{ code: string; n: string }>(
      `SELECT r.code, count(rp.permission)::text AS n
       FROM roles r
       LEFT JOIN role_permissions rp ON rp.facility_id = r.facility_id AND rp.role_id = r.id
       WHERE r.facility_id = $1 AND r.id = $2
       GROUP BY r.code`,
      [FACILITY_ID, ADMIN_ROLE],
    )
    assert.equal(stillAdmin.rows[0]!.code, 'admin')
    assert.equal(stillAdmin.rows[0]!.n, adminBefore.rows[0]!.n)

    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission)
       VALUES ($1, $2, 'rh.overtime.approve')
       ON CONFLICT DO NOTHING`,
      [FACILITY_ID, DIRECAO_ROLE],
    )
    const direcao = profiles.roles.find((role) => role.id === DIRECAO_ROLE)
    assert.ok(direcao)
    const kept = await saveAccessProfile(admin.token, {
      id: DIRECAO_ROLE,
      code: direcao.code,
      name: direcao.name,
      permissions: direcao.permissions.filter((permission) => permission !== 'rh.overtime.approve'),
    })
    const direcaoAfter = kept.roles.find((role) => role.id === DIRECAO_ROLE)
    assert.equal(direcaoAfter?.permissions.includes('rh.overtime.approve'), true)
    assert.equal(direcaoAfter?.permissions.includes('dashboard.view'), true)

    const created = await saveAccessProfile(admin.token, {
      id: null,
      code,
      name: 'Coordenação de turno',
      permissions: ['dashboard.view'],
    })
    const custom = created.roles.find((role) => role.code === code)
    assert.ok(custom)
    assert.equal(custom.permissions.includes('rh.overtime.approve'), false)
    const removed = await removeAccessProfile(admin.token, { roleId: custom.id })
    assert.equal(removed.roles.some((role) => role.id === custom.id), false)
    assert.equal(removed.roles.some((role) => role.id === ADMIN_ROLE), true)

    await assert.rejects(() => readDevices(rbac.token), rejected(403))
    const registered = await registerDevice(devices.token, { label, deviceKind: 'pda' })
    assert.ok(registered.pairingToken.length >= 20)
    assert.equal(dumped(registered.devices).includes(registered.pairingToken), false)
    assert.equal(dumped(registered.devices).includes('token_hash'), false)
    const device = registered.devices.find((item) => item.label === label)
    assert.equal(device?.status, 'pending')
    const stored = await pool.query<{ token_hash: string }>(
      `SELECT token_hash FROM kiosk_devices WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, device!.id],
    )
    assert.equal(stored.rows[0]!.token_hash, hashToken(registered.pairingToken))
    assert.notEqual(stored.rows[0]!.token_hash, registered.pairingToken)
    const listed = await readDevices(devices.token)
    assert.equal(dumped(listed).includes(registered.pairingToken), false)
    assert.equal(listed.devices.some((item) => item.label === `alheio ${probe}`), false)
    const authorized = await setDeviceStatus(devices.token, { deviceId: device!.id, status: 'authorized' })
    assert.equal(authorized.devices.find((item) => item.id === device!.id)?.status, 'authorized')
    await assert.rejects(
      () => setDeviceStatus(devices.token, { deviceId: device!.id, status: 'refused' }),
      rejected(400),
    )
    const foreignDevice = await pool.query<{ status: string }>(
      `SELECT status FROM kiosk_devices WHERE id = $1`,
      [foreign.rows[0]!.id],
    )
    assert.equal(foreignDevice.rows[0]!.status, 'authorized')

    const saved = await saveIntegration(integrations.token, {
      category: 'whatsapp',
      provider: 'meta_whatsapp',
      environment: 'sandbox',
      enabled: true,
      configPublic: { reference: '351210000000' },
      secret: SECRET,
    })
    const payload = dumped(saved)
    assert.equal(payload.includes(SECRET), false)
    assert.equal(payload.includes('chave-whatsapp-'), false)
    assert.equal(payload.includes('secrets_ciphertext'), false)
    assert.equal(payload.includes('secrets_iv'), false)
    assert.equal(payload.includes('secrets_auth_tag'), false)
    const slot = saved.integrations.find((item) => item.category === 'whatsapp')
    assert.equal(slot?.secretsHint, '9F3K')
    assert.equal(slot?.provider, 'meta_whatsapp')
    assert.equal(slot?.configPublic.reference, '351210000000')
    assert.equal(saved.integrations.some((item) => item.secretsHint === 'XXXX'), false)
    const cipher = await pool.query<{
      secrets_ciphertext: Buffer
      secrets_iv: Buffer
      secrets_auth_tag: Buffer
      secrets_hint: string
      after_json: string | null
    }>(
      `SELECT i.secrets_ciphertext, i.secrets_iv, i.secrets_auth_tag, i.secrets_hint,
              a.after_json::text AS after_json
       FROM facility_integrations i
       JOIN audit_log a ON a.facility_id = i.facility_id AND a.entity_id = i.id
       WHERE i.facility_id = $1 AND i.category = 'whatsapp' AND a.action = 'facility_integration.update'
       ORDER BY a.created_at DESC`,
      [FACILITY_ID],
    )
    const row = cipher.rows[0]!
    assert.equal(
      openSecret(
        {
          secrets_ciphertext: Buffer.from(row.secrets_ciphertext),
          secrets_iv: Buffer.from(row.secrets_iv),
          secrets_auth_tag: Buffer.from(row.secrets_auth_tag),
        },
        key,
      ),
      SECRET,
    )
    assert.equal(row.secrets_hint, '9F3K')
    assert.equal(row.after_json?.includes(SECRET), false)
    assert.equal(row.after_json?.includes('chave-whatsapp-'), false)
    const again = await saveIntegration(integrations.token, {
      category: 'whatsapp',
      provider: 'meta_whatsapp',
      environment: 'production',
      enabled: false,
      configPublic: { reference: '351210000000' },
      secret: '',
    })
    assert.equal(dumped(again).includes(SECRET), false)
    assert.equal(again.integrations.find((item) => item.category === 'whatsapp')?.secretsHint, '9F3K')
    const keptCipher = await pool.query<{ secrets_ciphertext: Buffer; environment: string }>(
      `SELECT secrets_ciphertext, environment FROM facility_integrations WHERE facility_id = $1 AND category = 'whatsapp'`,
      [FACILITY_ID],
    )
    assert.equal(Buffer.from(keptCipher.rows[0]!.secrets_ciphertext).equals(Buffer.from(row.secrets_ciphertext)), true)
    assert.equal(keptCipher.rows[0]!.environment, 'production')
    await assert.rejects(
      () =>
        saveIntegration(integrations.token, {
          category: 'whatsapp',
          provider: 'meta_whatsapp',
          environment: 'sandbox',
          enabled: true,
          configPublic: { reference: SECRET },
          secret: SECRET,
        }),
      rejected(400),
    )
    const notLeaked = await pool.query<{ reference: string; environment: string }>(
      `SELECT config_public_json->>'reference' AS reference, environment
       FROM facility_integrations WHERE facility_id = $1 AND category = 'whatsapp'`,
      [FACILITY_ID],
    )
    assert.equal(notLeaked.rows[0]!.reference, '351210000000')
    assert.equal(notLeaked.rows[0]!.environment, 'production')

    const trail = await readAuditTrail(audit.token)
    const trailText = dumped(trail)
    assert.equal(trailText.includes(SECRET), false)
    assert.equal(trailText.includes(registered.pairingToken), false)
    assert.equal(trail.entries.some((entry) => entry.action === 'facility_integration.update'), true)
    assert.equal(trail.entries.some((entry) => entry.action === 'kiosk_device.register'), true)
    await assert.rejects(() => saveIntegration(audit.token, {
      category: 'fiscal',
      provider: 'internal_fiscal',
      environment: 'sandbox',
      enabled: false,
      configPublic: {},
    }), rejected(403))
  } finally {
    await pool.query(`DELETE FROM role_permissions WHERE facility_id = $1 AND role_id = $2`, [FACILITY_ID, DIRECAO_ROLE])
    const previous = direcaoBefore.rows.map((row) => row.permission)
    if (previous.length > 0) {
      await pool.query(
        `INSERT INTO role_permissions (facility_id, role_id, permission)
         SELECT $1, $2, item.permission FROM unnest($3::text[]) AS item(permission)`,
        [FACILITY_ID, DIRECAO_ROLE, previous],
      )
    }
    const staffIds = [rbacStaff, deviceStaff, integrationStaff, auditStaff, deniedStaff].filter(
      (id): id is string => id !== null,
    )
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    await pool.query(`DELETE FROM kiosk_devices WHERE facility_id = $1 AND label = $2`, [FACILITY_ID, label])
    await pool.query(`DELETE FROM facility_integrations WHERE facility_id = $1`, [FACILITY_ID])
    const roleIds = [rbacRole, deviceRole, integrationRole, auditRole, deniedRole].filter((id): id is string => id !== null)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND code = $2`, [FACILITY_ID, code])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})
