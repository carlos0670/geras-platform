import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { countActiveResidentsByRoom, saveResident } from '../../src/modules/clinica/service.ts'
import { formatEuros, formatPercent } from '../../src/modules/estrutura/routes/display-units.ts'
import {
  addCents,
  assertOrderTransition,
  equipmentStatusOnComplete,
  equipmentStatusOnOpen,
  equipmentStatusOnStart,
  lodgingRoomStatus,
  occupancyBps,
  placeLabel,
} from '../../src/modules/estrutura/rules.ts'
import { readShiftPanel } from '../../src/modules/visao-geral/service.ts'
import {
  cancelOrder,
  completeOrder,
  issueOrderStock,
  openOrder,
  openOrderPayable,
  readEquipment,
  readMap,
  readOrders,
  saveEquipment,
  startOrder,
} from '../../src/modules/estrutura/service.ts'
import { firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const OTHER_ID = '00000000-0000-4000-8000-0000000000e5'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  const next = text.indexOf('\nexport async function ', start + 10)
  const nextSync = text.indexOf('\nexport function ', start + 10)
  const end = [next, nextSync].filter((index) => index >= 0).sort((a, b) => a - b)[0]
  return text.slice(start, end === undefined ? undefined : end)
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

test('ADR-0005: instalações guardam cêntimos, respeitam a fronteira e mostram euros', () => {
  const service = source('src/modules/estrutura/service.ts')
  const repo = source('src/modules/estrutura/repo.ts')
  const reference = sliceFn(source('src/modules/gestao/service-referencias.ts'), 'readStructureReference')
  const catalog = sliceFn(source('src/modules/financeiro/service-stock-compras.ts'), 'readMaintenanceCatalog')
  assert.match(service, /from '\.\.\/gestao\/service\.ts'/)
  assert.match(service, /from '\.\.\/financeiro\/service\.ts'/)
  assert.match(service, /readStructureReference/)
  assert.match(service, /readMaintenanceCatalog/)
  assert.match(service, /recordStockIssueForTenant/)
  assert.match(service, /openPayableForTenant/)
  assert.equal(/gestao\/repo|financeiro\/repo|clinica\/repo/.test(service), false)
  assert.equal(service.includes('readSpaces'), false)
  assert.equal(service.includes('readStock('), false)
  assert.equal(service.includes('readPurchases'), false)
  assert.equal(reference.includes('requirePermission'), false)
  assert.equal(reference.includes('config.'), false)
  assert.match(reference, /requireFacilityId/)
  assert.equal(catalog.includes('requirePermission'), false)
  assert.equal(/\bDELETE\b/.test(repo), false)
  assert.equal(/role\s*===|job_function\s*===/.test(service + repo), false)
  assert.equal(/parseFloat|Number\.parseFloat|\bFLOAT\b|\bDOUBLE\b/.test(service + repo), false)
  assert.match(repo, /facility_id = \$1/)
  for (const table of ['floors', 'rooms', 'floor_types', 'room_types', 'supply_items', 'stock_movements', 'supplier_bills', 'suppliers', 'residents', 'staff']) {
    assert.equal(new RegExp(`\\b${table}\\b`).test(repo), false, table)
  }
  for (const name of ['saveEquipment', 'openOrder', 'startOrder', 'cancelOrder', 'completeOrder']) {
    const body = sliceFn(service, name)
    assert.ok(body.indexOf('await authorize') < body.indexOf('withTransaction'), name)
    assert.ok(body.indexOf('withTransaction') < body.indexOf('writeAudit'), name)
  }
  const stock = sliceFn(service, 'issueOrderStock')
  assert.ok(stock.indexOf('await authorize') < stock.indexOf('recordStockIssueForTenant'))
  assert.ok(stock.indexOf('recordStockIssueForTenant') < stock.indexOf('withTransaction'))
  assert.ok(stock.indexOf('withTransaction') < stock.indexOf('writeAudit'))
  const payable = sliceFn(service, 'openOrderPayable')
  assert.ok(payable.indexOf('await authorize') < payable.indexOf('openPayableForTenant'))
  assert.ok(payable.indexOf('openPayableForTenant') < payable.indexOf('withTransaction'))
  assert.ok(payable.indexOf('withTransaction') < payable.indexOf('writeAudit'))

  assert.equal(assertOrderTransition('aberta', 'em_curso'), 'em_curso')
  assert.equal(assertOrderTransition('em_curso', 'concluida'), 'concluida')
  assert.equal(assertOrderTransition('em_curso', 'cancelada'), 'cancelada')
  assert.throws(() => assertOrderTransition('aberta', 'concluida'), rejected(400))
  assert.throws(() => assertOrderTransition('concluida', 'em_curso'), rejected(400))
  assert.equal(addCents(450, 3_200), 3_650)
  assert.equal(equipmentStatusOnOpen('operacional'), 'avariado')
  assert.equal(equipmentStatusOnStart('avariado'), 'em_manutencao')
  assert.equal(equipmentStatusOnComplete('em_manutencao'), 'operacional')
  assert.equal(occupancyBps(1, 2), 5_000)
  assert.equal(lodgingRoomStatus('ocupado', true, 2, 0), 'disponivel')
  assert.equal(lodgingRoomStatus('disponivel', true, 2, 1), 'parcial')
  assert.equal(lodgingRoomStatus('disponivel', true, 2, 2), 'ocupado')
  assert.equal(lodgingRoomStatus('em_manutencao', true, 2, 1), 'em_manutencao')
  assert.equal(lodgingRoomStatus('inativo', true, 1, 1), 'inativo')
  assert.equal(lodgingRoomStatus('ocupado', false, 1, 1), 'ocupado')
  let filledRooms = 0
  let filledBeds = 0
  for (let index = 0; index < 10; index += 1) {
    assert.equal(lodgingRoomStatus('disponivel', true, 2, 2), 'ocupado')
    filledRooms += 1
    filledBeds += 2
  }
  assert.equal(filledRooms, 10)
  assert.equal(filledBeds, 20)
  assert.equal(occupancyBps(filledBeds, 20), 10_000)
  assert.match(service, /from '\.\.\/clinica\/service\.ts'/)
  assert.match(service, /countActiveResidentsByRoom\(\{ facilityId \}\)/)
  const countSql = sliceFn(source('src/modules/clinica/repo.ts'), 'countActiveResidentsByRoom')
  assert.match(countSql, /facility_id = \$1/)
  assert.match(countSql, /status IN \('ativo', 'internado'\)/)
  assert.match(countSql, /GROUP BY room_id/)
  assert.equal(/full_name|tax_id|health_number|birth_date|\bnotes\b/.test(countSql), false)
  const countFn = sliceFn(source('src/modules/clinica/service-utentes.ts'), 'countActiveResidentsByRoom')
  assert.match(countFn, /requireFacilityId/)
  assert.equal(/full_name|tax_id|health_number|\bnotes\b/.test(countFn), false)
  assert.equal(placeLabel({ floorLabel: 'P1 · Alojamento', roomCode: '101', equipmentName: 'Caldeira' }), 'Caldeira · P1 · Alojamento · Quarto 101')
  assert.equal(formatEuros(3_650), '36,50 €')
  assert.equal(formatPercent(5_000), '50%')
  assert.equal(Number.isInteger(addCents(450, 3_200)), true)

  for (const file of ['MapaPanel.tsx', 'OrdensPanel.tsx', 'EquipamentosPanel.tsx']) {
    const panel = source(`src/modules/estrutura/routes/${file}`)
    assert.match(panel, /<Notice/)
    assert.match(panel, /DataTable/)
    assert.match(panel, /StatusBadge/)
    assert.equal(panel.includes('estrutura.'), false, file)
    assert.equal(panel.includes('maintenance.'), false, file)
    assert.equal(/role\s*===|job_function\s*===/.test(panel), false, file)
    assert.equal(panel.includes('parseFloat'), false, file)
  }
  assert.match(source('src/modules/estrutura/routes/MapaPanel.tsx'), /formatPercent/)
  assert.match(source('src/modules/estrutura/routes/labels.ts'), /Parcial/)
  assert.match(source('src/modules/estrutura/routes/OrdensPanel.tsx'), /formatEuros/)
  assert.match(source('src/modules/estrutura/routes/OrdensPanel.tsx'), /<Sheet/)
  assert.match(source('src/modules/estrutura/routes/EquipamentosPanel.tsx'), /<Btn/)
  assert.match(source('src/routes/estrutura.tsx'), /EstruturaPage/)
  assert.match(source('src/ui/nav.ts'), /to: '\/estrutura'[\s\S]*routed: true/)
  assert.match(source('src/routes/login.tsx'), /firstAccessiblePath/)
  assert.equal(firstAccessiblePath(['estrutura.floors.view']), '/estrutura')
  assert.equal(firstAccessiblePath(['maintenance.order.create']), '/estrutura')
  assert.equal(firstAccessiblePath(['clinica.resident.view', 'estrutura.floors.view']), '/clinica')
})

after(async () => {
  await closePool()
})

test('ADR-0002: o mapa, a ordem e o equipamento ficam no lar da sessão', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const ids = {
    role: '',
    viewRole: '',
    createRole: '',
    noneRole: '',
    keeper: '',
    viewer: '',
    creator: '',
    outsider: '',
    floorType: '',
    floor: '',
    roomType: '',
    room: '',
    spareRoom: '',
    item: '',
    supplier: '',
    foreignStaff: '',
    foreignRole: '',
    foreignEquipment: '',
  }

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Instalações')`, [OTHER_ID])
    const foreignRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Manutenção alheia', FALSE) RETURNING id`,
      [OTHER_ID, `ea${probe}`],
    )
    ids.foreignRole = foreignRole.rows[0]!.id
    const foreignStaff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [OTHER_ID, ids.foreignRole, `EA${probe}`, `Alheio ${probe}`],
    )
    ids.foreignStaff = foreignStaff.rows[0]!.id
    const foreignEquipment = await pool.query<{ id: string }>(
      `INSERT INTO equipment (facility_id, name, status) VALUES ($1, $2, 'operacional') RETURNING id`,
      [OTHER_ID, `Caldeira alheia ${probe}`],
    )
    ids.foreignEquipment = foreignEquipment.rows[0]!.id
    await pool.query(
      `INSERT INTO maintenance_orders (facility_id, equipment_id, reported_by, title) VALUES ($1, $2, $3, $4)`,
      [OTHER_ID, ids.foreignEquipment, ids.foreignStaff, `Ordem alheia ${probe}`],
    )

    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Manutenção de prova', FALSE) RETURNING id`,
      [FACILITY_ID, `es${probe}`],
    )
    ids.role = role.rows[0]!.id
    const viewRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Mapa de prova', FALSE) RETURNING id`,
      [FACILITY_ID, `ev${probe}`],
    )
    ids.viewRole = viewRole.rows[0]!.id
    const createRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Abertura de prova', FALSE) RETURNING id`,
      [FACILITY_ID, `ec${probe}`],
    )
    ids.createRole = createRole.rows[0]!.id
    const noneRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem instalações', FALSE) RETURNING id`,
      [FACILITY_ID, `ex${probe}`],
    )
    ids.noneRole = noneRole.rows[0]!.id
    for (const permission of ['estrutura.floors.view', 'estrutura.equipment.manage', 'maintenance.order.create', 'maintenance.order.manage']) {
      await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`, [FACILITY_ID, ids.role, permission])
    }
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'estrutura.floors.view')`, [FACILITY_ID, ids.viewRole])
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'maintenance.order.create')`, [FACILITY_ID, ids.createRole])
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'dashboard.view')`, [FACILITY_ID, ids.noneRole])

    const keeper = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.role, `ES${probe}`, `Técnico ${probe}`],
    )
    ids.keeper = keeper.rows[0]!.id
    const viewer = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.viewRole, `EV${probe}`, `Mapa ${probe}`],
    )
    ids.viewer = viewer.rows[0]!.id
    const creator = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.createRole, `EC${probe}`, `Aviso ${probe}`],
    )
    ids.creator = creator.rows[0]!.id
    const outsider = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.noneRole, `EO${probe}`, `Externo ${probe}`],
    )
    ids.outsider = outsider.rows[0]!.id

    const floorType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name, allows_residents) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Alojamento ${probe}`],
    )
    ids.floorType = floorType.rows[0]!.id
    const floor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, 'Piso prova') RETURNING id`,
      [FACILITY_ID, ids.floorType, `P${probe.slice(0, 4)}`],
    )
    ids.floor = floor.rows[0]!.id
    const roomType = await pool.query<{ id: string }>(
      `INSERT INTO room_types (facility_id, name, default_capacity) VALUES ($1, $2, 1) RETURNING id`,
      [FACILITY_ID, `Individual ${probe}`],
    )
    ids.roomType = roomType.rows[0]!.id
    const room = await pool.query<{ id: string }>(
      `INSERT INTO rooms (facility_id, floor_id, room_type_id, code, capacity, status) VALUES ($1, $2, $3, $4, 1, 'ocupado') RETURNING id`,
      [FACILITY_ID, ids.floor, ids.roomType, `A${probe.slice(0, 4)}`],
    )
    ids.room = room.rows[0]!.id
    const spare = await pool.query<{ id: string }>(
      `INSERT INTO rooms (facility_id, floor_id, room_type_id, code, capacity, status) VALUES ($1, $2, $3, $4, 1, 'disponivel') RETURNING id`,
      [FACILITY_ID, ids.floor, ids.roomType, `B${probe.slice(0, 4)}`],
    )
    ids.spareRoom = spare.rows[0]!.id
    const item = await pool.query<{ id: string }>(
      `INSERT INTO supply_items (facility_id, name, category, unit, current_qty, min_qty, avg_unit_cost_cents, active)
       VALUES ($1, $2, 'manutencao', 'un', 2.000, 0, 450, TRUE) RETURNING id`,
      [FACILITY_ID, `Vedante ${probe}`],
    )
    ids.item = item.rows[0]!.id
    const supplier = await pool.query<{ id: string }>(
      `INSERT INTO suppliers (facility_id, name) VALUES ($1, $2) RETURNING id`,
      [FACILITY_ID, `Prestador ${probe}`],
    )
    ids.supplier = supplier.rows[0]!.id

    const keeperSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.keeper, area: 'work' })
    const viewerSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.viewer, area: 'work' })
    const creatorSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.creator, area: 'work' })
    const outsiderSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.outsider, area: 'work' })
    const personal = await createSession({ facilityId: FACILITY_ID, staffId: ids.keeper, area: 'personal' })

    await assert.rejects(() => readMap(null), rejected(401))
    await assert.rejects(() => readMap(outsiderSession.token), rejected(403))
    await assert.rejects(() => readMap(personal.token), rejected(403))
    await assert.rejects(() => saveEquipment(viewerSession.token, { id: null, name: 'x', serialNo: '', status: 'operacional', floorId: null, roomId: null }), rejected(403))
    await assert.rejects(() => readOrders(viewerSession.token), rejected(403))

    const map = await readMap(viewerSession.token)
    const floorView = map.floors.find((item) => item.id === ids.floor)
    assert.ok(floorView)
    assert.equal(floorView.rooms.length, 2)
    assert.equal(floorView.rooms.every((room) => room.status === 'disponivel'), true)
    assert.equal(map.occupiedRooms, 0)
    assert.equal(map.lodgingRooms, 2)
    assert.equal(map.occupancyBps, 0)
    assert.equal(formatPercent(map.occupancyBps), '0%')
    assert.equal(map.floors.some((item) => item.equipment.some((piece) => piece.name === `Caldeira alheia ${probe}`)), false)

    const saved = await saveEquipment(keeperSession.token, {
      id: null,
      name: `Caldeira ${probe}`,
      serialNo: `SN-${probe}`,
      status: 'operacional',
      floorId: ids.floor,
      roomId: ids.room,
    })
    const piece = saved.items.find((item) => item.name === `Caldeira ${probe}`)
    assert.ok(piece)
    assert.equal(piece.status, 'operacional')
    assert.equal(piece.place.includes(`A${probe.slice(0, 4)}`), true)
    assert.equal(saved.items.some((item) => item.id === ids.foreignEquipment), false)

    await assert.rejects(
      () => openOrder(keeperSession.token, { title: `Solta ${probe}`, description: '', priority: 'normal', floorId: null, roomId: null, equipmentId: null }),
      rejected(400),
    )
    const opened = await openOrder(creatorSession.token, {
      title: `Fuga ${probe}`,
      description: 'Válvula a pingar',
      priority: 'alta',
      floorId: null,
      roomId: null,
      equipmentId: piece.id,
    })
    const order = opened.orders.find((item) => item.title === `Fuga ${probe}`)
    assert.ok(order)
    assert.equal(order.status, 'aberta')
    assert.equal(order.place.includes(`Caldeira ${probe}`), true)
    assert.equal(opened.orders.some((item) => item.title === `Ordem alheia ${probe}`), false)
    const broken = await readEquipment(keeperSession.token)
    assert.equal(broken.items.find((item) => item.id === piece.id)?.status, 'avariado')
    await assert.rejects(() => startOrder(creatorSession.token, { orderId: order.id }), rejected(403))
    await assert.rejects(() => completeOrder(keeperSession.token, { orderId: order.id }), rejected(400))
    await assert.rejects(
      () =>
        issueOrderStock(keeperSession.token, {
          orderId: order.id,
          supplyItemId: ids.item,
          quantityMilli: 1_000,
          reason: `Vedante ${probe}`,
        }),
      rejected(400),
    )

    const started = await startOrder(keeperSession.token, { orderId: order.id })
    assert.equal(started.orders.find((item) => item.id === order.id)?.status, 'em_curso')
    assert.equal((await readEquipment(keeperSession.token)).items.find((item) => item.id === piece.id)?.status, 'em_manutencao')
    const supplied = await issueOrderStock(keeperSession.token, {
      orderId: order.id,
      supplyItemId: ids.item,
      quantityMilli: 1_000,
      reason: `Vedante ${probe}`,
    })
    assert.equal(supplied.orders.find((item) => item.id === order.id)?.stockCostCents, 450)
    assert.equal(formatEuros(450), '4,50 €')
    const balance = await pool.query<{ current_qty: string }>(
      `SELECT current_qty::text AS current_qty FROM supply_items WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, ids.item],
    )
    assert.equal(balance.rows[0]?.current_qty, '1.000')
    const movement = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM stock_movements WHERE facility_id = $1 AND maintenance_order_id = $2 AND movement_type = 'saida_manutencao'`,
      [FACILITY_ID, order.id],
    )
    assert.equal(movement.rows[0]?.n, '1')

    const billed = await openOrderPayable(keeperSession.token, {
      orderId: order.id,
      supplierId: ids.supplier,
      invoiceNumber: `OM ${probe}`,
      issuedOn: '2026-12-05',
      dueOn: '2026-12-20',
      totalCents: 3_200,
    })
    const withBill = billed.orders.find((item) => item.id === order.id)
    assert.equal(withBill?.externalCostCents, 3_200)
    assert.equal(withBill?.totalCents, 3_650)
    assert.equal(formatEuros(withBill?.totalCents ?? 0), '36,50 €')
    const bill = await pool.query<{ total_cents: string }>(
      `SELECT total_cents::text AS total_cents FROM supplier_bills WHERE facility_id = $1 AND maintenance_order_id = $2 AND invoice_number = $3`,
      [FACILITY_ID, order.id, `OM ${probe}`],
    )
    assert.equal(bill.rows[0]?.total_cents, '3200')

    const done = await completeOrder(keeperSession.token, { orderId: order.id })
    const closed = done.orders.find((item) => item.id === order.id)
    assert.equal(closed?.status, 'concluida')
    assert.equal(closed?.totalCents, 3_650)
    assert.ok(closed?.closedAt)
    assert.equal((await readEquipment(keeperSession.token)).items.find((item) => item.id === piece.id)?.status, 'operacional')
    const movementsRemain = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM stock_movements WHERE facility_id = $1 AND maintenance_order_id = $2`,
      [FACILITY_ID, order.id],
    )
    assert.equal(movementsRemain.rows[0]?.n, '1')
    await assert.rejects(
      () => cancelOrder(keeperSession.token, { orderId: order.id }),
      rejected(400),
    )

    const audit = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM audit_log WHERE facility_id = $1 AND actor_staff_id = $2 AND action = 'maintenance.complete'`,
      [FACILITY_ID, ids.keeper],
    )
    assert.equal(Number(audit.rows[0]?.n) > 0, true)
  } finally {
    const staffIds = [ids.keeper, ids.viewer, ids.creator, ids.outsider].filter(Boolean)
    await pool.query(`DELETE FROM stock_movements WHERE facility_id = $1 AND supply_item_id = $2`, [FACILITY_ID, ids.item || '00000000-0000-4000-8000-000000000000'])
    await pool.query(`DELETE FROM supplier_bills WHERE facility_id = $1 AND invoice_number = $2`, [FACILITY_ID, `OM ${probe}`])
    await pool.query(`DELETE FROM maintenance_orders WHERE facility_id = $1 AND title = $2`, [FACILITY_ID, `Fuga ${probe}`])
    await pool.query(`DELETE FROM equipment WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Caldeira ${probe}`])
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [ids.role, ids.viewRole, ids.createRole, ids.noneRole].filter(Boolean)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    await pool.query(`DELETE FROM supply_items WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Vedante ${probe}`])
    await pool.query(`DELETE FROM suppliers WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Prestador ${probe}`])
    if (ids.room) await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.room])
    if (ids.spareRoom) await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.spareRoom])
    if (ids.roomType) await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.roomType])
    if (ids.floor) await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floor])
    if (ids.floorType) await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floorType])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})

test('ADR-0001: admitir utentes atualiza o mapa e a visão geral sem ficha clínica', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const secretName = `Utente secreto ${probe}`
  const secretTax = `NIF${probe}`
  const secretHealth = `SNS${probe}`
  const secretNote = `nota clinica ${probe}`
  const altaName = `Alta secreta ${probe}`
  const ids = {
    writerRole: '',
    readerRole: '',
    writer: '',
    reader: '',
    floorType: '',
    floor: '',
    roomType: '',
    residentType: '',
    rooms: [] as string[],
  }
  const hidden = [secretName, secretTax, secretHealth, secretNote, altaName]

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Ocupação')`, [OTHER_ID])

    const writerRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Admissão ocupação', FALSE) RETURNING id`,
      [FACILITY_ID, `ow${probe}`],
    )
    ids.writerRole = writerRole.rows[0]!.id
    const readerRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Mapa ocupação', FALSE) RETURNING id`,
      [FACILITY_ID, `or${probe}`],
    )
    ids.readerRole = readerRole.rows[0]!.id
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'clinica.resident.write')`, [
      FACILITY_ID,
      ids.writerRole,
    ])
    for (const permission of ['dashboard.view', 'estrutura.floors.view']) {
      await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`, [
        FACILITY_ID,
        ids.readerRole,
        permission,
      ])
    }

    const writer = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.writerRole, `OW${probe}`, `Admissão ${probe}`],
    )
    ids.writer = writer.rows[0]!.id
    const reader = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.readerRole, `OR${probe}`, `Leitura ${probe}`],
    )
    ids.reader = reader.rows[0]!.id

    const floorType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name, allows_residents) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Alojamento duplo ${probe}`],
    )
    ids.floorType = floorType.rows[0]!.id
    const floor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, 'Piso duplo') RETURNING id`,
      [FACILITY_ID, ids.floorType, `D${probe.slice(0, 6)}`],
    )
    ids.floor = floor.rows[0]!.id
    const roomType = await pool.query<{ id: string }>(
      `INSERT INTO room_types (facility_id, name, default_capacity) VALUES ($1, $2, 2) RETURNING id`,
      [FACILITY_ID, `Duplo ${probe}`],
    )
    ids.roomType = roomType.rows[0]!.id
    const residentType = await pool.query<{ id: string }>(
      `INSERT INTO resident_types (facility_id, name, active) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Residente ${probe}`],
    )
    ids.residentType = residentType.rows[0]!.id
    for (let index = 0; index < 10; index += 1) {
      const room = await pool.query<{ id: string }>(
        `INSERT INTO rooms (facility_id, floor_id, room_type_id, code, capacity, status)
         VALUES ($1, $2, $3, $4, 2, 'disponivel') RETURNING id`,
        [FACILITY_ID, ids.floor, ids.roomType, `D${probe}${index}`],
      )
      ids.rooms.push(room.rows[0]!.id)
    }

    const writerSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.writer, area: 'work' })
    const readerSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.reader, area: 'work' })
    const empty = await readMap(readerSession.token)
    const emptyFloor = empty.floors.find((item) => item.id === ids.floor)
    assert.ok(emptyFloor)
    assert.equal(emptyFloor.rooms.length, 10)
    assert.equal(emptyFloor.rooms.every((room) => room.status === 'disponivel'), true)
    assert.equal(empty.occupiedRooms, 0)
    assert.equal(empty.lodgingRooms, 10)
    assert.equal(empty.occupancyBps, 0)

    const admit = async (roomId: string, fullName: string, status: 'ativo' | 'internado' | 'alta', clinical: boolean) => {
      const saved = await saveResident(writerSession.token, {
        id: null,
        fullName,
        title: '',
        birthDate: clinical ? '1938-04-02' : '',
        taxId: clinical ? secretTax : '',
        healthNumber: clinical ? secretHealth : '',
        idDocument: '',
        admittedOn: '2026-12-01',
        status,
        dischargedOn: status === 'alta' ? '2026-12-02' : '',
        roomId,
        residentTypeId: ids.residentType,
        notes: clinical ? secretNote : '',
        families: [],
      })
      return saved.residents.find((item) => item.fullName === fullName)
    }

    const first = await admit(ids.rooms[0]!, secretName, 'ativo', true)
    assert.ok(first)
    const partial = await readMap(readerSession.token)
    assert.equal(partial.floors.find((item) => item.id === ids.floor)?.rooms.find((room) => room.id === ids.rooms[0])?.status, 'parcial')
    assert.equal(partial.occupiedRooms, 1)
    assert.equal(partial.occupancyBps, occupancyBps(1, 20))

    for (let index = 0; index < 10; index += 1) {
      const roomId = ids.rooms[index]!
      if (index === 0) await admit(roomId, `Utente ${probe}-0-b`, 'ativo', false)
      else {
        await admit(roomId, `Utente ${probe}-${index}-a`, 'ativo', false)
        await admit(roomId, `Utente ${probe}-${index}-b`, index === 9 ? 'internado' : 'ativo', false)
      }
    }
    await admit(ids.rooms[0]!, altaName, 'alta', false)
    await pool.query(
      `INSERT INTO residents (facility_id, room_id, full_name, status, notes) VALUES ($1, $2, $3, 'ativo', $4)`,
      [OTHER_ID, ids.rooms[0], `Alheio ${probe}`, secretNote],
    )

    const counts = await countActiveResidentsByRoom({ facilityId: FACILITY_ID })
    for (const roomId of ids.rooms) assert.equal(counts[roomId], 2)
    assert.equal(Object.keys(counts).length, 10)
    assert.equal(hidden.some((token) => JSON.stringify(counts).includes(token)), false)

    const map = await readMap(readerSession.token)
    const floorView = map.floors.find((item) => item.id === ids.floor)
    assert.ok(floorView)
    assert.equal(floorView.rooms.every((room) => room.status === 'ocupado'), true)
    assert.equal(map.occupiedRooms, 10)
    assert.equal(map.lodgingRooms, 10)
    assert.equal(map.occupancyBps, 10_000)
    assert.equal(formatPercent(map.occupancyBps), '100%')
    const stored = await pool.query<{ status: string }>(`SELECT status FROM rooms WHERE facility_id = $1 AND id = $2`, [
      FACILITY_ID,
      ids.rooms[0],
    ])
    assert.equal(stored.rows[0]?.status, 'disponivel')
    const mapText = JSON.stringify(map)
    assert.equal(hidden.some((token) => mapText.includes(token)), false)
    assert.equal(mapText.includes(`Alheio ${probe}`), false)

    const panel = await readShiftPanel(readerSession.token, new Date('2026-12-05T10:00:00.000Z'))
    const occupancy = panel.kpis.find((item) => item.label === 'Ocupação')
    assert.deepEqual(occupancy, {
      label: 'Ocupação',
      group: 'operacao',
      kind: 'bps',
      value: 10_000,
      detail: '20 de 20 camas · 10 de 10 quartos',
      link: { to: '/estrutura', search: { tab: 'mapa' } },
    })
    const panelText = JSON.stringify(panel)
    assert.equal(hidden.some((token) => panelText.includes(token)), false)
    assert.equal(panelText.includes('clinica.'), false)
    assert.equal(panelText.includes('estrutura.'), false)

    await pool.query(`UPDATE residents SET status = 'alta', discharged_on = DATE '2026-12-03' WHERE facility_id = $1 AND id = $2`, [
      FACILITY_ID,
      first.id,
    ])
    const later = await readMap(readerSession.token)
    assert.equal(later.floors.find((item) => item.id === ids.floor)?.rooms.find((room) => room.id === ids.rooms[0])?.status, 'parcial')
    assert.equal(later.occupiedRooms, 10)
    assert.equal(later.lodgingRooms, 10)
    assert.equal(later.occupancyBps, occupancyBps(19, 20))
    const laterPanel = await readShiftPanel(readerSession.token, new Date('2026-12-05T10:00:00.000Z'))
    assert.deepEqual(laterPanel.kpis.find((item) => item.label === 'Ocupação'), {
      label: 'Ocupação',
      group: 'operacao',
      kind: 'bps',
      value: occupancyBps(19, 20),
      detail: '19 de 20 camas · 10 de 10 quartos',
      link: { to: '/estrutura', search: { tab: 'mapa' } },
    })
    assert.equal(hidden.some((token) => JSON.stringify(later).includes(token)), false)
  } finally {
    await pool.query(`DELETE FROM residents WHERE full_name LIKE $1`, [`%${probe}%`])
    const staffIds = [ids.writer, ids.reader].filter(Boolean)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [ids.writerRole, ids.readerRole].filter(Boolean)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM role_permissions WHERE role_id = ANY($1::uuid[])`, [roleIds])
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    if (ids.rooms.length > 0) await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, ids.rooms])
    if (ids.roomType) await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.roomType])
    if (ids.residentType) await pool.query(`DELETE FROM resident_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.residentType])
    if (ids.floor) await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floor])
    if (ids.floorType) await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floorType])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})
