import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { assertResidentLodging } from '../../src/modules/gestao/rules.ts'
import { readSpaces, saveFloor, saveFloorType, saveRoom, saveRoomType } from '../../src/modules/gestao/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000ab'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

test('piso sem alojamento não recebe utentes', () => {
  assert.doesNotThrow(() => assertResidentLodging(true, 2, 'ocupado'))
  assert.doesNotThrow(() => assertResidentLodging(false, 0, 'disponivel'))
  assert.doesNotThrow(() => assertResidentLodging(false, 0, 'inativo'))
  assert.throws(() => assertResidentLodging(false, 1, 'disponivel'), rejected(400))
  assert.throws(() => assertResidentLodging(false, 0, 'ocupado'), rejected(400))
  assert.throws(() => assertResidentLodging(true, 1, 'livre'), rejected(400))
})

test('ADR-0003: espaços exigem config.spaces.manage antes da transação', () => {
  const service = ['service', 'service-comum', 'service-espacos'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  for (const name of ['saveFloorType', 'saveFloor', 'saveRoomType', 'saveRoom']) {
    const start = service.indexOf(`export async function ${name}`)
    const next = service.indexOf('export async function', start + 10)
    const fn = service.slice(start, next === -1 ? undefined : next)
    const gate = fn.indexOf('await authorizeSpaces')
    assert.ok(gate >= 0 && gate < fn.indexOf('withTransaction'), name)
    assert.ok(fn.indexOf('withTransaction') < fn.indexOf('writeAudit'), name)
  }
  const readStart = service.indexOf('export async function readSpaces')
  const readNext = service.indexOf('export async function', readStart + 10)
  const readFn = service.slice(readStart, readNext)
  assert.ok(readFn.includes('await authorizeSpaces'))
  assert.equal(readFn.includes('withTransaction'), false)
  assert.ok(service.includes("permission: SPACES_PERMISSION"))
  assert.equal(service.includes("SPACES_PERMISSION = 'config.spaces.manage'"), true)

  const repo = ['repo', 'repo-espacos'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  assert.equal(/LIMIT\s+1/i.test(repo), false)
  assert.match(repo, /FROM floor_types\s+WHERE facility_id = \$1/)
  assert.match(repo, /WHERE f\.facility_id = \$1/)
  assert.match(repo, /WHERE r\.facility_id = \$1/)
  for (const table of ['residents', 'equipment', 'maintenance_orders']) {
    const pattern = new RegExp(`\\b${table}\\b`)
    assert.equal(pattern.test(repo), false, table)
    assert.equal(pattern.test(service), false, table)
  }

  const panel = source('src/modules/gestao/routes/SpacesPanel.tsx')
  assert.match(panel, /Tipos de piso/)
  assert.match(panel, /Tipos de quarto/)
  assert.match(panel, /Quartos/)
  assert.match(panel, /StatusBadge/)
  assert.match(panel, /DataTable/)
  assert.match(panel, /<Sheet/)
  assert.match(panel, /<Notice/)
  assert.match(panel, /<Btn/)
  assert.match(source('src/modules/gestao/routes/ConfiguracaoPage.tsx'), /SpacesPanel/)
  assert.equal(/role\s*===|job_function\s*===/.test(panel), false)
})

after(async () => {
  await closePool()
})

test('ADR-0002: espaços, auditoria e a trava de alojamento ficam no lar da sessão', async () => {
  const pool = getPool()
  const startedAt = new Date()
  const probe = randomBytes(4).toString('hex')
  const lodgingName = `Alojamento ${probe}`
  const serviceName = `Servico ${probe}`
  const roomTypeName = `Individual ${probe}`
  const floorCode = `A${probe}`
  const serviceFloorCode = `Z${probe}`
  const roomCode = `R${probe}`
  const serviceRoomCode = `S${probe}`

  await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Espacos')`, [OTHER_ID])
  const foreign = await pool.query<{ id: string }>(
    `INSERT INTO floor_types (facility_id, name, allows_residents)
     VALUES ($1, 'Tipo alheio', TRUE) RETURNING id`,
    [OTHER_ID],
  )
  const foreignTypeId = foreign.rows[0]!.id

  const role = await pool.query<{ id: string }>(
    `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem espacos', FALSE) RETURNING id`,
    [FACILITY_ID, `nospc_${probe}`],
  )
  const roleId = role.rows[0]!.id
  const staff = await pool.query<{ id: string }>(
    `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
     VALUES ($1, $2, $3, 'Sem espacos', DATE '2026-12-05') RETURNING id`,
    [FACILITY_ID, roleId, `NOSPC-${probe}`],
  )
  const staffId = staff.rows[0]!.id
  const denied = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
  const allowed = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const personal = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'personal' })

  const typePayload = { id: null, name: lodgingName, allowsResidents: true }

  try {
    await assert.rejects(() => readSpaces(null), rejected(401))
    await assert.rejects(() => readSpaces(denied.token), rejected(403))
    await assert.rejects(() => readSpaces(personal.token), rejected(403))
    await assert.rejects(() => saveFloorType(null, typePayload), rejected(401))
    await assert.rejects(() => saveFloorType(denied.token, typePayload), rejected(403))
    await assert.rejects(() => saveFloorType(allowed.token, { ...typePayload, name: '' }), rejected(400))
    const untouched = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM floor_types WHERE facility_id = $1 AND name = $2`,
      [FACILITY_ID, lodgingName],
    )
    assert.equal(untouched.rows[0]!.n, '0')
    const auditsBefore = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND entity_type = 'floor_type' AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    assert.equal(auditsBefore.rows[0]!.n, '0')

    const created = await saveFloorType(allowed.token, typePayload)
    const lodging = created.floorTypes.find((type) => type.name === lodgingName)
    assert.ok(lodging)
    assert.equal(lodging.allowsResidents, true)
    await assert.rejects(() => saveFloorType(allowed.token, typePayload), rejected(400))
    await assert.rejects(
      () => saveFloorType(allowed.token, { id: foreignTypeId, name: 'Roubado', allowsResidents: false }),
      rejected(400),
    )
    const foreignStill = await pool.query<{ name: string; allows_residents: boolean }>(
      `SELECT name, allows_residents FROM floor_types WHERE id = $1 AND facility_id = $2`,
      [foreignTypeId, OTHER_ID],
    )
    assert.equal(foreignStill.rows[0]!.name, 'Tipo alheio')
    assert.equal(foreignStill.rows[0]!.allows_residents, true)

    const withService = await saveFloorType(allowed.token, { id: null, name: serviceName, allowsResidents: false })
    const serviceType = withService.floorTypes.find((type) => type.name === serviceName)
    assert.ok(serviceType)
    assert.equal(serviceType.allowsResidents, false)

    await assert.rejects(
      () =>
        saveFloor(allowed.token, {
          id: null,
          floorTypeId: foreignTypeId,
          code: floorCode,
          name: `Piso ${probe}`,
          sortOrder: 1,
        }),
      rejected(400),
    )
    const noForeignFloor = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM floors WHERE facility_id = $1 AND code = $2`,
      [FACILITY_ID, floorCode],
    )
    assert.equal(noForeignFloor.rows[0]!.n, '0')

    const floors = await saveFloor(allowed.token, {
      id: null,
      floorTypeId: lodging.id,
      code: floorCode,
      name: `Piso ${probe}`,
      sortOrder: 1,
    })
    const lodgingFloor = floors.floors.find((floor) => floor.code === floorCode)
    assert.ok(lodgingFloor)
    assert.equal(lodgingFloor.allowsResidents, true)
    assert.equal(lodgingFloor.sortOrder, 1)

    const serviceFloors = await saveFloor(allowed.token, {
      id: null,
      floorTypeId: serviceType.id,
      code: serviceFloorCode,
      name: `Servico ${probe}`,
      sortOrder: 0,
    })
    const serviceFloor = serviceFloors.floors.find((floor) => floor.code === serviceFloorCode)
    assert.ok(serviceFloor)
    assert.equal(serviceFloor.allowsResidents, false)

    const roomTypes = await saveRoomType(allowed.token, { id: null, name: roomTypeName, defaultCapacity: 2 })
    const roomType = roomTypes.roomTypes.find((type) => type.name === roomTypeName)
    assert.ok(roomType)
    assert.equal(roomType.defaultCapacity, 2)

    const rooms = await saveRoom(allowed.token, {
      id: null,
      floorId: lodgingFloor.id,
      roomTypeId: roomType.id,
      code: roomCode,
      capacity: 1,
      status: 'disponivel',
      notes: '',
    })
    const room = rooms.rooms.find((item) => item.code === roomCode)
    assert.ok(room)
    assert.equal(room.capacity, 1)
    assert.equal(room.notes, null)
    assert.equal(room.allowsResidents, true)

    await assert.rejects(
      () => saveFloorType(allowed.token, { id: lodging.id, name: lodgingName, allowsResidents: false }),
      rejected(400),
    )
    const stillLodging = await pool.query<{ allows_residents: boolean }>(
      `SELECT allows_residents FROM floor_types WHERE id = $1 AND facility_id = $2`,
      [lodging.id, FACILITY_ID],
    )
    assert.equal(stillLodging.rows[0]!.allows_residents, true)

    await assert.rejects(
      () =>
        saveFloor(allowed.token, {
          id: lodgingFloor.id,
          floorTypeId: serviceType.id,
          code: floorCode,
          name: `Piso ${probe}`,
          sortOrder: 1,
        }),
      rejected(400),
    )
    const floorUntouched = await pool.query<{ floor_type_id: string }>(
      `SELECT floor_type_id FROM floors WHERE id = $1 AND facility_id = $2`,
      [lodgingFloor.id, FACILITY_ID],
    )
    assert.equal(floorUntouched.rows[0]!.floor_type_id, lodging.id)

    await assert.rejects(
      () =>
        saveRoom(allowed.token, {
          id: null,
          floorId: serviceFloor.id,
          roomTypeId: roomType.id,
          code: serviceRoomCode,
          capacity: 1,
          status: 'disponivel',
          notes: '',
        }),
      rejected(400),
    )
    await assert.rejects(
      () =>
        saveRoom(allowed.token, {
          id: null,
          floorId: serviceFloor.id,
          roomTypeId: roomType.id,
          code: serviceRoomCode,
          capacity: 0,
          status: 'ocupado',
          notes: '',
        }),
      rejected(400),
    )
    const absent = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM rooms WHERE facility_id = $1 AND code = $2`,
      [FACILITY_ID, serviceRoomCode],
    )
    assert.equal(absent.rows[0]!.n, '0')

    const serviceRooms = await saveRoom(allowed.token, {
      id: null,
      floorId: serviceFloor.id,
      roomTypeId: roomType.id,
      code: serviceRoomCode,
      capacity: 0,
      status: 'disponivel',
      notes: 'arquivo',
    })
    const serviceRoom = serviceRooms.rooms.find((item) => item.code === serviceRoomCode)
    assert.ok(serviceRoom)
    assert.equal(serviceRoom.capacity, 0)
    assert.equal(serviceRoom.notes, 'arquivo')

    const cleared = await saveRoom(allowed.token, {
      id: room.id,
      floorId: lodgingFloor.id,
      roomTypeId: roomType.id,
      code: roomCode,
      capacity: 0,
      status: 'disponivel',
      notes: '',
    })
    assert.equal(cleared.rooms.find((item) => item.id === room.id)?.capacity, 0)

    const closed = await saveFloorType(allowed.token, { id: lodging.id, name: lodgingName, allowsResidents: false })
    assert.equal(closed.floorTypes.find((type) => type.id === lodging.id)?.allowsResidents, false)
    await assert.rejects(
      () =>
        saveRoom(allowed.token, {
          id: room.id,
          floorId: lodgingFloor.id,
          roomTypeId: roomType.id,
          code: roomCode,
          capacity: 1,
          status: 'disponivel',
          notes: '',
        }),
      rejected(400),
    )
    const roomStill = await pool.query<{ capacity: number }>(
      `SELECT capacity FROM rooms WHERE id = $1 AND facility_id = $2`,
      [room.id, FACILITY_ID],
    )
    assert.equal(roomStill.rows[0]!.capacity, 0)

    const visible = await readSpaces(allowed.token)
    assert.equal(visible.floorTypes.some((type) => type.id === foreignTypeId), false)
    assert.equal(visible.rooms.some((item) => item.code === roomCode), true)

    const otherAudits = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND entity_type = 'floor_type'`,
      [OTHER_ID],
    )
    assert.equal(otherAudits.rows[0]!.n, '0')
    const createAudit = await pool.query<{ n: string; after_json: { allowsResidents: boolean } }>(
      `SELECT count(*)::text AS n, (array_agg(after_json ORDER BY created_at DESC))[1] AS after_json
       FROM audit_log
       WHERE facility_id = $1 AND entity_id = $2 AND action = 'floor_type.update'`,
      [FACILITY_ID, lodging.id],
    )
    assert.equal(createAudit.rows[0]!.n, '1')
    assert.equal(createAudit.rows[0]!.after_json.allowsResidents, false)
    const roomAudit = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND entity_id = $2 AND action = 'room.create'`,
      [FACILITY_ID, room.id],
    )
    assert.equal(roomAudit.rows[0]!.n, '1')
  } finally {
    await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND code LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND code LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND name LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND name LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(
      `DELETE FROM audit_log
       WHERE facility_id = $1 AND entity_type IN ('floor_type', 'floor', 'room_type', 'room') AND created_at >= $2`,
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
