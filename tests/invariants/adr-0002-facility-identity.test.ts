import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { writeAudit } from '../../src/core/audit/write-audit.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool, withTransaction } from '../../src/core/db/index.ts'
import { requireSecretsKey } from '../../src/core/crypto/secrets.ts'
import { createStorage, signStorageUrl } from '../../src/core/storage/index.ts'
import { handleStorageGet } from '../../src/core/storage/serve.ts'
import * as repo from '../../src/modules/gestao/repo.ts'
import {
  LOGO_MAX_BYTES,
  inspectLogo,
  visitHoursAreOrdered,
} from '../../src/modules/gestao/rules.ts'
import { updateFacilityProfileSchema } from '../../src/modules/gestao/schemas.ts'
import {
  createHoliday,
  deleteHoliday,
  getFacilityIdentity,
  updateFacilityBrand,
  updateFacilityProfile,
  uploadFacilityLogo,
} from '../../src/modules/gestao/service.ts'
import type { FacilityProfileInput } from '../../src/modules/gestao/schemas.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

after(async () => {
  await closePool()
})

function profileFrom(identity: Awaited<ReturnType<typeof getFacilityIdentity>>, name = identity.name): FacilityProfileInput {
  return {
    name,
    legalName: identity.legalName,
    taxId: identity.taxId,
    address: identity.address,
    postalCode: identity.postalCode,
    city: identity.city,
    municipality: identity.municipality,
    phone: identity.phone,
    email: identity.email,
    invoiceSeriesPrefix: identity.invoiceSeriesPrefix,
    launchOn: identity.launchOn,
    visitHoursStart: identity.visitHoursStart,
    visitHoursEnd: identity.visitHoursEnd,
  }
}

async function counts() {
  const facility = await getPool().query<{ name: string }>(`SELECT name FROM facilities WHERE id = $1`, [FACILITY_ID])
  const holidays = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM facility_holidays WHERE facility_id = $1`,
    [FACILITY_ID],
  )
  const audits = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND action LIKE 'facility.%'`,
    [FACILITY_ID],
  )
  const attachments = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM attachments WHERE facility_id = $1 AND entity_type = 'facility_logo'`,
    [FACILITY_ID],
  )
  return {
    name: facility.rows[0]?.name,
    holidays: holidays.rows[0]?.n,
    audits: audits.rows[0]?.n,
    logos: attachments.rows[0]?.n,
  }
}

async function withActor(permission: string | null) {
  const probe = randomBytes(4).toString('hex')
  const role = await getPool().query<{ id: string }>(
    `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sonda', FALSE) RETURNING id`,
    [FACILITY_ID, `probe_${probe}`],
  )
  const roleId = role.rows[0]!.id
  if (permission) {
    await getPool().query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
      [FACILITY_ID, roleId, permission],
    )
  }
  const staff = await getPool().query<{ id: string }>(
    `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
     VALUES ($1, $2, $3, 'Sonda', DATE '2026-12-05') RETURNING id`,
    [FACILITY_ID, roleId, `PROBE-${probe}`],
  )
  const staffId = staff.rows[0]!.id
  const session = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
  return {
    token: session.token,
    staffId,
    async cleanup() {
      await getPool().query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = $2`, [FACILITY_ID, staffId])
      await getPool().query(`DELETE FROM staff WHERE id = $1 AND facility_id = $2`, [staffId, FACILITY_ID])
      await getPool().query(`DELETE FROM roles WHERE id = $1 AND facility_id = $2`, [roleId, FACILITY_ID])
    },
  }
}

test('regras puras de horário e logotipo', () => {
  assert.equal(visitHoursAreOrdered('09:00', '19:00'), true)
  assert.equal(visitHoursAreOrdered('19:00', '09:00'), false)
  assert.equal(visitHoursAreOrdered('09:00', '09:00'), false)
  const reversed = updateFacilityProfileSchema.safeParse({
    name: 'Lar',
    legalName: '',
    taxId: '',
    address: '',
    postalCode: '',
    city: '',
    municipality: '',
    phone: '',
    email: '',
    invoiceSeriesPrefix: 'FT',
    launchOn: '',
    visitHoursStart: '19:00',
    visitHoursEnd: '09:00',
  })
  assert.equal(reversed.success, false)
  const oversized = inspectLogo(Buffer.alloc(LOGO_MAX_BYTES + 1).toString('base64'), 'image/png')
  assert.equal(oversized.ok, false)
  const png = inspectLogo(TINY_PNG, 'image/png')
  assert.equal(png.ok, true)
})

test('SQL de gestao filtra pelo facility da sessão', () => {
  // ADR-0002
  const repoSource = readFileSync('src/modules/gestao/repo.ts', 'utf8')
  const literals = [...repoSource.matchAll(/`([^`]*)`/g)].map((match) => match[1] ?? '')
  const statements = literals.filter((sql) => /\b(SELECT|UPDATE|INSERT|DELETE)\b/i.test(sql))
  assert.ok(statements.length >= 6)
  for (const sql of statements) {
    assert.match(sql, /\$1/)
    assert.match(sql, /facility_id|WHERE id = \$1/)
  }
  const service = readFileSync('src/modules/gestao/service.ts', 'utf8')
  for (const name of [
    'updateFacilityProfile',
    'updateFacilityBrand',
    'uploadFacilityLogo',
    'removeFacilityLogo',
    'createHoliday',
    'deleteHoliday',
  ]) {
    const start = service.indexOf(`export async function ${name}`)
    const next = service.indexOf('export async function', start + 10)
    const body = service.slice(start, next === -1 ? undefined : next)
    assert.match(body, /authorize\(/, name)
    assert.match(body, /withTransaction/, name)
    assert.match(body, /writeAudit/, name)
  }
  assert.match(service, /permission: 'config\.facility\.manage'/)
})

test('ADR-0003: sem config.facility.manage não escreve', async () => {
  const before = await counts()
  const actor = await withActor(null)
  try {
    const identity = await getFacilityIdentity({ facilityId: FACILITY_ID })
    const denied = { token: actor.token }
    await assert.rejects(
      () => updateFacilityProfile(denied, profileFrom(identity, 'Nao gravar')),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
    await assert.rejects(
      () =>
        updateFacilityBrand(denied, {
          brandPrimaryHex: '#112233',
          brandPrimaryDeepHex: '#001122',
          brandSubtleHex: '#ddeedd',
          brandPaperHex: '#fefefe',
        }),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
    await assert.rejects(
      () => createHoliday(denied, { holidayDate: '2099-01-02', name: 'Nao gravar', scope: 'lar' }),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
    await assert.rejects(
      () => uploadFacilityLogo(denied, { originalName: 'logo.png', mimeType: 'image/png', base64Data: TINY_PNG }),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
    assert.deepEqual(await counts(), before)
  } finally {
    await actor.cleanup()
  }
})

test('horário invertido é recusado sem gravar', async () => {
  const actor = await withActor('config.facility.manage')
  const before = await getFacilityIdentity({ facilityId: FACILITY_ID })
  try {
    await assert.rejects(
      () =>
        updateFacilityProfile(actor, {
          ...profileFrom(before),
          visitHoursStart: '18:00',
          visitHoursEnd: '09:00',
        }),
      (error: unknown) =>
        error instanceof HttpError && error.status === 400 && /depois do início/.test(error.message),
    )
    await assert.rejects(
      () =>
        updateFacilityProfile(actor, {
          ...profileFrom(before),
          visitHoursStart: '10:00',
          visitHoursEnd: '10:00',
        }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    )
    const after = await getFacilityIdentity({ facilityId: FACILITY_ID })
    assert.equal(after.name, before.name)
    assert.equal(after.visitHoursStart, before.visitHoursStart)
    assert.equal(after.visitHoursEnd, before.visitHoursEnd)
  } finally {
    await actor.cleanup()
  }
})

test('ADR-0004: perfil e auditoria gravam na mesma transação', async () => {
  const actor = await withActor('config.facility.manage')
  const before = await getFacilityIdentity({ facilityId: FACILITY_ID })
  const nextName = `Lar Sonda ${randomBytes(3).toString('hex')}`
  try {
    await assert.rejects(
      () =>
        withTransaction(async (tx) => {
          await repo.updateFacilityProfile(tx, { facilityId: FACILITY_ID }, profileFrom(before, 'NAO-DEVE-FICAR'))
          await writeAudit(tx, {
            facilityId: FACILITY_ID,
            actorStaffId: actor.staffId,
            action: 'facility.profile.rollback-probe',
            entityType: 'facility',
            entityId: FACILITY_ID,
            before: { name: before.name },
            after: { name: 'NAO-DEVE-FICAR' },
          })
          throw new Error('recuar')
        }),
      /recuar/,
    )
    const rolled = await getPool().query<{ name: string; n: string }>(
      `SELECT f.name,
              (SELECT count(*)::text FROM audit_log a WHERE a.facility_id = f.id AND a.action = 'facility.profile.rollback-probe') AS n
       FROM facilities f
       WHERE f.id = $1`,
      [FACILITY_ID],
    )
    assert.equal(rolled.rows[0]?.name, before.name)
    assert.equal(rolled.rows[0]?.n, '0')

    await updateFacilityProfile(actor, profileFrom(before, nextName))
    const saved = await getPool().query<{ name: string }>(`SELECT name FROM facilities WHERE id = $1`, [FACILITY_ID])
    assert.equal(saved.rows[0]?.name, nextName)
    const audit = await getPool().query<{ before_json: { name?: string } | string; after_json: { name?: string } | string }>(
      `SELECT before_json, after_json
       FROM audit_log
       WHERE facility_id = $1 AND actor_staff_id = $2 AND action = 'facility.profile.update'`,
      [FACILITY_ID, actor.staffId],
    )
    assert.equal(audit.rows.length, 1)
    const beforeJson = typeof audit.rows[0]?.before_json === 'string' ? JSON.parse(audit.rows[0].before_json) : audit.rows[0]?.before_json
    const afterJson = typeof audit.rows[0]?.after_json === 'string' ? JSON.parse(audit.rows[0].after_json) : audit.rows[0]?.after_json
    assert.equal(beforeJson.name, before.name)
    assert.equal(afterJson.name, nextName)
  } finally {
    await getPool().query(`UPDATE facilities SET name = $2, updated_at = now() WHERE id = $1`, [FACILITY_ID, before.name])
    await actor.cleanup()
  }
})

test('ADR-0002: feriados ficam no lar da sessão', async () => {
  const actor = await withActor('config.facility.manage')
  const otherId = randomUUID()
  const date = '2099-06-10'
  try {
    await getPool().query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar')`, [otherId])
    await getPool().query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [otherId])
    const otherRole = await getPool().query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, 'admin', 'Admin', TRUE) RETURNING id`,
      [otherId],
    )
    const otherRoleId = otherRole.rows[0]!.id
    await getPool().query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'config.facility.manage')`,
      [otherId, otherRoleId],
    )
    const otherStaff = await getPool().query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
       VALUES ($1, $2, 'OUTRO', 'Outro', DATE '2026-12-05') RETURNING id`,
      [otherId, otherRoleId],
    )
    const otherSession = await createSession({ facilityId: otherId, staffId: otherStaff.rows[0]!.id, area: 'work' })

    await createHoliday(actor, { holidayDate: date, name: 'Feriado Sonda', scope: 'nacional' })
    await assert.rejects(
      () => createHoliday(actor, { holidayDate: date, name: 'Outro nome', scope: 'lar' }),
      (error: unknown) => error instanceof HttpError && error.status === 409 && /Já existe um feriado/.test(error.message),
    )
    const mine = await getFacilityIdentity({ facilityId: FACILITY_ID })
    const holiday = mine.holidays.find((item) => item.holidayDate === date)
    assert.ok(holiday)
    assert.equal(holiday.name, 'Feriado Sonda')
    const other = await getFacilityIdentity({ facilityId: otherId })
    assert.equal(other.holidays.some((item) => item.holidayDate === date), false)

    await assert.rejects(
      () => deleteHoliday({ token: otherSession.token }, holiday.id),
      (error: unknown) => error instanceof HttpError && error.status === 404,
    )
    const still = await getFacilityIdentity({ facilityId: FACILITY_ID })
    assert.equal(still.holidays.some((item) => item.id === holiday.id), true)

    await deleteHoliday(actor, holiday.id)
    const gone = await getFacilityIdentity({ facilityId: FACILITY_ID })
    assert.equal(gone.holidays.some((item) => item.id === holiday.id), false)
    const audits = await getPool().query<{ action: string }>(
      `SELECT action FROM audit_log WHERE facility_id = $1 AND entity_id = $2 ORDER BY created_at`,
      [FACILITY_ID, holiday.id],
    )
    assert.deepEqual(
      audits.rows.map((row) => row.action),
      ['facility.holiday.create', 'facility.holiday.delete'],
    )
  } finally {
    await getPool().query(`DELETE FROM facility_holidays WHERE facility_id = $1 AND holiday_date = $2`, [FACILITY_ID, date])
    await getPool().query(`DELETE FROM audit_log WHERE facility_id = $1`, [otherId])
    await getPool().query(`DELETE FROM staff WHERE facility_id = $1`, [otherId])
    await getPool().query(`DELETE FROM roles WHERE facility_id = $1`, [otherId])
    await getPool().query(`DELETE FROM facility_settings WHERE facility_id = $1`, [otherId])
    await getPool().query(`DELETE FROM facility_holidays WHERE facility_id = $1`, [otherId])
    await getPool().query(`DELETE FROM facilities WHERE id = $1`, [otherId])
    await actor.cleanup()
  }
})

test('URL assinada do storage serve a imagem e recusa assinatura inválida', async () => {
  const key = `facilities/${FACILITY_ID}/logo/${randomUUID()}.png`
  const body = Buffer.from(TINY_PNG, 'base64')
  const storage = createStorage()
  await storage.put(key, body)
  const inserted = await getPool().query<{ id: string }>(
    `INSERT INTO attachments (
       facility_id, storage_driver, storage_key, original_name, mime_type, size_bytes, entity_type, entity_id
     ) VALUES ($1, 'local', $2, 'logo.png', 'image/png', $3, 'facility_logo', $1)
     RETURNING id::text AS id`,
    [FACILITY_ID, key, body.length],
  )
  try {
    const signed = await storage.getSignedUrl(key, 60)
    const ok = await handleStorageGet(new Request(`http://local${signed}`))
    assert.equal(ok.status, 200)
    assert.equal(ok.headers.get('content-type'), 'image/png')
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(Buffer.from(await ok.arrayBuffer()).equals(body), true)

    const tampered = new URL(signed, 'http://local')
    tampered.searchParams.set('sig', 'assinatura-invalida')
    const bad = await handleStorageGet(new Request(tampered))
    assert.equal(bad.status, 403)

    const expired = signStorageUrl(key, Math.floor(Date.now() / 1000) - 30, requireSecretsKey())
    const stale = await handleStorageGet(new Request(`http://local${expired}`))
    assert.equal(stale.status, 403)
  } finally {
    await getPool().query(`DELETE FROM attachments WHERE id = $1 AND facility_id = $2`, [inserted.rows[0]!.id, FACILITY_ID])
    await storage.delete(key)
  }
})
