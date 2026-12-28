import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { hashToken } from '../../src/core/auth/token.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import {
  approveVisit,
  cancelVisit,
  closeGate,
  openResidentGate,
  openStaffGate,
  openVisitGate,
  readFamilyChannel,
  readGate,
  readVisits,
  refuseVisit,
  registerWalkIn,
  requestVisit,
  sendFamilyMessage,
} from '../../src/modules/rececao/service.ts'
import { approveAttendance, closeTimesheet, readAttendance, recordAttendanceForTenant } from '../../src/modules/rh/service.ts'
import { assertVisitTransition, currentLisbonTime, lisbonWallToUtc, parseLisbonLocal, todayLisbon } from '../../src/modules/rececao/rules.ts'
import { firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000d2'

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

test('ADR-0003: receção valida permissão, tenant e fronteira antes da escrita', () => {
  const service = source('src/modules/rececao/service.ts')
  const repo = source('src/modules/rececao/repo.ts')
  assert.match(service, /from '\.\.\/clinica\/service\.ts'/)
  assert.match(service, /from '\.\.\/rh\/service\.ts'/)
  assert.match(service, /listResidentsForTenant/)
  assert.match(service, /readResidentFileForTenant/)
  assert.match(service, /listStaffForTenant/)
  assert.match(service, /readDayScaleForTenant/)
  assert.match(service, /recordAttendanceForTenant/)
  assert.equal(/clinica\/repo|rh\/repo|gestao\/repo/.test(service), false)
  assert.equal(service.includes('readRhConfig'), false)
  assert.equal(service.includes('readClinicalSettings'), false)
  assert.equal(service.includes('readSpaces'), false)
  assert.equal(service.includes('listStaff('), false)
  assert.equal(service.includes('listResidents('), false)
  for (const name of ['openVisitGate', 'openResidentGate', 'registerWalkIn', 'sendFamilyMessage', 'requestVisit']) {
    const body = sliceFn(service, name)
    assert.ok(body.indexOf('await authorize') < body.indexOf('withTransaction'), name)
    assert.ok(body.indexOf('withTransaction') < body.indexOf('writeAudit'), name)
  }
  const staffGate = sliceFn(service, 'openStaffGate')
  assert.ok(staffGate.indexOf('await authorize') < staffGate.indexOf('await punch'))
  assert.ok(staffGate.indexOf('await punch') < staffGate.indexOf('withTransaction'))
  assert.match(service.slice(service.indexOf('async function punch')), /recordAttendanceForTenant/)
  const decision = service.slice(service.indexOf('async function decideVisit'))
  assert.ok(decision.indexOf('await authorize') < decision.indexOf('withTransaction'))
  assert.equal(/role\s*===|job_function\s*===/.test(service + repo), false)
  for (const table of ['residents', 'families', 'attendance_records', 'facility_settings', 'rooms', 'roles']) {
    assert.equal(new RegExp(`\\b${table}\\b`).test(repo), false, table)
  }
  assert.equal(/\bFROM staff\b|\bJOIN staff\b|\bINTO staff\b/.test(repo), false)
  assert.match(repo, /facility_id = \$1/)
  assert.match(repo, /INSERT INTO visits/)
  assert.match(repo, /INSERT INTO gate_passes/)
  assert.match(repo, /INSERT INTO family_messages/)
  assert.match(repo, /INSERT INTO whatsapp_outbox/)
  assert.equal(/parseFloat|Number\.parseFloat/.test(service + repo), false)

  for (const file of ['PortariaPanel.tsx', 'VisitasPanel.tsx', 'FamiliasPanel.tsx']) {
    const panel = source(`src/modules/rececao/routes/${file}`)
    assert.match(panel, /<Notice/)
    assert.match(panel, /DataTable/)
    assert.match(panel, /<Sheet/)
    assert.match(panel, /<Btn/)
    assert.match(panel, /formatPtDateTime/)
    assert.equal(panel.includes('rececao.'), false, file)
    assert.equal(/role\s*===|job_function\s*===/.test(panel), false, file)
    assert.equal(panel.includes('parseFloat'), false, file)
  }
  assert.match(source('src/modules/rececao/routes/PortariaPanel.tsx'), /density=\{density\}/)
  assert.match(source('src/modules/rececao/routes/PortariaPanel.tsx'), /Ecrã cheio/)
  assert.match(source('src/modules/rececao/routes/PortariaPanel.tsx'), /Altura das linhas/)
  assert.match(source('src/modules/rececao/routes/PortariaPanel.tsx'), /StatusBadge/)
  assert.match(source('src/modules/rececao/routes/VisitasPanel.tsx'), /StatusBadge/)
  assert.match(source('src/modules/rececao/routes/VisitasPanel.tsx'), /Pendentes/)
  assert.match(source('src/modules/rececao/routes/FamiliasPanel.tsx'), /Enviar relatório/)
  assert.match(source('src/routes/rececao.tsx'), /RececaoPage/)
  assert.match(source('src/ui/nav.ts'), /to: '\/rececao'[\s\S]*routed: true/)
  assert.match(source('src/routes/login.tsx'), /firstAccessiblePath/)
  assert.equal(firstAccessiblePath(['rececao.portaria.manage']), '/rececao')
  assert.equal(firstAccessiblePath(['clinica.resident.view', 'rececao.visit.view']), '/clinica')
  assert.equal(firstAccessiblePath(['rececao.visit.view', 'config.facility.manage']), '/rececao')
  assert.equal(firstAccessiblePath(['rh.staff.view']), '/rh')
  assert.equal(firstAccessiblePath(['maintenance.order.create']), '/estrutura')

  assert.equal(assertVisitTransition('pedido', 'aprovado'), 'aprovado')
  assert.equal(assertVisitTransition('pedido', 'recusado'), 'recusado')
  assert.equal(assertVisitTransition('pedido', 'cancelado'), 'cancelado')
  assert.equal(assertVisitTransition('aprovado', 'entrou'), 'entrou')
  assert.equal(assertVisitTransition('aprovado', 'cancelado'), 'cancelado')
  assert.equal(assertVisitTransition('entrou', 'saiu'), 'saiu')
  assert.throws(() => assertVisitTransition('pedido', 'entrou'), rejected(400))
  assert.throws(() => assertVisitTransition('entrou', 'cancelado'), rejected(400))
  assert.throws(() => assertVisitTransition('saiu', 'entrou'), rejected(400))
  assert.equal(lisbonWallToUtc('2026-12-05', '21:30').toISOString(), '2026-12-05T21:30:00.000Z')
  assert.equal(lisbonWallToUtc('2026-07-05', '21:30').toISOString(), '2026-07-05T20:30:00.000Z')
  assert.equal(parseLisbonLocal('2026-12-05T09:15'), '2026-12-05T09:15:00.000Z')
  assert.equal(todayLisbon(new Date('2026-12-05T23:30:00Z')), '2026-12-05')
  assert.equal(todayLisbon(new Date('2026-07-05T23:30:00Z')), '2026-07-06')
})

after(async () => {
  await closePool()
})

test('ADR-0002: a portaria isola o lar e sincroniza visita, passagem e ponto', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const ids = {
    role: '',
    viewRole: '',
    noneRole: '',
    porter: '',
    colleague: '',
    scheduledColleague: '',
    viewer: '',
    outsider: '',
    resident: '',
    family: '',
    silent: '',
    foreignResident: '',
  }
  const today = todayLisbon()
  let adminSessionToken = ''

  try {
    await pool.query(`DELETE FROM whatsapp_outbox WHERE facility_id = $1 AND phone_to = '910000111'`, [FACILITY_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Rececao')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    const foreignResident = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, full_name) VALUES ($1, $2) RETURNING id`,
      [OTHER_ID, `Alheio ${probe}`],
    )
    ids.foreignResident = foreignResident.rows[0]!.id
    await pool.query(
      `INSERT INTO visits (facility_id, resident_id, visitor_name, scheduled_at, status)
       VALUES ($1, $2, $3, now(), 'pedido')`,
      [OTHER_ID, ids.foreignResident, `Visita alheia ${probe}`],
    )

    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Receção de prova', FALSE) RETURNING id`,
      [FACILITY_ID, `rx${probe}`],
    )
    ids.role = role.rows[0]!.id
    const viewRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Consulta de visitas', FALSE) RETURNING id`,
      [FACILITY_ID, `rv${probe}`],
    )
    ids.viewRole = viewRole.rows[0]!.id
    const noneRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem receção', FALSE) RETURNING id`,
      [FACILITY_ID, `rn${probe}`],
    )
    ids.noneRole = noneRole.rows[0]!.id
    for (const permission of ['rececao.portaria.manage', 'rececao.visit.view', 'rececao.visit.manage', 'rececao.family.communicate']) {
      await pool.query(
        `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
        [FACILITY_ID, ids.role, permission],
      )
    }
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'rececao.visit.view')`, [
      FACILITY_ID,
      ids.viewRole,
    ])
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'dashboard.view')`, [
      FACILITY_ID,
      ids.noneRole,
    ])

    const porter = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, ids.role, `PT${probe}`, `Porteiro ${probe}`],
    )
    ids.porter = porter.rows[0]!.id
    const colleague = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, ids.role, `CL${probe}`, `Colega ${probe}`],
    )
    ids.colleague = colleague.rows[0]!.id
    const scheduledColleague = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, ids.role, `ES${probe}`, `Escalado ${probe}`],
    )
    ids.scheduledColleague = scheduledColleague.rows[0]!.id
    await pool.query(
      `INSERT INTO scale_cells (facility_id, staff_id, work_date, cell_code, is_rectified, updated_by)
       VALUES ($1, $2, $3::date, 'M', FALSE, $4)`,
      [FACILITY_ID, ids.scheduledColleague, today, ADMIN_ID],
    )
    const viewer = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, ids.viewRole, `VW${probe}`, `Consulta ${probe}`],
    )
    ids.viewer = viewer.rows[0]!.id
    const outsider = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, ids.noneRole, `EX${probe}`, `Externo ${probe}`],
    )
    ids.outsider = outsider.rows[0]!.id

    const resident = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, full_name, status) VALUES ($1, $2, 'ativo') RETURNING id`,
      [FACILITY_ID, `Utente ${probe}`],
    )
    ids.resident = resident.rows[0]!.id
    const family = await pool.query<{ id: string }>(
      `INSERT INTO families (facility_id, resident_id, full_name, relation, phone) VALUES ($1, $2, $3, 'filha', '910000111') RETURNING id`,
      [FACILITY_ID, ids.resident, `Familiar ${probe}`],
    )
    ids.family = family.rows[0]!.id
    const silent = await pool.query<{ id: string }>(
      `INSERT INTO families (facility_id, resident_id, full_name, relation) VALUES ($1, $2, $3, 'filho') RETURNING id`,
      [FACILITY_ID, ids.resident, `Sem telefone ${probe}`],
    )
    ids.silent = silent.rows[0]!.id

    const porterSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.porter, area: 'work' })
    const viewerSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.viewer, area: 'work' })
    const outsiderSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.outsider, area: 'work' })
    const adminSession = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
    adminSessionToken = adminSession.token

    await assert.rejects(() => readGate(null), rejected(401))
    await assert.rejects(() => readGate(outsiderSession.token), rejected(403))
    await assert.rejects(() => approveVisit(viewerSession.token, { visitId: '00000000-0000-4000-8000-000000000099' }), rejected(403))
    await assert.rejects(
      () => requestVisit(porterSession.token, {
        residentId: ids.foreignResident,
        familyId: null,
        visitorName: `Visita ${probe}`,
        kind: 'visita',
        scheduledAt: '2026-12-06T10:00',
        notes: '',
      }),
      rejected(400),
    )

    const requested = await requestVisit(porterSession.token, {
      residentId: ids.resident,
      familyId: ids.family,
      visitorName: `Visita ${probe}`,
      kind: 'visita',
      scheduledAt: '2026-12-06T10:00',
      notes: '',
    })
    const visit = requested.visits.find((item) => item.visitorName === `Visita ${probe}`)
    assert.ok(visit)
    assert.equal(visit.status, 'pedido')
    assert.equal(visit.residentName, `Utente ${probe}`)
    assert.equal(visit.familyName, `Familiar ${probe}`)
    assert.equal(requested.visits.some((item) => item.visitorName === `Visita alheia ${probe}`), false)
    const visible = await readVisits(viewerSession.token)
    assert.equal(visible.visits.some((item) => item.visitorName === `Visita ${probe}`), true)

    const approved = await approveVisit(porterSession.token, { visitId: visit.id })
    assert.equal(approved.visits.find((item) => item.id === visit.id)?.status, 'aprovado')
    await assert.rejects(() => approveVisit(porterSession.token, { visitId: visit.id }), rejected(400))

    const entered = await openVisitGate(porterSession.token, { visitId: visit.id, note: '' })
    const openPass = entered.passes.find((item) => item.personName === `Visita ${probe}` && item.closedAt === null)
    assert.ok(openPass)
    assert.equal(openPass.personKind, 'family')
    const afterEnter = await readVisits(porterSession.token)
    assert.equal(afterEnter.visits.find((item) => item.id === visit.id)?.status, 'entrou')
    await assert.rejects(() => cancelVisit(porterSession.token, { visitId: visit.id }), rejected(400))

    const left = await closeGate(porterSession.token, { passId: openPass.id })
    assert.ok(left.passes.find((item) => item.id === openPass.id)?.closedAt)
    const afterLeave = await readVisits(porterSession.token)
    assert.equal(afterLeave.visits.find((item) => item.id === visit.id)?.status, 'saiu')

    const second = await requestVisit(porterSession.token, {
      residentId: ids.resident,
      familyId: null,
      visitorName: `Recusa ${probe}`,
      kind: 'visita',
      scheduledAt: '2026-12-07T11:00',
      notes: '',
    })
    const refusedId = second.visits.find((item) => item.visitorName === `Recusa ${probe}`)!.id
    const refused = await refuseVisit(porterSession.token, { visitId: refusedId })
    assert.equal(refused.visits.find((item) => item.id === refusedId)?.status, 'recusado')

    const third = await requestVisit(porterSession.token, {
      residentId: ids.resident,
      familyId: null,
      visitorName: `Cancela ${probe}`,
      kind: 'saida',
      scheduledAt: '2026-12-08T12:00',
      notes: 'nota',
    })
    const cancelId = third.visits.find((item) => item.visitorName === `Cancela ${probe}`)!.id
    const approvedCancel = await approveVisit(porterSession.token, { visitId: cancelId })
    assert.equal(approvedCancel.visits.find((item) => item.id === cancelId)?.status, 'aprovado')
    const cancelled = await cancelVisit(porterSession.token, { visitId: cancelId })
    assert.equal(cancelled.visits.find((item) => item.id === cancelId)?.status, 'cancelado')

    const walked = await registerWalkIn(porterSession.token, {
      residentId: ids.resident,
      familyId: null,
      visitorName: `Balcao ${probe}`,
      note: '',
    })
    const walk = walked.visits.find((item) => item.visitorName === `Balcao ${probe}`)
    assert.equal(walk?.status, 'entrou')
    assert.equal(walk?.kind, 'walk_in')
    const walkPass = await pool.query<{ id: string }>(
      `SELECT id FROM gate_passes WHERE facility_id = $1 AND visit_id = $2 AND closed_at IS NULL`,
      [FACILITY_ID, walk!.id],
    )
    assert.equal(walkPass.rows.length, 1)
    await closeGate(porterSession.token, { passId: walkPass.rows[0]!.id })

    const outing = await openResidentGate(porterSession.token, { residentId: ids.resident, note: '' })
    const residentPass = outing.passes.find((item) => item.personKind === 'resident' && item.personName === `Utente ${probe}` && !item.closedAt)
    assert.ok(residentPass)
    await closeGate(porterSession.token, { passId: residentPass.id })

    const beforeGate = await readGate(porterSession.token, today)
    assert.equal(beforeGate.staff.find((item) => item.id === ids.scheduledColleague)?.scheduledToWork, true)
    assert.equal(beforeGate.staff.find((item) => item.id === ids.scheduledColleague)?.scheduleCode, 'M')
    assert.equal(beforeGate.staff.find((item) => item.id === ids.colleague)?.scheduledToWork, false)

    const scheduledPunched = await openStaffGate(porterSession.token, { staffId: ids.scheduledColleague, note: '' })
    assert.equal(scheduledPunched.warning, null)

    const punched = await openStaffGate(porterSession.token, { staffId: ids.colleague, note: '' })
    const staffPass = punched.passes.find((item) => item.personName === `Colega ${probe}` && !item.closedAt)
    assert.ok(staffPass)
    assert.deepEqual(Object.keys(punched.staff[0] ?? {}).sort(), ['detail', 'id', 'name', 'roleLabel', 'scheduleCode', 'scheduledToWork'])
    assert.match(punched.warning ?? '', /fora da escala/i)
    assert.match(punched.warning ?? '', /RH/)

    const rhBoard = await readAttendance(adminSessionToken, { refYear: null, refMonth: null })
    assert.equal(
      rhBoard.divergences.some(
        (row) => row.staffId === ids.colleague && row.workDate === today && row.detail.startsWith('Entrada fora da escala'),
      ),
      true,
    )
    assert.equal(
      rhBoard.divergences.some(
        (row) =>
          row.staffId === ids.scheduledColleague &&
          row.workDate === today &&
          row.detail.startsWith('Entrada fora da escala'),
      ),
      false,
    )
    const offScheduleAudit = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND action = 'attendance.off_schedule' AND after_json->>'staffId' = $2`,
      [FACILITY_ID, ids.colleague],
    )
    assert.equal(offScheduleAudit.rows[0]!.n, '1')

    const openAttendance = await pool.query<{ source: string; clock_out: Date | null }>(
      `SELECT source, clock_out FROM attendance_records WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, ids.colleague],
    )
    assert.equal(openAttendance.rows.length, 1)
    assert.equal(openAttendance.rows[0]!.source, 'portaria')
    assert.equal(openAttendance.rows[0]!.clock_out, null)
    await assert.rejects(() => openStaffGate(porterSession.token, { staffId: ids.colleague, note: '' }), rejected(400))
    await assert.rejects(
      () => closeGate(porterSession.token, { passId: staffPass.id }),
      (error: unknown) => error instanceof HttpError && error.status === 400 && error.message === 'a saída só fecha um minuto depois da entrada',
    )
    const stillOpen = await readGate(porterSession.token)
    assert.equal(stillOpen.passes.find((item) => item.id === staffPass.id)?.closedAt, null)
    const stillIn = await pool.query<{ clock_out: Date | null }>(
      `SELECT clock_out FROM attendance_records WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, ids.colleague],
    )
    assert.equal(stillIn.rows[0]!.clock_out, null)
    await new Promise((resolve) => setTimeout(resolve, 61_000))
    const closedStaff = await closeGate(porterSession.token, { passId: staffPass.id })
    assert.ok(closedStaff.passes.find((item) => item.id === staffPass.id)?.closedAt)
    const closedAttendance = await pool.query<{ clock_out: Date | null }>(
      `SELECT clock_out FROM attendance_records WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, ids.colleague],
    )
    assert.ok(closedAttendance.rows[0]!.clock_out)

    const channel = await sendFamilyMessage(porterSession.token, {
      familyId: ids.family,
      channel: 'canal',
      purpose: 'mensagem',
      body: `Olá ${probe}`,
    })
    const thread = channel.families.find((item) => item.id === ids.family)
    assert.equal(thread?.messages.some((message) => message.body === `Olá ${probe}` && message.channel === 'canal'), true)
    const reported = await sendFamilyMessage(porterSession.token, {
      familyId: ids.family,
      channel: 'whatsapp',
      purpose: 'relatorio',
      body: `Relatório de Utente ${probe}: o utente está ativo.`,
    })
    assert.equal(
      reported.families.find((item) => item.id === ids.family)?.messages.some((message) => message.channel === 'whatsapp'),
      true,
    )
    const outbox = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM whatsapp_outbox WHERE facility_id = $1 AND phone_to = '910000111'`,
      [FACILITY_ID],
    )
    assert.equal(outbox.rows[0]!.n, '1')
    await assert.rejects(
      () => sendFamilyMessage(porterSession.token, {
        familyId: ids.silent,
        channel: 'whatsapp',
        purpose: 'mensagem',
        body: 'sem telefone',
      }),
      rejected(400),
    )
    await assert.rejects(() => readFamilyChannel(viewerSession.token), rejected(403))
    const gate = await readGate(porterSession.token)
    assert.equal(gate.passes.some((item) => item.personName === `Visita alheia ${probe}`), false)
    assert.equal(gate.residents.some((item) => item.name === `Alheio ${probe}`), false)
    assert.equal(gate.staff.some((item) => item.name === `Colega ${probe}`), true)
  } finally {
    if (adminSessionToken) {
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND token_hash = $2`, [
        FACILITY_ID,
        hashToken(adminSessionToken),
      ])
    }
    const staffIds = [ids.porter, ids.colleague, ids.scheduledColleague, ids.viewer, ids.outsider].filter(Boolean)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM overtime_requests WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM attendance_records WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM scale_cells WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM scale_revisions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM gate_passes WHERE facility_id = $1 AND recorded_by = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    if (ids.resident) {
      await pool.query(`DELETE FROM family_messages WHERE facility_id = $1 AND family_id = ANY($2::uuid[])`, [
        FACILITY_ID,
        [ids.family, ids.silent].filter(Boolean),
      ])
      await pool.query(`DELETE FROM visits WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM families WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.resident])
    }
    await pool.query(`DELETE FROM whatsapp_outbox WHERE facility_id = $1 AND phone_to = '910000111'`, [FACILITY_ID])
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [ids.role, ids.viewRole, ids.noneRole].filter(Boolean)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    await pool.query(`DELETE FROM visits WHERE facility_id = $1`, [OTHER_ID])
    await pool.query(`DELETE FROM residents WHERE facility_id = $1`, [OTHER_ID])
    await pool.query(`DELETE FROM facility_settings WHERE facility_id = $1`, [OTHER_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})

test('ADR-0001 §5: hora manual na portaria exige motivo, fica pendente_rh e bloqueia fecho até aprovação do RH', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const today = todayLisbon()
  const nowTime = currentLisbonTime()
  const manualIn = nowTime === '08:15' ? '08:16' : '08:15'
  const manualOut = nowTime === '09:30' ? '09:31' : '09:30'
  let roleId = ''
  let porterId = ''
  let staffId = ''
  let porterToken = ''
  let adminToken = ''
  const testDate = '2028-04-05'

  try {
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Receção manual', FALSE) RETURNING id`,
      [FACILITY_ID, `rm${probe}`],
    )
    roleId = role.rows[0]!.id
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'rececao.portaria.manage')`,
      [FACILITY_ID, roleId],
    )
    const porter = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, roleId, `PM${probe}`, `PorteiroM ${probe}`],
    )
    porterId = porter.rows[0]!.id
    const member = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, roleId, `CM${probe}`, `ColabM ${probe}`],
    )
    staffId = member.rows[0]!.id

    const porterSession = await createSession({ facilityId: FACILITY_ID, staffId: porterId, area: 'work' })
    const adminSession = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
    porterToken = porterSession.token
    adminToken = adminSession.token

    // Hora manual diferente da hora atual sem justificação deve ser recusada.
    await assert.rejects(
      () => openStaffGate(porterToken, { staffId, note: '', manualTime: manualIn, manualReason: '' }),
      rejected(400),
    )

    // Entrada manual com justificação preserva hora original e marca pendente_rh.
    const opened = await openStaffGate(porterToken, {
      staffId,
      note: 'Abertura manual',
      manualTime: manualIn,
      manualReason: 'Esquecimento na entrada',
    })
    assert.match(opened.warning ?? '', /pendente de aprovação do RH/i)
    const pass = opened.passes.find((item) => item.personName === `ColabM ${probe}` && !item.closedAt)
    assert.ok(pass)

    const inRow = await pool.query<{
      approval_status: string
      original_clock_in: Date | null
      edit_reason: string | null
    }>(
      `SELECT approval_status, original_clock_in, edit_reason FROM attendance_records WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date`,
      [FACILITY_ID, staffId, today],
    )
    assert.equal(inRow.rows[0]?.approval_status, 'pendente_rh')
    assert.ok(inRow.rows[0]?.original_clock_in)
    assert.equal(inRow.rows[0]?.edit_reason, 'Esquecimento na entrada')

    // Saída manual com justificação preserva original_clock_out e mantém pendente_rh.
    const closed = await closeGate(porterToken, {
      passId: pass.id,
      manualTime: manualOut,
      manualReason: 'Saída confirmada pela portaria',
    })
    assert.match(closed.warning ?? '', /pendente de aprovação do RH/i)
    const outRow = await pool.query<{
      approval_status: string
      original_clock_out: Date | null
      clock_out: Date | null
    }>(
      `SELECT approval_status, original_clock_out, clock_out FROM attendance_records WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date`,
      [FACILITY_ID, staffId, today],
    )
    assert.equal(outRow.rows[0]?.approval_status, 'pendente_rh')
    assert.ok(outRow.rows[0]?.original_clock_out)
    assert.ok(outRow.rows[0]?.clock_out)

    // Período isolado (2028-04) comprova bloqueio do fecho enquanto existir pendente_rh.
    await pool.query(
      `INSERT INTO scale_cells (facility_id, staff_id, work_date, cell_code, is_rectified, updated_by)
       VALUES ($1, $2, $3::date, 'M', FALSE, $4)`,
      [FACILITY_ID, staffId, testDate, ADMIN_ID],
    )
    const isolatedManual = await recordAttendanceForTenant(
      { facilityId: FACILITY_ID, actorStaffId: porterId },
      {
        staffId,
        workDate: testDate,
        clockIn: '2028-04-05T08:15:00.000Z',
        clockOut: '2028-04-05T16:00:00.000Z',
        originalClockIn: '2028-04-05T08:00:00.000Z',
        breakMinutes: 0,
        source: 'portaria',
        manualReason: 'Acerto de entrada',
      },
    )
    assert.equal(isolatedManual.pendingApproval, true)
    await assert.rejects(
      () => closeTimesheet(adminToken, { refYear: 2028, refMonth: 4 }),
      (error: unknown) => error instanceof HttpError && error.status === 400 && /por aprovar pelo RH/i.test(error.message),
    )

    await approveAttendance(adminToken, { attendanceId: isolatedManual.attendanceId, note: 'Validado' })
    const approvedRow = await pool.query<{ approval_status: string; reviewed_by: string | null; reviewed_at: Date | null }>(
      `SELECT approval_status, reviewed_by, reviewed_at FROM attendance_records WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, isolatedManual.attendanceId],
    )
    assert.equal(approvedRow.rows[0]?.approval_status, 'aprovado')
    assert.equal(approvedRow.rows[0]?.reviewed_by, ADMIN_ID)
    assert.ok(approvedRow.rows[0]?.reviewed_at)

    const closedSheet = await closeTimesheet(adminToken, { refYear: 2028, refMonth: 4 })
    assert.equal(closedSheet.closing?.status, 'fechado')
  } finally {
    const staffIds = [porterId, staffId].filter(Boolean)
    if (adminToken) {
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND token_hash = $2`, [FACILITY_ID, hashToken(adminToken)])
    }
    if (porterToken) {
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND token_hash = $2`, [FACILITY_ID, hashToken(porterToken)])
    }
    if (staffIds.length > 0) {
      await pool.query(
        `DELETE FROM audit_log WHERE facility_id = $1 AND action = 'attendance.approve' AND entity_id IN (SELECT id FROM attendance_records WHERE facility_id = $1 AND staff_id = ANY($2::uuid[]))`,
        [FACILITY_ID, staffIds],
      )
      await pool.query(
        `DELETE FROM audit_log WHERE facility_id = $1 AND action = 'timesheet.close' AND entity_id IN (SELECT id FROM timesheet_closings WHERE facility_id = $1 AND ref_year = 2028 AND ref_month = 4)`,
        [FACILITY_ID],
      )
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    await pool.query(
      `DELETE FROM timesheet_closing_lines WHERE facility_id = $1 AND closing_id IN (SELECT id FROM timesheet_closings WHERE facility_id = $1 AND ref_year = 2028 AND ref_month = 4)`,
      [FACILITY_ID],
    )
    await pool.query(`DELETE FROM timesheet_closings WHERE facility_id = $1 AND ref_year = 2028 AND ref_month = 4`, [FACILITY_ID])
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM overtime_requests WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM attendance_records WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM scale_cells WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM gate_passes WHERE facility_id = $1 AND recorded_by = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    if (roleId) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, roleId])
    }
  }
})

