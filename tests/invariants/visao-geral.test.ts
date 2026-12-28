import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { currentShift as clinicalShift } from '../../src/modules/clinica/rules.ts'
import { formatCelsius, formatEuros, formatIsoDate, formatPercent, formatPtDateTime } from '../../src/modules/visao-geral/routes/display-units.ts'
import { movementLabel, movementTone } from '../../src/modules/visao-geral/routes/labels.ts'
import { composeShiftBoard, currentShift } from '../../src/modules/visao-geral/rules.ts'
import type { ShiftSources } from '../../src/modules/visao-geral/schemas.ts'
import { readShiftPanel } from '../../src/modules/visao-geral/service.ts'
import { firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000d1'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  const next = text.indexOf('\nexport async function ', start + 10)
  return text.slice(start, next === -1 ? undefined : next)
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

function emptySources(): ShiftSources {
  return {
    residents: null,
    alerts: null,
    nursing: null,
    handover: null,
    map: null,
    orders: null,
    gate: null,
    visits: null,
    scale: null,
    attendance: null,
    vacations: null,
    cash: null,
    stockLow: null,
    invoices: null,
    closings: null,
    facility: null,
    clinicalTenths: null,
    fieldResidents: null,
    own: null,
  }
}

test('ADR-0003: a visão geral valida a permissão e não cruza repositórios', () => {
  const service = source('src/modules/visao-geral/service.ts')
  const page = source('src/modules/visao-geral/routes/VisaoGeralPage.tsx')
  const route = source('src/routes/visao-geral.tsx')
  const body = sliceFn(service, 'readShiftPanel')
  assert.ok(body.indexOf("'dashboard.view'") < body.indexOf('listAlerts'))
  assert.equal(/from '\.\.\/[^']+\/repo/.test(service), false)
  assert.equal(/\bSELECT\b/.test(service), false)
  assert.equal(service.includes('getWorkspace'), false)
  assert.equal(/role\s*===|job_function\s*===/.test(service + page), false)
  assert.match(route, /VisaoGeralPage/)
  assert.match(source('src/ui/nav.ts'), /to: '\/visao-geral'[\s\S]*routed: true/)
  assert.match(source('src/routes/login.tsx'), /firstAccessiblePath/)
  assert.equal(firstAccessiblePath(['dashboard.view', 'clinica.resident.view']), '/visao-geral')
  assert.equal(firstAccessiblePath(['clinica.resident.view']), '/clinica')
  assert.equal(firstAccessiblePath(['rececao.portaria.manage']), '/rececao')
  assert.equal(firstAccessiblePath(['pda.record.create']), '/pessoal')
  assert.equal(page.includes('dashboard.'), false)
  assert.equal(page.includes('clinica.'), false)
  assert.match(page, /formatEuros/)
  assert.match(page, /formatPercent/)
  assert.match(page, /°C/)
  assert.match(page, /formatIsoDate/)
  assert.match(page, /formatPtDateTime/)
  assert.match(page, /<DataTable/)
  assert.match(page, /<StatusBadge/)
  assert.match(page, /<Notice/)
  assert.match(page, /<Btn/)
  assert.equal(formatEuros(123456), '1 234,56 €')
  assert.equal(formatEuros(0), '0,00 €')
  assert.equal(formatPercent(7500), '75%')
  assert.equal(formatPercent(0), '0%')
  assert.equal(formatCelsius(378), '37,8')
  assert.match(page, /movementLabel\(row\.personKind, row\.closedAt\)/)
  assert.match(page, /movementTone\(row\.personKind, row\.closedAt\)/)
  assert.equal(movementLabel('resident', null), 'Fora')
  assert.equal(movementTone('resident', null), 'warn')
  assert.equal(movementLabel('resident', '2026-12-05T10:00:00.000Z'), 'Voltou')
  assert.equal(movementTone('resident', '2026-12-05T10:00:00.000Z'), 'success')
  assert.equal(movementLabel('staff', null), 'No lar')
  assert.equal(movementTone('staff', null), 'brand')
  assert.equal(movementLabel('staff', '2026-12-05T11:00:00.000Z'), 'Saiu')
  assert.equal(movementTone('staff', '2026-12-05T11:00:00.000Z'), 'neutral')
  assert.equal(movementLabel('visitor', null), 'No lar')
  assert.equal(movementLabel('visitor', '2026-12-05T11:00:00.000Z'), 'Saiu')
  assert.equal(movementTone('visitor', '2026-12-05T11:00:00.000Z'), 'neutral')
  assert.equal(movementLabel('family', null), 'No lar')
  assert.equal(movementLabel('family', '2026-12-05T11:00:00.000Z'), 'Saiu')
  assert.equal(movementTone('family', null), 'brand')
  assert.equal(formatIsoDate('2026-12-05'), '05/12/2026')
  assert.match(formatPtDateTime('2026-12-05T15:30:00.000Z'), /^05\/12\/2026 /)
  const morning = new Date('2026-12-05T08:30:00.000Z')
  const night = new Date('2026-12-06T02:00:00.000Z')
  assert.deepEqual(currentShift(morning), clinicalShift(morning))
  assert.deepEqual(currentShift(night), clinicalShift(night))
  assert.equal(currentShift(night).shiftCode, 'N')
  assert.equal(currentShift(night).shiftDate, '2026-12-05')
})

test('ADR-0001: o painel reduz os serviços a indicadores sem identificadores', () => {
  const now = new Date('2026-12-05T10:00:00.000Z')
  const board = composeShiftBoard(
    {
      ...emptySources(),
      residents: [
        { status: 'ativo', watch: true },
        { status: 'ativo', watch: false },
        { status: 'internado', watch: false },
        { status: 'alta', watch: false },
      ],
      alerts: [
        { level: 'aviso', status: 'resolvido', title: 'Já tratado', residentName: 'Ana', ownerName: 'Enfermeira Carla', createdAt: '2026-12-05T08:00:00.000Z' },
        { level: 'critico', status: 'aberto', title: 'Queda', residentName: 'Ana', ownerName: 'Enfermeira Carla', createdAt: '2026-12-05T09:00:00.000Z' },
        { level: 'aviso', status: 'aberto', title: 'Sono agitado', residentName: null, ownerName: null, createdAt: '2026-12-05T09:30:00.000Z' },
      ],
      nursing: {
        tempHighTenths: 378,
        meds: [{ status: 'aprazado', residentName: 'Ana', name: 'Paracetamol', dueTime: '08:00' }, { status: 'sos', residentName: 'Ana', name: 'SOS', dueTime: null }, { status: 'administrado', residentName: 'Ana', name: 'Feito', dueTime: '07:00' }],
        vitals: [
          { residentName: 'Ana', occurredAt: '2026-12-05T08:00:00.000Z', tempTenths: 372 },
          { residentName: 'Bruno', occurredAt: '2026-12-05T09:15:00.000Z', tempTenths: 385 },
        ],
      },
      handover: { status: 'rascunho' },
      map: { occupiedRooms: 3, lodgingRooms: 4, occupiedBeds: 6, lodgingBeds: 8, occupancyBps: 7500 },
      orders: [
        { title: 'Torneira', place: 'Piso 1', status: 'aberta', priority: 'alta', totalCents: 150, openedAt: '2026-12-04T10:00:00.000Z', providerName: 'Canalizador' },
        { title: 'Fechada', place: 'Piso 0', status: 'concluida', priority: 'normal', totalCents: 900, openedAt: '2026-12-01T10:00:00.000Z', providerName: null },
        { title: 'Luz', place: 'Piso 2', status: 'em_curso', priority: 'normal', totalCents: 50, openedAt: '2026-12-05T09:00:00.000Z', providerName: null },
      ],
      gate: {
        day: '2026-12-05',
        passes: [
          { personName: 'Carla', personKind: 'family', openedAt: '2026-12-05T09:00:00.000Z', closedAt: null },
          { personName: 'Dinis', personKind: 'visitor', openedAt: '2026-12-05T09:10:00.000Z', closedAt: '2026-12-05T10:00:00.000Z' },
        ],
      },
      visits: [{ status: 'pedido', visitorName: 'Maria', residentName: 'Ana', scheduledAt: '2026-12-05T09:00' }, { status: 'entrou', visitorName: 'João', residentName: 'Ana', scheduledAt: '2026-12-05T08:00' }],
      scale: [
        { staffName: 'Eva', workDate: '2026-12-05', cellCode: 'M' },
        { staffName: 'Filipe', workDate: '2026-12-05', cellCode: 'T' },
        { staffName: 'Guida', workDate: '2026-12-05', cellCode: 'D' },
      ],
      attendance: {
        records: [{ workDate: '2026-12-05', clockOut: null }, { workDate: '2026-12-04', clockOut: null }],
        overtime: [{ status: 'pendente_aprovacao' }, { status: 'aprovada' }],
      },
      vacations: [{ status: 'pedido' }, { status: 'aprovado' }],
      cash: { receivableCents: 1000, closingReceivableCents: 700, legacyReceivableCents: 300, payableCents: 250, netOpenCents: 750, stockCents: 80 },
      stockLow: 2,
      invoices: [
        { status: 'em_atraso', totalCents: 1000, paidCents: 250 },
        { status: 'paga', totalCents: 500, paidCents: 500 },
      ],
      closings: [{ status: 'exportado', residentName: 'Ana', dueDate: '2026-12-01', openCents: 200 }],
      facility: {
        visitHoursStart: '09:00',
        visitHoursEnd: '19:00',
        holidays: [{ holidayDate: '2026-12-05', name: 'Feriado municipal' }],
      },
      clinicalTenths: 400,
      fieldResidents: 6,
      own: { cellCode: 'M', vacationLeft: 12, clockedIn: true, pinDefined: false },
    },
    now,
  )

  assert.equal(board.shiftCode, 'M')
  assert.equal(board.holidayName, 'Feriado municipal')
  assert.deepEqual(board.visitWindow, { start: '09:00', end: '19:00' })
  assert.equal(board.handover, 'rascunho')
  assert.equal(board.pdaPinDefined, false)
  assert.deepEqual(board.alerts?.map((alert) => alert.title), ['Queda', 'Sono agitado'])
  assert.equal(board.movements?.length, 2)
  assert.deepEqual(board.crew?.map((row) => row.staffName), ['Eva', 'Guida'])
  assert.equal(board.orders?.length, 2)
  const kpi = (label: string) => board.kpis.find((item) => item.label === label)
  const kpiCore = (label: string) => {
    const item = kpi(label)
    if (!item) return item
    const { link: _link, group: _group, ...core } = item
    return core
  }
  assert.deepEqual(kpi('Alertas abertos'), {
    label: 'Alertas abertos',
    group: 'clinico',
    kind: 'count',
    value: 2,
    detail: null,
    link: { to: '/clinica', search: { tab: 'alertas', status: 'aberto' } },
  })
  assert.deepEqual(kpiCore('Ocupação'), { label: 'Ocupação', kind: 'bps', value: 7500, detail: '6 de 8 camas · 3 de 4 quartos' })
  assert.deepEqual(kpiCore('Utentes ativos'), { label: 'Utentes ativos', kind: 'count', value: 2, detail: null })
  assert.deepEqual(kpiCore('Em vigilância'), { label: 'Em vigilância', kind: 'count', value: 1, detail: null })
  assert.deepEqual(kpiCore('Limiar de temperatura'), { label: 'Limiar de temperatura', kind: 'celsius', tenths: 378, detail: null })
  assert.deepEqual(kpiCore('Última temperatura'), { label: 'Última temperatura', kind: 'celsius', tenths: 385, detail: 'Bruno' })
  assert.deepEqual(kpiCore('Custo das ordens'), { label: 'Custo das ordens', kind: 'cents', value: 200, detail: null })
  assert.deepEqual(kpiCore('Em atraso'), { label: 'Em atraso', kind: 'cents', value: 950, detail: '1 fechos · 1 faturas antigas' })
  assert.equal(board.urgencies[0]?.tone, 'danger')
  assert.equal(board.alerts?.[0]?.ownerName, 'Enfermeira Carla')
  assert.deepEqual(kpiCore('A receber'), { label: 'A receber', kind: 'cents', value: 1000, detail: 'Fechos e faturas antigas reconciliados na Caixa' })
  assert.deepEqual(kpiCore('Utentes no PDA'), { label: 'Utentes no PDA', kind: 'count', value: 6, detail: null })
  assert.equal(JSON.stringify(board).includes('00000000-0000-4000-8000'), false)
  const hidden = composeShiftBoard(emptySources(), now)
  assert.equal(hidden.alerts, null)
  assert.equal(hidden.kpis.length, 0)
})

after(async () => {
  await closePool()
})

test('ADR-0002: o painel só mostra a fatia que a permissão do serviço deixa ver', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const title = `Queda ${probe}`
  const ids = { dashRole: '', alertRole: '', deniedRole: '', dash: '', alert: '', denied: '' }

  const insertRole = async (code: string, name: string, permissions: string[]) => {
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, $3, FALSE) RETURNING id`,
      [FACILITY_ID, code, name],
    )
    const roleId = role.rows[0]!.id
    for (const permission of permissions) {
      await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`, [
        FACILITY_ID,
        roleId,
        permission,
      ])
    }
    return roleId
  }
  const insertStaff = async (roleId: string, badge: string, name: string) => {
    const staff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, roleId, badge, name],
    )
    return staff.rows[0]!.id
  }

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Painel')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    await pool.query(`INSERT INTO alerts (facility_id, level, title) VALUES ($1, 'critico', $2)`, [OTHER_ID, title])
    await pool.query(`INSERT INTO alerts (facility_id, level, title, status) VALUES ($1, 'aviso', $2, 'aberto')`, [FACILITY_ID, title])
    await pool.query(`INSERT INTO alerts (facility_id, level, title, status) VALUES ($1, 'aviso', $2, 'resolvido')`, [
      FACILITY_ID,
      `${title} resolvido`,
    ])

    ids.dashRole = await insertRole(`vg_${probe}`, 'Painel prova', ['dashboard.view'])
    ids.alertRole = await insertRole(`vga_${probe}`, 'Painel alertas', ['dashboard.view', 'clinica.alert.view'])
    ids.deniedRole = await insertRole(`vgd_${probe}`, 'Sem painel', ['clinica.alert.view'])
    ids.dash = await insertStaff(ids.dashRole, `D${probe}`, `Painel ${probe}`)
    ids.alert = await insertStaff(ids.alertRole, `A${probe}`, `Alertas ${probe}`)
    ids.denied = await insertStaff(ids.deniedRole, `N${probe}`, `Negado ${probe}`)

    const dash = await createSession({ facilityId: FACILITY_ID, staffId: ids.dash, area: 'work' })
    const alert = await createSession({ facilityId: FACILITY_ID, staffId: ids.alert, area: 'work' })
    const denied = await createSession({ facilityId: FACILITY_ID, staffId: ids.denied, area: 'work' })
    const personal = await createSession({ facilityId: FACILITY_ID, staffId: ids.alert, area: 'personal' })
    const admin = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })

    const hidden = await readShiftPanel(dash.token, new Date('2026-12-05T10:00:00.000Z'))
    assert.equal(hidden.alerts, null)
    assert.equal(JSON.stringify(hidden).includes(title), false)
    assert.equal(hidden.kpis.some((item) => item.label === 'O seu posto'), true)

    const visible = await readShiftPanel(alert.token, new Date('2026-12-05T10:00:00.000Z'))
    assert.equal(visible.alerts?.some((row) => row.title === title), true)
    assert.equal(visible.alerts?.some((row) => row.title.includes('resolvido')), false)
    assert.equal(JSON.stringify(visible).includes(OTHER_ID), false)
    assert.match(JSON.stringify(visible), /"kind":"count"/)

    const full = await readShiftPanel(admin.token, new Date('2026-12-05T10:00:00.000Z'))
    assert.equal(full.kpis.some((item) => item.kind === 'cents'), true)
    assert.equal(full.kpis.some((item) => item.kind === 'bps'), true)
    assert.equal(full.kpis.some((item) => item.kind === 'celsius' && item.tenths === 378), true)
    assert.deepEqual(full.visitWindow, { start: '09:00', end: '19:00' })

    await assert.rejects(() => readShiftPanel(denied.token), rejected(403))
    await assert.rejects(() => readShiftPanel(personal.token), rejected(403))
    await assert.rejects(() => readShiftPanel(null), rejected(401))
  } finally {
    await pool.query(`DELETE FROM alerts WHERE facility_id = $1 AND title LIKE $2`, [FACILITY_ID, `%${probe}%`])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    const staffIds = [ids.dash, ids.alert, ids.denied].filter(Boolean)
    const roleIds = [ids.dashRole, ids.alertRole, ids.deniedRole].filter(Boolean)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM staff_sessions WHERE staff_id = ANY($1::uuid[])`, [staffIds])
      await pool.query(`DELETE FROM staff WHERE id = ANY($1::uuid[])`, [staffIds])
    }
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM role_permissions WHERE role_id = ANY($1::uuid[])`, [roleIds])
      await pool.query(`DELETE FROM roles WHERE id = ANY($1::uuid[])`, [roleIds])
    }
  }
})
