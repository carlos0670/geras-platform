import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { eurosToCents, formatEuros, formatPercent, percentToBps } from '../../src/modules/gestao/routes/display-units.ts'
import { assertCents, assertTaxRateBps, centsFromDb } from '../../src/modules/gestao/rules.ts'
import { readPricing, saveExtra, savePrice, saveResidentType } from '../../src/modules/gestao/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000ac'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

test('ADR-0005: cêntimos e pontos base recusam float', () => {
  assert.equal(assertCents(185000), 185000)
  assert.equal(assertCents(0), 0)
  assert.throws(() => assertCents(1850.5), rejected(400))
  assert.throws(() => assertCents(-1), rejected(400))
  assert.throws(() => assertCents(Number.NaN), rejected(400))
  assert.equal(assertTaxRateBps(2300), 2300)
  assert.equal(assertTaxRateBps(0), 0)
  assert.throws(() => assertTaxRateBps(23.5), rejected(400))
  assert.throws(() => assertTaxRateBps(10001), rejected(400))
  assert.equal(centsFromDb('185000'), 185000)
  assert.throws(() => centsFromDb('1850.50'), rejected(400))
  assert.throws(() => centsFromDb('18,50'), rejected(400))
  assert.equal(eurosToCents('1 850,00 €'), 185000)
  assert.equal(eurosToCents('1.850,00'), 185000)
  assert.equal(eurosToCents('0,29'), 29)
  assert.equal(eurosToCents('1,15'), 115)
  assert.equal(eurosToCents('0,1'), 10)
  assert.equal(formatEuros(185000), '1 850,00 €')
  assert.equal(formatEuros(4500), '45,00 €')
  assert.equal(percentToBps('23%'), 2300)
  assert.equal(percentToBps('23,5'), 2350)
  assert.equal(percentToBps('6'), 600)
  assert.equal(formatPercent(2300), '23%')
  assert.equal(formatPercent(2350), '23,5%')
  assert.equal(eurosToCents('1850.50'), null)
  assert.equal(percentToBps('100,01'), null)
  assert.equal(source('src/modules/gestao/routes/display-units.ts').includes('parseFloat'), false)
})

test('ADR-0003: preçário exige config.pricing.manage antes da transação', () => {
  const service = ['service', 'service-comum', 'service-precario'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  for (const name of ['saveResidentType', 'savePrice', 'saveExtra']) {
    const start = service.indexOf(`export async function ${name}`)
    const next = service.indexOf('export async function', start + 10)
    const fn = service.slice(start, next === -1 ? undefined : next)
    const gate = fn.indexOf('await authorizePricing')
    assert.ok(gate >= 0 && gate < fn.indexOf('withTransaction'), name)
    assert.ok(fn.indexOf('withTransaction') < fn.indexOf('writeAudit'), name)
    assert.equal(fn.includes('parseFloat'), false, name)
  }
  const readStart = service.indexOf('export async function readPricing')
  const readNext = service.indexOf('export async function', readStart + 10)
  const readFn = service.slice(readStart, readNext)
  assert.ok(readFn.includes('await authorizePricing'))
  assert.equal(readFn.includes('withTransaction'), false)
  assert.equal(service.includes("PRICING_PERMISSION = 'config.pricing.manage'"), true)

  const repo = ['repo', 'repo-precario'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  assert.equal(/LIMIT\s+1/i.test(repo), false)
  assert.match(repo, /FROM resident_types\s+WHERE facility_id = \$1/)
  assert.match(repo, /WHERE p\.facility_id = \$1/)
  assert.match(repo, /FROM extra_service_catalog\s+WHERE facility_id = \$1/)
  assert.match(repo, /monthly_cents::text/)
  assert.match(repo, /default_cents::text/)
  for (const table of ['residents', 'invoices', 'payments', 'contract_templates']) {
    const pattern = new RegExp(`\\b${table}\\b`)
    assert.equal(pattern.test(repo), false, table)
    assert.equal(pattern.test(service), false, table)
  }

  const panel = source('src/modules/gestao/routes/PricingPanel.tsx')
  assert.match(panel, /Tipos de utente/)
  assert.match(panel, /Matriz de mensalidades/)
  assert.match(panel, /Catálogo de extras/)
  assert.match(panel, /label="Mensalidade"/)
  assert.match(panel, /label="Valor"/)
  assert.match(panel, /label="IVA"/)
  assert.match(panel, /1 850,00 €/)
  assert.match(panel, /23%/)
  assert.match(panel, /eurosToCents/)
  assert.match(panel, /tabular-nums/)
  assert.match(panel, /text-right/)
  assert.equal(panel.includes('cêntimos'), false)
  assert.equal(panel.includes('pontos base'), false)
  assert.equal(source('src/modules/gestao/routes/pricing-fns.ts').includes('eurosToCents'), false)
  assert.match(panel, /StatusBadge/)
  assert.match(panel, /DataTable/)
  assert.match(panel, /<Sheet/)
  assert.match(panel, /<Notice/)
  assert.match(panel, /<Btn/)
  assert.equal(panel.includes('parseFloat'), false)
  assert.equal(/role\s*===|job_function\s*===/.test(panel), false)
  assert.match(source('src/modules/gestao/routes/ConfiguracaoPage.tsx'), /PricingPanel/)
})

after(async () => {
  await closePool()
})

test('ADR-0002: tipos, matriz e extras ficam no lar da sessão e em cêntimos', async () => {
  const pool = getPool()
  const startedAt = new Date()
  const probe = randomBytes(4).toString('hex')
  const typeName = `Autonomo ${probe}`
  const renamed = `Dependente ${probe}`
  const roomName = `Individual ${probe}`
  const extraName = `Fraldas ${probe}`

  await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Precario')`, [OTHER_ID])
  const foreignType = await pool.query<{ id: string }>(
    `INSERT INTO resident_types (facility_id, name, description, active)
     VALUES ($1, 'Tipo alheio', 'fora', TRUE) RETURNING id`,
    [OTHER_ID],
  )
  const foreignTypeId = foreignType.rows[0]!.id
  const foreignRoom = await pool.query<{ id: string }>(
    `INSERT INTO room_types (facility_id, name, default_capacity)
     VALUES ($1, 'Quarto alheio', 1) RETURNING id`,
    [OTHER_ID],
  )
  const foreignRoomId = foreignRoom.rows[0]!.id

  const role = await pool.query<{ id: string }>(
    `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem precario', FALSE) RETURNING id`,
    [FACILITY_ID, `noprc_${probe}`],
  )
  const roleId = role.rows[0]!.id
  const staff = await pool.query<{ id: string }>(
    `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
     VALUES ($1, $2, $3, 'Sem precario', DATE '2026-12-05') RETURNING id`,
    [FACILITY_ID, roleId, `NOPRC-${probe}`],
  )
  const staffId = staff.rows[0]!.id
  const ownRoom = await pool.query<{ id: string }>(
    `INSERT INTO room_types (facility_id, name, default_capacity)
     VALUES ($1, $2, 1) RETURNING id`,
    [FACILITY_ID, roomName],
  )
  const roomTypeId = ownRoom.rows[0]!.id

  const denied = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
  const allowed = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const personal = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'personal' })

  const typePayload = { id: null, name: typeName, description: 'Deambula', active: true }
  const pricePayload = {
    id: null,
    roomTypeId,
    residentTypeId: '00000000-0000-4000-8000-000000000099',
    monthlyCents: 185000,
    taxRateBps: 0,
    exemptionReason: 'M07',
  }

  try {
    await assert.rejects(() => readPricing(null), rejected(401))
    await assert.rejects(() => readPricing(denied.token), rejected(403))
    await assert.rejects(() => readPricing(personal.token), rejected(403))
    await assert.rejects(() => saveResidentType(null, typePayload), rejected(401))
    await assert.rejects(() => saveResidentType(denied.token, typePayload), rejected(403))
    await assert.rejects(() => saveResidentType(allowed.token, { ...typePayload, name: '' }), rejected(400))
    await assert.rejects(
      () => savePrice(allowed.token, { ...pricePayload, residentTypeId: foreignTypeId, monthlyCents: 1850.5 }),
      rejected(400),
    )
    await assert.rejects(
      () =>
        saveExtra(allowed.token, {
          id: null,
          name: extraName,
          defaultCents: 45.5,
          taxRateBps: 2300,
          exemptionReason: '',
          active: true,
        }),
      rejected(400),
    )

    const untouched = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM resident_types WHERE facility_id = $1 AND name = $2`,
      [FACILITY_ID, typeName],
    )
    assert.equal(untouched.rows[0]!.n, '0')
    const pricesUntouched = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pricing_matrix WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    const priceCountBefore = pricesUntouched.rows[0]!.n
    const extrasUntouched = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM extra_service_catalog WHERE facility_id = $1 AND name = $2`,
      [FACILITY_ID, extraName],
    )
    assert.equal(extrasUntouched.rows[0]!.n, '0')
    const auditsBefore = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND entity_type IN ('resident_type', 'pricing_matrix', 'extra_service') AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    assert.equal(auditsBefore.rows[0]!.n, '0')

    const created = await saveResidentType(allowed.token, typePayload)
    const residentType = created.residentTypes.find((type) => type.name === typeName)
    assert.ok(residentType)
    assert.equal(residentType.description, 'Deambula')
    assert.equal(residentType.active, true)
    await assert.rejects(() => saveResidentType(allowed.token, typePayload), rejected(400))
    await assert.rejects(
      () => saveResidentType(allowed.token, { id: foreignTypeId, name: 'Roubado', description: '', active: false }),
      rejected(400),
    )
    const foreignStill = await pool.query<{ name: string; active: boolean }>(
      `SELECT name, active FROM resident_types WHERE id = $1 AND facility_id = $2`,
      [foreignTypeId, OTHER_ID],
    )
    assert.equal(foreignStill.rows[0]!.name, 'Tipo alheio')
    assert.equal(foreignStill.rows[0]!.active, true)

    const renamedTypes = await saveResidentType(allowed.token, {
      id: residentType.id,
      name: renamed,
      description: '',
      active: false,
    })
    const inactive = renamedTypes.residentTypes.find((type) => type.id === residentType.id)
    assert.ok(inactive)
    assert.equal(inactive.name, renamed)
    assert.equal(inactive.description, null)
    assert.equal(inactive.active, false)

    await assert.rejects(
      () =>
        savePrice(allowed.token, {
          id: null,
          roomTypeId: foreignRoomId,
          residentTypeId: residentType.id,
          monthlyCents: 185000,
          taxRateBps: 0,
          exemptionReason: 'M07',
        }),
      rejected(400),
    )
    await assert.rejects(
      () =>
        savePrice(allowed.token, {
          ...pricePayload,
          residentTypeId: foreignTypeId,
          monthlyCents: 185000,
        }),
      rejected(400),
    )
    await assert.rejects(
      () => savePrice(allowed.token, { ...pricePayload, residentTypeId: residentType.id, taxRateBps: 10001 }),
      rejected(400),
    )
    const stillNoForeignPrice = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pricing_matrix WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.equal(stillNoForeignPrice.rows[0]!.n, priceCountBefore)

    const priced = await savePrice(allowed.token, {
      id: null,
      roomTypeId,
      residentTypeId: residentType.id,
      monthlyCents: 185000,
      taxRateBps: 0,
      exemptionReason: 'M07',
    })
    const cell = priced.prices.find((item) => item.roomTypeId === roomTypeId && item.residentTypeId === residentType.id)
    assert.ok(cell)
    assert.equal(cell.monthlyCents, 185000)
    assert.equal(cell.taxRateBps, 0)
    assert.equal(cell.exemptionReason, 'M07')
    assert.equal(cell.roomTypeName, roomName)
    const stored = await pool.query<{ monthly_cents: string; tax_rate_bps: number }>(
      `SELECT monthly_cents::text AS monthly_cents, tax_rate_bps
       FROM pricing_matrix WHERE id = $1 AND facility_id = $2`,
      [cell.id, FACILITY_ID],
    )
    assert.equal(stored.rows[0]!.monthly_cents, '185000')
    assert.equal(stored.rows[0]!.tax_rate_bps, 0)
    await assert.rejects(
      () =>
        savePrice(allowed.token, {
          id: null,
          roomTypeId,
          residentTypeId: residentType.id,
          monthlyCents: 190000,
          taxRateBps: 2300,
          exemptionReason: '',
        }),
      rejected(400),
    )
    const unchanged = await pool.query<{ monthly_cents: string }>(
      `SELECT monthly_cents::text AS monthly_cents FROM pricing_matrix WHERE id = $1 AND facility_id = $2`,
      [cell.id, FACILITY_ID],
    )
    assert.equal(unchanged.rows[0]!.monthly_cents, '185000')

    const updated = await savePrice(allowed.token, {
      id: cell.id,
      roomTypeId,
      residentTypeId: residentType.id,
      monthlyCents: 190050,
      taxRateBps: 2300,
      exemptionReason: '',
    })
    const nextCell = updated.prices.find((item) => item.id === cell.id)
    assert.equal(nextCell?.monthlyCents, 190050)
    assert.equal(nextCell?.taxRateBps, 2300)
    assert.equal(nextCell?.exemptionReason, null)
    const priceAudit = await pool.query<{ before_json: { monthlyCents: number }; after_json: { monthlyCents: number } }>(
      `SELECT before_json, after_json FROM audit_log
       WHERE facility_id = $1 AND entity_id = $2 AND action = 'pricing_matrix.update'`,
      [FACILITY_ID, cell.id],
    )
    assert.equal(priceAudit.rows[0]!.before_json.monthlyCents, 185000)
    assert.equal(priceAudit.rows[0]!.after_json.monthlyCents, 190050)

    const withExtra = await saveExtra(allowed.token, {
      id: null,
      name: extraName,
      defaultCents: 4500,
      taxRateBps: 2300,
      exemptionReason: '',
      active: true,
    })
    const extra = withExtra.extras.find((item) => item.name === extraName)
    assert.ok(extra)
    assert.equal(extra.defaultCents, 4500)
    assert.equal(extra.taxRateBps, 2300)
    assert.equal(extra.active, true)
    const extraStored = await pool.query<{ default_cents: string }>(
      `SELECT default_cents::text AS default_cents FROM extra_service_catalog WHERE id = $1 AND facility_id = $2`,
      [extra.id, FACILITY_ID],
    )
    assert.equal(extraStored.rows[0]!.default_cents, '4500')
    await assert.rejects(
      () =>
        saveExtra(allowed.token, {
          id: null,
          name: extraName,
          defaultCents: 100,
          taxRateBps: 0,
          exemptionReason: '',
          active: true,
        }),
      rejected(400),
    )
    const edited = await saveExtra(allowed.token, {
      id: extra.id,
      name: extraName,
      defaultCents: 5000,
      taxRateBps: 0,
      exemptionReason: 'M07',
      active: false,
    })
    const inactiveExtra = edited.extras.find((item) => item.id === extra.id)
    assert.equal(inactiveExtra?.defaultCents, 5000)
    assert.equal(inactiveExtra?.active, false)
    assert.equal(inactiveExtra?.exemptionReason, 'M07')

    const visible = await readPricing(allowed.token)
    assert.equal(visible.residentTypes.some((type) => type.id === foreignTypeId), false)
    assert.equal(visible.roomTypes.some((type) => type.id === foreignRoomId), false)
    assert.equal(visible.prices.some((item) => item.id === cell.id), true)
    assert.equal(visible.extras.some((item) => item.id === extra.id), true)

    const otherAudits = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1`,
      [OTHER_ID],
    )
    assert.equal(otherAudits.rows[0]!.n, '0')
    const createAudit = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND entity_id = $2 AND action = 'resident_type.create'`,
      [FACILITY_ID, residentType.id],
    )
    assert.equal(createAudit.rows[0]!.n, '1')
  } finally {
    await pool.query(`DELETE FROM extra_service_catalog WHERE facility_id = $1 AND name LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(`DELETE FROM resident_types WHERE facility_id = $1 AND name LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(
      `DELETE FROM pricing_matrix WHERE facility_id = $1 AND room_type_id = $2`,
      [FACILITY_ID, roomTypeId],
    )
    await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, roomTypeId])
    await pool.query(
      `DELETE FROM audit_log
       WHERE facility_id = $1
         AND entity_type IN ('resident_type', 'pricing_matrix', 'extra_service')
         AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    for (const sessionId of [allowed.session.id, denied.session.id, personal.session.id]) {
      await pool.query(`DELETE FROM staff_sessions WHERE id = $1 AND facility_id = $2`, [sessionId, FACILITY_ID])
    }
    await pool.query(`DELETE FROM staff WHERE id = $1 AND facility_id = $2`, [staffId, FACILITY_ID])
    await pool.query(`DELETE FROM roles WHERE id = $1 AND facility_id = $2`, [roleId, FACILITY_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})
