import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { createStorage } from '../../src/core/storage/index.ts'
import { decodeLogo, normalizeInvoiceSeries } from '../../src/modules/gestao/rules.ts'
import {
  addFacilityHoliday,
  readFacilityIdentity,
  removeFacilityHoliday,
  saveFacilityIdentity,
} from '../../src/modules/gestao/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000aa'
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

test('ADR-0003: logótipo só com assinatura de imagem', () => {
  const logo = decodeLogo({ originalName: 'ponto.png', mimeType: 'image/png', contentBase64: PNG })
  assert.equal(logo.extension, 'png')
  assert.ok(logo.bytes.length > 0)
  assert.throws(
    () => decodeLogo({ originalName: 'nota.png', mimeType: 'image/png', contentBase64: Buffer.from('nao-e-png').toString('base64') }),
    (error: unknown) => error instanceof HttpError && error.status === 400,
  )
  assert.throws(
    () => decodeLogo({ originalName: 'foto.jpg', mimeType: 'image/jpeg', contentBase64: PNG }),
    (error: unknown) => error instanceof HttpError && error.status === 400,
  )
})

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  assert.ok(start >= 0, name)
  const next = text.indexOf('export async function', start + 10)
  return text.slice(start, next === -1 ? undefined : next)
}

test('ADR-0002: a ficha não toca em facility_settings nem na coluna active', () => {
  // A ficha continua sem ler nem escrever facility_settings. A fatia M1.5 grava essa tabela nas funções de clínica e RH.
  const service = ['service', 'service-comum', 'service-identidade'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  for (const name of ['readFacilityIdentity', 'saveFacilityIdentity', 'addFacilityHoliday', 'removeFacilityHoliday']) {
    assert.equal(sliceFn(service, name).includes('facility_settings'), false, name)
  }
  const repo = ['repo', 'repo-identidade'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  for (const name of [
    'readFacilityIdentityRow',
    'lockFacilityIdentityRow',
    'updateFacilityIdentity',
    'insertLogoAttachment',
    'listHolidayRows',
    'listHolidayRowsInTransaction',
    'insertHoliday',
    'deleteHoliday',
  ]) {
    assert.equal(sliceFn(repo, name).includes('facility_settings'), false, name)
  }
  const files = [
    'src/modules/gestao/schemas.ts',
    'src/modules/gestao/rules.ts',
    'src/modules/gestao/routes/facility-fns.ts',
    'src/modules/gestao/routes/FacilityIdentityPanel.tsx',
  ]
  for (const file of files) {
    assert.equal(source(file).includes('facility_settings'), false, file)
  }
  const updateStart = repo.indexOf('UPDATE facilities')
  const updateEnd = repo.indexOf('WHERE id = $1', updateStart)
  const updateSql = repo.slice(updateStart, updateEnd)
  assert.equal(/\bactive\b/.test(updateSql), false)
  assert.equal(/\bLIMIT\s+1\b/i.test(repo), false)
  assert.match(repo, /WHERE f\.id = \$1/)
  assert.match(repo, /WHERE facility_id = \$1/)
  const panel = source('src/modules/gestao/routes/FacilityIdentityPanel.tsx')
  assert.match(panel, /Cor principal/)
  assert.match(panel, /Cor principal escura/)
  assert.match(panel, /Cor subtil/)
  assert.match(panel, /Fundo/)
  assert.match(panel, /Logótipo/)
  assert.match(panel, /Feriados/)
  assert.match(panel, /Série de faturação/)
  assert.equal(normalizeInvoiceSeries('ft'), 'FT')
  assert.equal(normalizeInvoiceSeries('A1'), 'A1')
  assert.throws(() => normalizeInvoiceSeries('FT-1'), (error: unknown) => error instanceof HttpError && error.status === 400)
  assert.throws(() => normalizeInvoiceSeries(''), (error: unknown) => error instanceof HttpError && error.status === 400)
  assert.throws(() => normalizeInvoiceSeries('ABCDEFGHIJK'), (error: unknown) => error instanceof HttpError && error.status === 400)
  assert.equal(panel.includes('type="checkbox"'), false)
  assert.equal(panel.includes('Ativo'), false)
  for (const name of ['saveFacilityIdentity', 'addFacilityHoliday', 'removeFacilityHoliday']) {
    const body = ['service', 'service-comum', 'service-identidade'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
    const start = body.indexOf(`export async function ${name}`)
    const next = body.indexOf('export async function', start + 10)
    const fn = body.slice(start, next === -1 ? undefined : next)
    const gate = fn.indexOf('await authorize')
    assert.ok(gate >= 0 && gate < fn.indexOf('withTransaction'), name)
    assert.ok(fn.indexOf('withTransaction') < fn.indexOf('writeAudit'), name)
  }
})

after(async () => {
  await closePool()
})

test('ADR-0003: ficha, feriados e auditoria ficam no lar da sessão', async () => {
  const pool = getPool()
  const startedAt = new Date()
  await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  const before = await pool.query<{
    name: string
    active: boolean
    brand_primary_hex: string
    brand_logo_attachment_id: string | null
    invoice_series_prefix: string
  }>(
    `SELECT name, active, brand_primary_hex, brand_logo_attachment_id, invoice_series_prefix
     FROM facilities WHERE id = $1`,
    [FACILITY_ID],
  )
  const settingsBefore = await pool.query(`SELECT * FROM facility_settings WHERE facility_id = $1`, [FACILITY_ID])
  const home = before.rows[0]
  assert.ok(home)
  assert.equal(home.active, true)

  await pool.query(
    `INSERT INTO facilities (id, name, brand_primary_hex) VALUES ($1, 'Outro Lar', '#112233')`,
    [OTHER_ID],
  )
  const otherHoliday = await pool.query<{ id: string }>(
    `INSERT INTO facility_holidays (facility_id, holiday_date, name, scope)
     VALUES ($1, DATE '2031-01-01', 'Feriado alheio', 'lar') RETURNING id`,
    [OTHER_ID],
  )
  const otherHolidayId = otherHoliday.rows[0]!.id

  const probe = randomBytes(4).toString('hex')
  const role = await pool.query<{ id: string }>(
    `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem ficha', FALSE) RETURNING id`,
    [FACILITY_ID, `nofac_${probe}`],
  )
  const roleId = role.rows[0]!.id
  const staff = await pool.query<{ id: string }>(
    `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
     VALUES ($1, $2, $3, 'Sem ficha', DATE '2026-12-05') RETURNING id`,
    [FACILITY_ID, roleId, `NOFAC-${probe}`],
  )
  const staffId = staff.rows[0]!.id
  const denied = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
  const allowed = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })

  const payload = {
    name: 'Lar de Prova',
    legalName: '',
    taxId: '',
    address: '',
    postalCode: '',
    city: '',
    municipality: 'Prova',
    phone: '',
    email: '',
    launchOn: '',
    invoiceSeriesPrefix: 'ft',
    visitHoursStart: '09:00',
    visitHoursEnd: '19:00',
    colors: {
      primary: '#123456',
      primaryDeep: '#0A1B2C',
      subtle: '#DDEEFF',
      paper: '#F7F7F2',
    },
    logo: { originalName: 'ponto.png', mimeType: 'image/png' as const, contentBase64: PNG },
  }

  try {
    let primary = (await pool.query<{ brand_primary_hex: string }>(`SELECT brand_primary_hex FROM facilities WHERE id = $1`, [FACILITY_ID])).rows[0]!
      .brand_primary_hex
    await assert.rejects(() => saveFacilityIdentity(null, payload), (error: unknown) => error instanceof HttpError && error.status === 401)
    await assert.rejects(
      () => saveFacilityIdentity(denied.token, payload),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
    await assert.rejects(
      () => saveFacilityIdentity(allowed.token, { ...payload, active: true, colors: { ...payload.colors, primary: 'vermelho' } }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    )
    await assert.rejects(
      () => saveFacilityIdentity(allowed.token, { ...payload, invoiceSeriesPrefix: 'FT-1' }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    )
    const untouched = await pool.query<{ brand_primary_hex: string; active: boolean }>(
      `SELECT brand_primary_hex, active FROM facilities WHERE id = $1`,
      [FACILITY_ID],
    )
    assert.equal(untouched.rows[0]!.brand_primary_hex, primary)
    assert.equal(untouched.rows[0]!.active, true)

    const saved = await saveFacilityIdentity(allowed.token, payload)
    assert.equal(saved.colors.primary, '#123456')
    assert.equal(saved.colors.primaryDeep, '#0a1b2c')
    assert.equal(saved.colors.subtle, '#ddeeff')
    assert.equal(saved.colors.paper, '#f7f7f2')
    assert.equal(saved.municipality, 'Prova')
    assert.equal(saved.invoiceSeriesPrefix, 'FT')
    assert.ok(saved.logo)
    const row = await pool.query<{ active: boolean; brand_logo_attachment_id: string }>(
      `SELECT active, brand_logo_attachment_id FROM facilities WHERE id = $1`,
      [FACILITY_ID],
    )
    assert.equal(row.rows[0]!.active, true)
    assert.ok(row.rows[0]!.brand_logo_attachment_id)
    const stored = await pool.query<{ storage_key: string }>(
      `SELECT storage_key FROM attachments WHERE id = $1 AND facility_id = $2 AND entity_type = 'facility_logo'`,
      [row.rows[0]!.brand_logo_attachment_id, FACILITY_ID],
    )
    const bytes = await createStorage().get(stored.rows[0]!.storage_key)
    assert.equal(bytes.length, Buffer.from(PNG, 'base64').length)
    const other = await pool.query<{ brand_primary_hex: string }>(`SELECT brand_primary_hex FROM facilities WHERE id = $1`, [OTHER_ID])
    assert.equal(other.rows[0]!.brand_primary_hex, '#112233')
    const series = await pool.query<{ invoice_series_prefix: string }>(
      `SELECT invoice_series_prefix FROM facilities WHERE id = $1`,
      [FACILITY_ID],
    )
    assert.equal(series.rows[0]!.invoice_series_prefix, 'FT')
    const audit = await pool.query<{ after_json: { colors: { primary: string }; invoiceSeriesPrefix: string } }>(
      `SELECT after_json FROM audit_log
       WHERE facility_id = $1 AND action = 'facility.identity.update' AND entity_id = $1
       ORDER BY created_at DESC`,
      [FACILITY_ID],
    )
    assert.equal(audit.rows[0]!.after_json.colors.primary, '#123456')
    assert.equal(audit.rows[0]!.after_json.invoiceSeriesPrefix, 'FT')

    const holidays = await addFacilityHoliday(allowed.token, {
      holidayDate: '2030-06-10',
      name: 'Feriado de Prova',
      scope: 'municipal',
    })
    const created = holidays.find((holiday) => holiday.holidayDate === '2030-06-10')
    assert.ok(created)
    assert.equal(created.scope, 'municipal')
    await assert.rejects(
      () => addFacilityHoliday(allowed.token, { holidayDate: '2030-06-10', name: 'Outro', scope: 'nacional' }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    )
    const count = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM facility_holidays WHERE facility_id = $1 AND holiday_date = DATE '2030-06-10'`,
      [FACILITY_ID],
    )
    assert.equal(count.rows[0]!.n, '1')
    const creates = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND entity_id = $2 AND action = 'facility.holiday.create'`,
      [FACILITY_ID, created.id],
    )
    assert.equal(creates.rows[0]!.n, '1')
    await assert.rejects(
      () => removeFacilityHoliday(allowed.token, { holidayId: otherHolidayId }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    )
    const foreign = await pool.query(`SELECT id FROM facility_holidays WHERE id = $1 AND facility_id = $2`, [otherHolidayId, OTHER_ID])
    assert.equal(foreign.rows.length, 1)
    const remaining = await removeFacilityHoliday(allowed.token, { holidayId: created.id })
    assert.equal(remaining.some((holiday) => holiday.id === created.id), false)

    const cleared = await saveFacilityIdentity(allowed.token, { ...payload, logo: null, name: home.name, municipality: '' })
    assert.equal(cleared.logo, null)
    const still = await pool.query<{ active: boolean; brand_logo_attachment_id: string | null }>(
      `SELECT active, brand_logo_attachment_id FROM facilities WHERE id = $1`,
      [FACILITY_ID],
    )
    assert.equal(still.rows[0]!.active, true)
    assert.equal(still.rows[0]!.brand_logo_attachment_id, null)
    const settingsAfter = await pool.query(`SELECT * FROM facility_settings WHERE facility_id = $1`, [FACILITY_ID])
    assert.deepEqual(settingsAfter.rows, settingsBefore.rows)
    const reread = await readFacilityIdentity(allowed.token)
    assert.equal(reread.name, home.name)
    assert.equal(reread.colors.primary, '#123456')
    assert.equal(reread.invoiceSeriesPrefix, 'FT')
  } finally {
    await pool.query(
      `DELETE FROM audit_log WHERE facility_id = $1 AND action LIKE 'facility.%' AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    await pool.query(
      `DELETE FROM facility_holidays WHERE facility_id = $1 AND holiday_date = DATE '2030-06-10'`,
      [FACILITY_ID],
    )
    await pool.query(
      `DELETE FROM attachments
       WHERE facility_id = $1 AND entity_type = 'facility_logo' AND ($2::uuid IS NULL OR id <> $2::uuid)`,
      [FACILITY_ID, home.brand_logo_attachment_id],
    )
    await pool.query(
      `UPDATE facilities
       SET name = $2,
           legal_name = NULL,
           tax_id = NULL,
           address = NULL,
           postal_code = NULL,
           city = NULL,
           municipality = NULL,
           phone = NULL,
           email = NULL,
           launch_on = NULL,
           visit_hours_start = TIME '09:00',
           visit_hours_end = TIME '19:00',
           brand_primary_hex = '#1b4332',
           brand_primary_deep_hex = '#0f281e',
           brand_subtle_hex = '#e9f2ec',
           brand_paper_hex = '#f4f6f4',
           brand_logo_attachment_id = $3,
           invoice_series_prefix = $4,
           updated_at = now()
       WHERE id = $1`,
      [FACILITY_ID, home.name, home.brand_logo_attachment_id, home.invoice_series_prefix],
    )
    await pool.query(`DELETE FROM staff_sessions WHERE id = $1 AND facility_id = $2`, [allowed.session.id, FACILITY_ID])
    await pool.query(`DELETE FROM staff WHERE id = $1 AND facility_id = $2`, [staffId, FACILITY_ID])
    await pool.query(`DELETE FROM roles WHERE id = $1 AND facility_id = $2`, [roleId, FACILITY_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})
