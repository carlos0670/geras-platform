import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { countActiveResidentsByRoom, saveResident } from '../../src/modules/clinica/service.ts'
import { saveCharge, saveContract } from '../../src/modules/financeiro/service.ts'
import { saveExtra } from '../../src/modules/gestao/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

after(async () => {
  await closePool()
})

test('ADR-0010: centro de dia sem quarto, permanente com quarto e extras na conta', async () => {
  const panel = readFileSync('src/modules/clinica/routes/ResidentsPanel.tsx', 'utf8')
  const migration = readFileSync('db/migrations/0005_stay_regime.sql', 'utf8')
  assert.match(panel, /Regime/)
  assert.match(panel, /Centro de Dia/)
  assert.match(panel, /Fim de semana/)
  assert.match(panel, /StatusBadge/)
  assert.match(migration, /stay_regime TEXT NOT NULL DEFAULT 'permanente'/)
  assert.match(migration, /'permanente', 'centro_dia', 'fim_de_semana'/)
  assert.match(readFileSync('scripts/migrate.ts', 'utf8'), /0005_stay_regime\.sql/)
  assert.match(readFileSync('docs/adr/0010-centro-de-dia-e-regime-estadia.md', 'utf8'), /Alternativas Rejeitadas/)

  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const session = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const ids = { floorType: '', floor: '', roomType: '', room: '', residentType: '', day: '', weekend: '', permanent: '' }
  const extraIds: string[] = []
  const family = {
    id: null,
    fullName: `Teresa ${probe}`,
    relation: 'filha',
    phone: '',
    email: '',
    taxId: '',
    billingAddress: '',
    financialResponsible: true,
  }
  const base = {
    id: null,
    title: 'D.ª',
    birthDate: '1942-03-04',
    taxId: '',
    healthNumber: '',
    idDocument: '',
    admittedOn: '2026-09-01',
    status: 'ativo' as const,
    dischargedOn: '',
    residentTypeId: '',
    notes: '',
    families: [family],
  }
  try {
    const floorType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name, allows_residents) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Alojamento ${probe}`],
    )
    ids.floorType = floorType.rows[0]!.id
    const floor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, $4) RETURNING id`,
      [FACILITY_ID, ids.floorType, `R${probe}`, `Piso ${probe}`],
    )
    ids.floor = floor.rows[0]!.id
    const roomType = await pool.query<{ id: string }>(
      `INSERT INTO room_types (facility_id, name, default_capacity) VALUES ($1, $2, 1) RETURNING id`,
      [FACILITY_ID, `Individual ${probe}`],
    )
    ids.roomType = roomType.rows[0]!.id
    const room = await pool.query<{ id: string }>(
      `INSERT INTO rooms (facility_id, floor_id, room_type_id, code, capacity, status) VALUES ($1, $2, $3, $4, 1, 'disponivel') RETURNING id`,
      [FACILITY_ID, ids.floor, ids.roomType, `Q${probe}`],
    )
    ids.room = room.rows[0]!.id
    const residentType = await pool.query<{ id: string }>(
      `INSERT INTO resident_types (facility_id, name, active) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Acolhimento ${probe}`],
    )
    ids.residentType = residentType.rows[0]!.id
    base.residentTypeId = ids.residentType

    const before = await countActiveResidentsByRoom({ facilityId: FACILITY_ID })
    await assert.rejects(
      () => saveResident(session.token, { ...base, fullName: `Permanente ${probe}`, stayRegime: 'permanente', roomId: null }),
      rejected(400),
    )
    const dayBoard = await saveResident(session.token, {
      ...base,
      fullName: `Dia ${probe}`,
      stayRegime: 'centro_dia',
      roomId: null,
    })
    const day = dayBoard.residents.find((item) => item.fullName === `Dia ${probe}`)
    assert.ok(day)
    ids.day = day.id
    assert.equal(day.stayRegime, 'centro_dia')
    assert.equal(day.roomId, null)
    const afterDay = await countActiveResidentsByRoom({ facilityId: FACILITY_ID })
    assert.deepEqual(afterDay, before)

    const weekendBoard = await saveResident(session.token, {
      ...base,
      fullName: `Fim ${probe}`,
      stayRegime: 'fim_de_semana',
      roomId: null,
    })
    const weekend = weekendBoard.residents.find((item) => item.fullName === `Fim ${probe}`)
    assert.ok(weekend)
    ids.weekend = weekend.id
    assert.equal(weekend.roomId, null)
    assert.deepEqual(await countActiveResidentsByRoom({ facilityId: FACILITY_ID }), before)

    const permanentBoard = await saveResident(session.token, {
      ...base,
      fullName: `Quarto ${probe}`,
      stayRegime: 'permanente',
      roomId: ids.room,
    })
    const permanent = permanentBoard.residents.find((item) => item.fullName === `Quarto ${probe}`)
    assert.ok(permanent)
    ids.permanent = permanent.id
    const occupied = await countActiveResidentsByRoom({ facilityId: FACILITY_ID })
    assert.equal(occupied[ids.room], (before[ids.room] ?? 0) + 1)
    await assert.rejects(
      () =>
        saveResident(session.token, {
          ...base,
          fullName: `Apoio ${probe}`,
          stayRegime: 'centro_dia',
          roomId: ids.room,
        }),
      rejected(400),
    )
    assert.equal((await countActiveResidentsByRoom({ facilityId: FACILITY_ID }))[ids.room], occupied[ids.room])

    const contracts = await saveContract(session.token, {
      id: null,
      residentId: day.id,
      templateId: null,
      startsOn: '2026-09-01',
      endsOn: '',
      monthlyCents: 45000,
      manualOverride: false,
      overrideReason: '',
      billingTiming: 'antecipada',
      extrasBillingMode: 'mes_seguinte',
      midMonthRule: 'mes_inteiro',
      dueDay: 8,
      taxRateBps: 0,
      exemptionReason: 'Apoio social',
      status: 'ativo',
    })
    const contract = contracts.contracts.find((item) => item.residentName === `Dia ${probe}`)
    assert.equal(contract?.monthlyCents, 45000)
    assert.equal(contract?.manualOverride, false)

    for (const name of ['Cabeleireiro', 'Refeição avulsa', 'Podologia', 'Diária extra'] as const) {
      const pricing = await saveExtra(session.token, {
        id: null,
        name: `${name} ${probe}`,
        defaultCents: name === 'Refeição avulsa' ? 800 : 1500,
        taxRateBps: 0,
        exemptionReason: '',
        active: true,
      })
      const extra = pricing.extras.find((item) => item.name === `${name} ${probe}`)
      assert.ok(extra)
      extraIds.push(extra.id)
    }
    const hair = extraIds[0]
    const meal = extraIds[1]
    assert.ok(hair && meal)
    await saveCharge(session.token, {
      residentId: day.id,
      catalogItemId: hair,
      chargeDate: '2026-12-06',
      description: `Cabeleireiro ${probe}`,
      quantityMilli: 1000,
      unitCents: 1500,
      taxRateBps: 0,
      exemptionReason: '',
    })
    const billed = await saveCharge(session.token, {
      residentId: day.id,
      catalogItemId: meal,
      chargeDate: '2026-12-06',
      description: `Refeição avulsa ${probe}`,
      quantityMilli: 1000,
      unitCents: 800,
      taxRateBps: 0,
      exemptionReason: '',
    })
    const own = billed.charges.filter((item) => item.residentName === `Dia ${probe}`)
    assert.equal(own.some((item) => item.description === `Cabeleireiro ${probe}` && item.totalCents === 1500), true)
    assert.equal(own.some((item) => item.description === `Refeição avulsa ${probe}` && item.totalCents === 800), true)
  } finally {
    const residentIds = [ids.day, ids.weekend, ids.permanent].filter((id) => id)
    if (residentIds.length > 0) {
      await pool.query(`DELETE FROM resident_charges WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM resident_contracts WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM families WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
    }
    if (extraIds.length > 0) {
      await pool.query(`DELETE FROM extra_service_catalog WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, extraIds])
    }
    if (ids.room) await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.room])
    if (ids.floor) await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floor])
    if (ids.floorType) await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floorType])
    if (ids.roomType) await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.roomType])
    if (ids.residentType) await pool.query(`DELETE FROM resident_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.residentType])
    await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, session.session.id])
  }
})
