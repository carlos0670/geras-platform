import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { authenticate } from '../../src/core/auth/authenticate.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { hashPassword } from '../../src/core/auth/password.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { readRhConfig, readRhReference } from '../../src/modules/gestao/service.ts'
import { eurosToCents, formatEuros, formatIsoDate } from '../../src/modules/rh/routes/display-units.ts'
import { businessDays, classifyWorkedMinutes, computePayrollWindow, detectOvertime, estimateCostCents, lisbonWallToUtc, manualCellCodes, plannedMinutes } from '../../src/modules/rh/rules.ts'
import {
  addTimesheetAdjustment,
  approveAttendance,
  approveVacation,
  closeTimesheet,
  confirmShiftSwap,
  deactivateStaff,
  decideOvertime,
  editScaleCell,
  listStaff,
  listStaffForTenant,
  proposeShiftSwap,
  acceptShiftSwap,
  readAttendance,
  readScale,
  readStaffAttendanceSheet,
  recordAttendanceForTenant,
  recordManualAttendance,
  requestVacation,
  saveStaff,
} from '../../src/modules/rh/service.ts'
import { firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000d2'
const NURSE_ROLE = '00000000-0000-4000-8000-000000000012'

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

test('ADR-0003: RH valida permissão, corte e revogação antes da escrita', () => {
  const service = ['service', 'service-colaboradores', 'service-comum', 'service-escala', 'service-ferias', 'service-presencas'].map((name) => source(`src/modules/rh/${name}.ts`)).join('\n')
  const repo = ['repo', 'repo-escala', 'repo-presencas', 'repo-ferias', 'repo-colaboradores'].map((name) => source(`src/modules/rh/${name}.ts`)).join('\n')
  const auth = source('src/core/auth/authenticate.ts')
  const reference = sliceFn(source('src/modules/gestao/service-referencias.ts'), 'readRhReference')
  assert.equal(/requirePermission|readRhConfig|config\.rbac/.test(reference), false)
  assert.match(reference, /requireFacilityId/)
  assert.match(service, /readRhReference/)
  assert.equal(service.includes('readRhConfig'), false)
  assert.equal(/gestao\/repo/.test(service), false)
  assert.equal(/\broles\b/.test(repo), false)
  assert.equal(repo.includes('facility_settings'), false)
  assert.equal(repo.includes('facility_holidays'), false)
  assert.match(repo, /facility_id = \$1/)
  assert.match(repo, /revoked_at = now\(\)/)
  assert.match(auth, /active !== true/)
  for (const name of ['saveStaff', 'deactivateStaff', 'approveVacation', 'confirmShiftSwap', 'closeTimesheet']) {
    const body = sliceFn(service, name)
    assert.ok(body.indexOf('await authorize') < body.indexOf('withTransaction'), name)
    assert.ok(body.indexOf('withTransaction') < body.indexOf('writeAudit'), name)
  }
  assert.equal(/role\s*===|job_function\s*===/.test(service + repo), false)
  const loadScale = service.slice(service.indexOf('async function loadScale'), service.indexOf('export async function readScale'))
  assert.match(loadScale, /jobTitle: row\.job_title/)
  assert.match(loadScale, /roleName: role\?\.name \?\? ''/)
  assert.match(loadScale, /isCaregiver: role\?\.caregiver === true/)
  assert.equal(/job_title\s*===|role\.name\s*===/.test(loadScale), false)
  assert.match(reference, /perms\.has\('pda\.record\.create'\) && !perms\.has\('clinica\.nursing\.view'\)/)
  const panel = source('src/modules/rh/routes/ScalePanel.tsx')
  assert.equal(/role\s*===|job_function\s*===/.test(panel), false)
  assert.match(panel, /Grelha em montagem/)
  assert.match(panel, /Período da folha/)
  assert.match(panel, /Legenda fixa/)
  assert.match(panel, /contorno = editável/)
  assert.match(panel, /Cuidadores manhã/)
  assert.match(panel, /Cuidadores tarde/)
  assert.match(panel, /Cuidadores noite/)
  assert.match(panel, /Cuidadores rotativos/)
  assert.match(panel, /const people = peopleIn\(activeTab\)/)
  assert.match(panel, /key=\{activeTab\?\.id \?\? 'escala'\}/)
  const gridBody = panel.slice(panel.indexOf('<tbody>'), panel.indexOf('</tbody>'))
  assert.match(gridBody, /people\.map/)
  assert.equal(gridBody.includes('board.staff'), false)
  assert.match(source('src/ui/nav.ts'), /to: '\/rh'[\s\S]*routed: true/)
  assert.match(source('src/routes/login.tsx'), /firstAccessiblePath/)
  assert.match(source('src/routes/rh.tsx'), /RhPage/)
  assert.equal(firstAccessiblePath(['rh.staff.view']), '/rh')
  assert.equal(firstAccessiblePath(['clinica.resident.view', 'rh.staff.view']), '/clinica')
  assert.equal(firstAccessiblePath(['rh.scale.view', 'config.facility.manage']), '/rh')
  const staffPanel = source('src/modules/rh/routes/StaffPanel.tsx')
  const attendance = source('src/modules/rh/routes/AttendancePanel.tsx')
  assert.match(staffPanel, /eurosToCents/)
  assert.match(staffPanel, /formatEuros/)
  assert.match(attendance, /formatPtDateTime/)
  assert.match(attendance, /formatIsoDate/)
  assert.equal(staffPanel.includes('parseFloat'), false)
  assert.equal(attendance.includes('parseFloat'), false)
  assert.equal(/rh\.[a-z]/.test(staffPanel + attendance), false)
  assert.equal(eurosToCents('1 200,00'), 120000)
  assert.equal(eurosToCents('1 200,50'), 120050)
  assert.equal(eurosToCents('1200.50'), null)
  assert.equal(formatEuros(120050), '1 200,50 €')
  assert.equal(formatIsoDate('2026-12-20'), '20/12/2026')
  assert.deepEqual(computePayrollWindow(2026, 12, 20), { periodStart: '2026-11-21', periodEnd: '2026-12-20' })
  assert.deepEqual(computePayrollWindow(2027, 3, 20), { periodStart: '2027-02-21', periodEnd: '2027-03-20' })
  const day = classifyWorkedMinutes({
    clockIn: lisbonWallToUtc('2027-03-02', '07:00'),
    clockOut: lisbonWallToUtc('2027-03-02', '16:00'),
    breakMinutes: 0,
    nightStart: '22:00',
    nightEnd: '07:00',
    holidays: [],
  })
  assert.equal(day.normal, 540)
  assert.equal(day.night, 0)
  assert.equal(detectOvertime({ plannedMinutes: 480, workedMinutes: 540, toleranceMin: 10 }), 60)
  assert.equal(detectOvertime({ plannedMinutes: 480, workedMinutes: 490, toleranceMin: 10 }), 0)
  assert.equal(plannedMinutes('M', 720), 720)
  assert.equal(plannedMinutes('T', 720), 720)
  assert.equal(plannedMinutes('N', 240), 240)
  assert.equal(plannedMinutes('D', 360), 360)
  assert.equal(plannedMinutes('G'), 480)
  assert.equal(plannedMinutes('DSR', 720), 0)
  assert.equal(plannedMinutes('DSC', 240), 0)
  assert.equal(plannedMinutes('FER', 360), 0)
  assert.equal(plannedMinutes('AUS', 480), 0)
  assert.equal(plannedMinutes(null, 600), 0)
  assert.equal(detectOvertime({ plannedMinutes: plannedMinutes('D', 720), workedMinutes: 720, toleranceMin: 10 }), 0)
  assert.equal(detectOvertime({ plannedMinutes: plannedMinutes('M', 240), workedMinutes: 360, toleranceMin: 10 }), 120)
  assert.equal(detectOvertime({ plannedMinutes: plannedMinutes('M', 360), workedMinutes: 360, toleranceMin: 10 }), 0)
  assert.equal(detectOvertime({ plannedMinutes: plannedMinutes('M', 360), workedMinutes: 480, toleranceMin: 10 }), 120)
  assert.match(staffPanel, /Turno padrão/)
  assert.match(staffPanel, /Duração do turno/)
  assert.match(staffPanel, /4 h/)
  assert.match(staffPanel, /12 h/)
  assert.match(source('db/migrations/0001_initial.sql'), /daily_shift_minutes INTEGER NOT NULL DEFAULT 480/)
  assert.match(source('db/migrations/0001_initial.sql'), /staff_daily_shift_minutes_check/)
  assert.match(source('scripts/migrate.ts'), /db\/migrations/)
  const ponto = service.slice(service.indexOf('async function syncOvertime'), service.indexOf('export async function recordManualAttendance'))
  const extra = service.slice(service.indexOf('export async function decideOvertime'), service.indexOf('export async function closeTimesheet'))
  const fecho = service.slice(service.indexOf('function buildClosingPreview'), service.indexOf('export async function addTimesheetAdjustment'))
  assert.match(ponto, /plannedMinutes\(cell\?\.cell_code \?\? null, Number\(person\?\.daily_shift_minutes/)
  assert.match(extra, /plannedMinutes\(shiftCell\?\.cell_code \?\? null, Number\(person\?\.daily_shift_minutes/)
  assert.match(fecho, /plannedMinutes\(/)
  assert.match(fecho, /daily_shift_minutes/)
  assert.equal(estimateCostCents(120000, 600), 6818)
  assert.match(attendance, /Divergências \(\{visibleDivergences\.length\}\)/)
  assert.match(attendance, /Confirmar selecionadas/)
  assert.match(attendance, /Desconto da falta/)
  assert.match(attendance, /Reabrir com duas autorizações/)
  assert.match(service, /verifySecondAuthorizer/)
  assert.match(service, /absence\.confirm_bulk/)
  assert.match(service, /timesheet\.reopen/)
  assert.equal(businessDays('2027-02-08', '2027-02-12', []).length, 5)
  assert.deepEqual(manualCellCodes('M'), ['M', 'DSR', 'DSC'])
  assert.deepEqual(manualCellCodes('N'), ['N', 'DSR', 'DSC'])
  assert.deepEqual(manualCellCodes(null), ['M', 'T', 'N', 'D', 'G', 'DSR', 'DSC'])
  assert.deepEqual(manualCellCodes('G'), ['M', 'T', 'N', 'D', 'G', 'DSR', 'DSC'])
})

after(async () => {
  await closePool()
})

test('ADR-0002: desativar revoga a sessão e a folha isola o lar', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const ids = {
    managerRole: '',
    viewerRole: '',
    caregiverRole: '',
    nursingRole: '',
    manager: '',
    viewer: '',
    ana: '',
    bruno: '',
    carla: '',
    dina: '',
    elsa: '',
  }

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
  const insertActor = async (roleId: string, badge: string, name: string) => {
    const staff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, roleId, badge, name],
    )
    return staff.rows[0]!.id
  }

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar RH')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    const foreignRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Outro', FALSE) RETURNING id`,
      [OTHER_ID, `out_${probe}`],
    )
    const foreignStaff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
       VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [OTHER_ID, foreignRole.rows[0]!.id, `OUT-${probe}`, `Alheio ${probe}`],
    )

    ids.managerRole = await insertRole(`rhg_${probe}`, 'Gestão RH prova', [
      'rh.staff.view',
      'rh.staff.manage',
      'rh.staff.salary_view',
      'rh.scale.view',
      'rh.scale.manage',
      'rh.scale.edit_past',
      'rh.vacation.approve',
      'rh.swap.view_all',
      'rh.swap.confirm',
      'rh.attendance.manage',
      'rh.overtime.approve',
      'rh.timesheet.close',
    ])
    ids.viewerRole = await insertRole(`rhv_${probe}`, 'Leitura RH prova', ['rh.staff.view', 'rh.scale.view'])
    ids.manager = await insertActor(ids.managerRole, `RHG-${probe}`, 'Gestora prova')
    ids.viewer = await insertActor(ids.viewerRole, `RHV-${probe}`, 'Leitor prova')
    const manager = await createSession({ facilityId: FACILITY_ID, staffId: ids.manager, area: 'work' })
    const viewer = await createSession({ facilityId: FACILITY_ID, staffId: ids.viewer, area: 'work' })
    const reference = await readRhReference({ facilityId: FACILITY_ID })
    assert.equal(reference.payrollCutoffDay, 20)
    assert.equal(reference.roles.some((role) => role.admin && role.name.length > 0), true)
    await assert.rejects(() => readRhConfig(manager.token), rejected(403))
    await assert.rejects(() => saveStaff(viewer.token, {}), rejected(403))
    await assert.rejects(() => listStaff(null), rejected(401))

    const anaInput = {
      id: null as string | null,
      roleId: NURSE_ROLE,
      badgeCode: `ANA-${probe}`,
      fullName: `Ana ${probe}`,
      taxId: '',
      socialSecurityId: '',
      phone: '',
      email: '',
      jobTitle: 'Enfermeira',
      contractType: 'sem_termo' as const,
      hiredOn: '2026-12-05',
      defaultShift: 'M' as const,
      vacationLeft: 2,
      vacationPrevious: 0,
      baseSalaryCents: 120000,
      username: `ana.${probe}`,
    }
    const hired = await saveStaff(manager.token, anaInput)
    const ana = hired.staff.find((person) => person.fullName === anaInput.fullName)
    assert.ok(ana)
    ids.ana = ana.id
    assert.equal(ana.baseSalaryCents, 120000)
    assert.equal(ana.roleName.includes('Enfermagem'), true)
    assert.equal(ana.activeSessions, 0)
    const hidden = await listStaff(viewer.token)
    assert.equal(hidden.staff.find((person) => person.id === ana.id)?.baseSalaryCents, null)
    assert.equal(hidden.salaryVisible, false)

    const bruno = await saveStaff(manager.token, {
      ...anaInput,
      badgeCode: `BRU-${probe}`,
      fullName: `Bruno ${probe}`,
      username: `bruno.${probe}`,
      vacationLeft: 0,
      baseSalaryCents: null,
      defaultShift: 'T' as const,
    })
    ids.bruno = bruno.staff.find((person) => person.fullName === `Bruno ${probe}`)!.id
    const carlaBoard = await saveStaff(manager.token, {
      ...anaInput,
      badgeCode: `CAR-${probe}`,
      fullName: `Carla ${probe}`,
      username: `carla.${probe}`,
      vacationLeft: 0,
      baseSalaryCents: null,
    })
    ids.carla = carlaBoard.staff.find((person) => person.fullName === `Carla ${probe}`)!.id
    ids.caregiverRole = await insertRole(`aad_${probe}`, 'Apoio de prova', ['pda.record.create'])
    ids.nursingRole = await insertRole(`gab_${probe}`, 'Gabinete de prova', ['pda.record.create', 'clinica.nursing.view'])
    const dinaBoard = await saveStaff(manager.token, {
      ...anaInput,
      roleId: ids.caregiverRole,
      badgeCode: `DIN-${probe}`,
      fullName: `Dina ${probe}`,
      username: `dina.${probe}`,
      jobTitle: 'Receção',
      defaultShift: 'N' as const,
      vacationLeft: 0,
      baseSalaryCents: null,
    })
    ids.dina = dinaBoard.staff.find((person) => person.fullName === `Dina ${probe}`)!.id
    const elsaBoard = await saveStaff(manager.token, {
      ...anaInput,
      roleId: ids.nursingRole,
      badgeCode: `ELS-${probe}`,
      fullName: `Elsa ${probe}`,
      username: `elsa.${probe}`,
      jobTitle: 'Cuidador de prova',
      defaultShift: 'G' as const,
      vacationLeft: 0,
      baseSalaryCents: null,
    })
    ids.elsa = elsaBoard.staff.find((person) => person.fullName === `Elsa ${probe}`)!.id
    const scale = await readScale(manager.token, { year: 2027, month: 1 })
    const listed = await readRhReference({ facilityId: FACILITY_ID })
    const caregiverProfile = listed.roles.find((item) => item.id === ids.caregiverRole)
    const nursingProfile = listed.roles.find((item) => item.id === ids.nursingRole)
    const dina = scale.staff.find((person) => person.id === ids.dina)
    const elsa = scale.staff.find((person) => person.id === ids.elsa)
    const anaOnScale = scale.staff.find((person) => person.id === ana.id)
    assert.equal(caregiverProfile?.caregiver, true)
    assert.equal(nursingProfile?.caregiver, false)
    assert.ok(dina)
    assert.ok(elsa)
    assert.ok(anaOnScale)
    assert.equal(dina.jobTitle, 'Receção')
    assert.equal(dina.roleName, caregiverProfile?.name)
    assert.equal(dina.isCaregiver, true)
    assert.equal(elsa.jobTitle, 'Cuidador de prova')
    assert.equal(elsa.roleName, nursingProfile?.name)
    assert.equal(elsa.isCaregiver, false)
    assert.equal(anaOnScale.jobTitle, anaInput.jobTitle)
    assert.equal(anaOnScale.roleName.length > 0, true)
    assert.equal(anaOnScale.isCaregiver, false)
    const foreignList = await listStaffForTenant({ facilityId: OTHER_ID })
    assert.equal(foreignList.staff.some((person) => person.fullName === anaInput.fullName), false)
    assert.equal(foreignList.staff.some((person) => person.fullName === `Alheio ${probe}`), true)

    const requested = await requestVacation(manager.token, { staffId: ana.id, startsOn: '2027-02-08', endsOn: '2027-02-12' })
    const vacation = requested.requests.find((item) => item.staffId === ana.id && item.status === 'pedido')
    assert.ok(vacation)
    assert.equal(vacation.businessDays, 5)
    await assert.rejects(() => approveVacation(manager.token, { requestId: vacation.id, note: '' }), rejected(400))
    const untouched = await pool.query<{ n: string; left: number }>(
      `SELECT count(*)::text AS n, max(vacation_left) AS left
       FROM staff s
       LEFT JOIN scale_cells c ON c.facility_id = s.facility_id AND c.staff_id = s.id AND c.cell_code = 'FER'
       WHERE s.id = $1`,
      [ana.id],
    )
    assert.equal(untouched.rows[0]!.left, 2)
    await saveStaff(manager.token, { ...anaInput, id: ana.id, vacationLeft: 5 })
    const approved = await approveVacation(manager.token, { requestId: vacation.id, note: 'plano' })
    const approvedRow = approved.requests.find((item) => item.id === vacation.id)
    assert.equal(approvedRow?.status, 'aprovado')
    const anaAfter = approved.staff.find((person) => person.id === ana.id)
    assert.equal(anaAfter?.vacationLeft, 0)
    const fer = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM scale_cells
       WHERE facility_id = $1 AND staff_id = $2 AND cell_code = 'FER' AND work_date BETWEEN DATE '2027-02-08' AND DATE '2027-02-12'`,
      [FACILITY_ID, ana.id],
    )
    assert.equal(fer.rows[0]!.n, '5')
    await assert.rejects(
      () =>
        editScaleCell(manager.token, {
          year: 2027,
          month: 2,
          staffId: ana.id,
          workDate: '2027-02-08',
          cellCode: 'M',
          reason: 'tentativa',
        }),
      rejected(400),
    )

    await editScaleCell(manager.token, {
      year: 2027,
      month: 1,
      staffId: ana.id,
      workDate: '2027-01-12',
      cellCode: 'M',
      reason: '',
    })
    await assert.rejects(
      () =>
        editScaleCell(manager.token, {
          year: 2027,
          month: 1,
          staffId: ana.id,
          workDate: '2027-01-13',
          cellCode: 'T',
          reason: '',
        }),
      rejected(400),
    )
    await editScaleCell(manager.token, {
      year: 2027,
      month: 1,
      staffId: ids.bruno,
      workDate: '2027-01-12',
      cellCode: 'T',
      reason: '',
    })
    const proposed = await proposeShiftSwap(manager.token, {
      proposerId: ana.id,
      colleagueId: ids.bruno,
      workDate: '2027-01-12',
    })
    const swap = proposed.swaps.find((item) => item.workDate === '2027-01-12')
    assert.ok(swap)
    // A Ana já trocou a palavra-passe temporária do primeiro acesso.
    await pool.query(
      `UPDATE staff_logins SET must_change_password = FALSE, temporary_password_expires_at = NULL
       WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, ana.id],
    )
    const anaSession = await createSession({ facilityId: FACILITY_ID, staffId: ana.id, area: 'work' })
    const anaScale = await readScale(anaSession.token, { year: 2027, month: 1 })
    assert.equal(anaScale.swaps.some((item) => item.id === swap.id), true)
    const viewerScaleBefore = await readScale(viewer.token, { year: 2027, month: 1 })
    assert.equal(viewerScaleBefore.swaps.some((item) => item.id === swap.id), false)
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'rh.swap.view_all')`,
      [FACILITY_ID, ids.viewerRole],
    )
    const viewerScaleGranted = await readScale(viewer.token, { year: 2027, month: 1 })
    assert.equal(viewerScaleGranted.swaps.some((item) => item.id === swap.id), true)
    await pool.query(
      `DELETE FROM role_permissions WHERE facility_id = $1 AND role_id = $2 AND permission = 'rh.swap.view_all'`,
      [FACILITY_ID, ids.viewerRole],
    )
    const viewerScaleRevoked = await readScale(viewer.token, { year: 2027, month: 1 })
    assert.equal(viewerScaleRevoked.swaps.some((item) => item.id === swap.id), false)
    const accepted = await acceptShiftSwap(manager.token, { swapId: swap.id })
    assert.equal(accepted.swaps.find((item) => item.id === swap.id)?.status, 'aceite')
    // Ao aceitar nasce um único ticket ligado, para RH e direção técnica
    // (cuidados só com perfil de cuidador autorizado a ver todas as trocas).
    const swapTicket = await pool.query<{ ticket_id: string; status: string; sectors: string[]; title: string; description: string }>(
      `SELECT w.ticket_id, t.status, t.title, t.description,
              ARRAY(SELECT sector FROM ticket_subtasks WHERE ticket_id = t.id ORDER BY sector) AS sectors
       FROM shift_swaps w JOIN tickets t ON t.id = w.ticket_id
       WHERE w.facility_id = $1 AND w.id = $2`,
      [FACILITY_ID, swap.id],
    )
    assert.equal(swapTicket.rows.length, 1)
    assert.equal(swapTicket.rows[0]!.status, 'aberto')
    assert.ok(swapTicket.rows[0]!.sectors.includes('rh'))
    assert.ok(swapTicket.rows[0]!.sectors.includes('direcao'))
    // Mensagem para utilizador: dias de cada um explícitos, sem código de permissão.
    assert.match(swapTicket.rows[0]!.description, /turno da manhã/)
    assert.match(swapTicket.rows[0]!.description, /turno da tarde/)
    assert.match(swapTicket.rows[0]!.description, /Aguarda confirmação dos Recursos Humanos \/ Direção Técnica\./)
    assert.doesNotMatch(swapTicket.rows[0]!.description, /rh\.swap/)
    assert.doesNotMatch(swapTicket.rows[0]!.title, /2027-01-12/)
    await confirmShiftSwap(manager.token, { swapId: swap.id })
    const closedTicket = await pool.query<{ status: string }>(
      `SELECT status FROM tickets WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, swapTicket.rows[0]!.ticket_id],
    )
    assert.equal(closedTicket.rows[0]!.status, 'concluido')
    const swapped = await pool.query<{ staff_id: string; cell_code: string }>(
      `SELECT staff_id, cell_code FROM scale_cells WHERE facility_id = $1 AND work_date = DATE '2027-01-12' AND staff_id = ANY($2::uuid[])`,
      [FACILITY_ID, [ana.id, ids.bruno]],
    )
    const codes = new Map(swapped.rows.map((row) => [row.staff_id, row.cell_code]))
    assert.equal(codes.get(ana.id), 'T')
    assert.equal(codes.get(ids.bruno), 'M')

    await editScaleCell(manager.token, {
      year: 2027,
      month: 3,
      staffId: ana.id,
      workDate: '2027-03-02',
      cellCode: 'M',
      reason: '',
    })
    const punched = await recordManualAttendance(manager.token, {
      staffId: ana.id,
      workDate: '2027-03-02',
      clockInTime: '07:00',
      clockOutTime: '16:00',
      endsNextDay: false,
      breakMinutes: 0,
      reason: 'registo de prova',
    })
    const extra = punched.overtime.find((item) => item.staffId === ana.id && item.workDate === '2027-03-02')
    assert.equal(extra?.detectedMinutes, 60)
    assert.equal(extra?.status, 'pendente_aprovacao')
    assert.equal(punched.periodStart, '2027-02-21')
    assert.equal(punched.periodEnd, '2027-03-20')
    await assert.rejects(() => closeTimesheet(manager.token, { refYear: 2027, refMonth: 3 }), rejected(400))
    await decideOvertime(manager.token, { overtimeId: extra!.id, decision: 'aprovada', approvedMinutes: null, reason: '' })
    const closed = await closeTimesheet(manager.token, { refYear: 2027, refMonth: 3 })
    assert.equal(closed.closing?.status, 'fechado')
    const line = closed.closing?.lines.find((item) => item.staffName === anaInput.fullName)
    assert.equal(line?.approvedOvertimeMin, 60)
    assert.equal(line?.normalMinutes, 540)
    assert.equal(line?.estimatedCostCents, 6818)
    await assert.rejects(
      () =>
        editScaleCell(manager.token, {
          year: 2027,
          month: 3,
          staffId: ana.id,
          workDate: '2027-03-02',
          cellCode: 'T',
          reason: 'tarde demais',
        }),
      rejected(400),
    )
    const adjusted = await addTimesheetAdjustment(manager.token, {
      staffId: ana.id,
      originalDate: '2027-03-02',
      deltaMinutes: 30,
      kind: 'extra',
      reason: 'acerto de prova',
    })
    assert.equal(adjusted.closing?.status, 'fechado')
    const next = await readAttendance(manager.token, { refYear: 2027, refMonth: 4 })
    assert.equal(next.closing?.status, 'aberto')

    const external = await recordAttendanceForTenant(
      { facilityId: FACILITY_ID, actorStaffId: ids.manager },
      {
        staffId: ana.id,
        workDate: '2027-05-04',
        clockIn: '2027-05-04T08:00:00.000Z',
        clockOut: '2027-05-04T16:00:00.000Z',
        breakMinutes: 0,
        source: 'portaria',
      },
    )
    const stored = await pool.query<{ source: string; facility_id: string }>(
      `SELECT source, facility_id FROM attendance_records WHERE id = $1`,
      [external.attendanceId],
    )
    assert.equal(stored.rows[0]?.source, 'portaria')
    assert.equal(stored.rows[0]?.facility_id, FACILITY_ID)
    await assert.rejects(
      () =>
        recordAttendanceForTenant(
          { facilityId: OTHER_ID, actorStaffId: foreignStaff.rows[0]!.id },
          {
            staffId: ana.id,
            workDate: '2027-05-04',
            clockIn: '2027-05-04T08:00:00.000Z',
            clockOut: null,
            breakMinutes: 0,
            source: 'portaria',
          },
        ),
      rejected(400),
    )

    const password = await hashPassword('Ana!2027xx')
    await pool.query(
      `UPDATE staff_logins SET password_hash = $1, password_salt = $2, work_access = TRUE, must_change_password = FALSE, temporary_password_expires_at = NULL WHERE facility_id = $3 AND staff_id = $4`,
      [password.password_hash, password.password_salt, FACILITY_ID, ids.carla],
    )
    const carlaSession = await authenticate(`carla.${probe}`, 'Ana!2027xx', 'work')
    assert.equal(carlaSession.staffId, ids.carla)
    const openBefore = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM staff_sessions WHERE facility_id = $1 AND staff_id = $2 AND revoked_at IS NULL`,
      [FACILITY_ID, ids.carla],
    )
    assert.equal(Number(openBefore.rows[0]!.n) > 0, true)
    const deactivated = await deactivateStaff(manager.token, {
      staffId: ids.carla,
      terminatedOn: '2026-12-05',
      reason: 'saída de prova',
    })
    const carla = deactivated.staff.find((person) => person.id === ids.carla)
    assert.equal(carla?.active, false)
    assert.equal(carla?.activeSessions, 0)
    const openAfter = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM staff_sessions WHERE facility_id = $1 AND staff_id = $2 AND revoked_at IS NULL`,
      [FACILITY_ID, ids.carla],
    )
    assert.equal(openAfter.rows[0]!.n, '0')
    await assert.rejects(() => authenticate(`carla.${probe}`, 'Ana!2027xx', 'work'), rejected(401))
    await assert.rejects(
      () => deactivateStaff(manager.token, { staffId: ADMIN_ID, terminatedOn: '2026-12-05', reason: 'não' }),
      rejected(400),
    )
    await assert.rejects(
      () => deactivateStaff(manager.token, { staffId: ids.manager, terminatedOn: '2026-12-05', reason: 'eu' }),
      rejected(400),
    )
    const admin = await pool.query<{ active: boolean }>(`SELECT active FROM staff WHERE id = $1`, [ADMIN_ID])
    assert.equal(admin.rows[0]?.active, true)
  } finally {
    const staffIds = [ids.manager, ids.viewer, ids.ana, ids.bruno, ids.carla, ids.dina, ids.elsa].filter((id) => id)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM timesheet_adjustments WHERE facility_id = $1 AND (staff_id = ANY($2::uuid[]) OR created_by = ANY($2::uuid[]))`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM timesheet_closing_lines WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(
        `DELETE FROM timesheet_closings WHERE facility_id = $1 AND ref_year = 2027 AND ref_month IN (1, 2, 3, 4, 5)`,
        [FACILITY_ID],
      )
      await pool.query(`DELETE FROM overtime_requests WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM attendance_records WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_absences WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM vacation_requests WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM tickets WHERE facility_id = $1 AND (requester_staff_id = ANY($2::uuid[]) OR closed_by = ANY($2::uuid[]))`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM shift_swaps WHERE facility_id = $1 AND (proposer_id = ANY($2::uuid[]) OR colleague_id = ANY($2::uuid[]))`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM scale_revisions WHERE facility_id = $1 AND (staff_id = ANY($2::uuid[]) OR changed_by = ANY($2::uuid[]))`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM scale_cells WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM scale_months WHERE facility_id = $1 AND year = 2027`, [FACILITY_ID])
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM password_links WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_logins WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [ids.managerRole, ids.viewerRole, ids.caregiverRole, ids.nursingRole].filter((id) => id)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM role_permissions WHERE facility_id = $1 AND role_id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})

test('ADR-0007: 12 h sem extra, 4 h com 120 extra e 6 h respeita a duração', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const session = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const ids: string[] = []
  const base = {
    id: null as string | null,
    roleId: NURSE_ROLE,
    taxId: '',
    socialSecurityId: '',
    phone: '',
    email: '',
    jobTitle: 'Enfermagem',
    contractType: 'sem_termo' as const,
    hiredOn: '2026-01-02',
    defaultShift: 'M' as const,
    vacationLeft: 22,
    vacationPrevious: 0,
    baseSalaryCents: null,
    username: '',
  }
  async function hire(fullName: string, badgeCode: string, dailyShiftMinutes: number) {
    const board = await saveStaff(session.token, { ...base, fullName, badgeCode, dailyShiftMinutes })
    const person = board.staff.find((item) => item.badgeCode === badgeCode)
    assert.ok(person)
    assert.equal(person.dailyShiftMinutes, dailyShiftMinutes)
    ids.push(person.id)
    return person
  }
  async function punch(staffId: string, workDate: string, clockInTime: string, clockOutTime: string) {
    await editScaleCell(session.token, { year: 2027, month: 6, staffId, workDate, cellCode: 'M', reason: '' })
    return recordManualAttendance(session.token, {
      staffId,
      workDate,
      clockInTime,
      clockOutTime,
      endsNextDay: false,
      breakMinutes: 0,
      reason: 'prova da duração',
    })
  }
  try {
    const twelve = await hire(`Doze ${probe}`, `H12-${probe}`, 720)
    const four = await hire(`Quatro ${probe}`, `H4-${probe}`, 240)
    const six = await hire(`Seis ${probe}`, `H6-${probe}`, 360)
    const full = await punch(twelve.id, '2027-06-02', '08:00', '20:00')
    assert.equal(full.overtime.some((item) => item.staffId === twelve.id), false)
    const short = await punch(four.id, '2027-06-03', '08:00', '14:00')
    const pending = short.overtime.find((item) => item.staffId === four.id && item.workDate === '2027-06-03')
    assert.equal(pending?.detectedMinutes, 120)
    assert.equal(pending?.status, 'pendente_aprovacao')
    const exact = await punch(six.id, '2027-06-04', '08:00', '14:00')
    assert.equal(exact.overtime.some((item) => item.staffId === six.id && item.workDate === '2027-06-04'), false)
    const over = await punch(six.id, '2027-06-08', '08:00', '16:00')
    const respected = over.overtime.find((item) => item.staffId === six.id && item.workDate === '2027-06-08')
    assert.equal(respected?.detectedMinutes, 120)
    assert.equal(respected?.status, 'pendente_aprovacao')
  } finally {
    if (ids.length > 0) {
      await pool.query(`DELETE FROM overtime_requests WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, ids])
      await pool.query(`DELETE FROM attendance_records WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, ids])
      await pool.query(`DELETE FROM scale_revisions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, ids])
      await pool.query(`DELETE FROM scale_cells WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, ids])
      await pool.query(`DELETE FROM scale_months WHERE facility_id = $1 AND year = 2027 AND month = 6`, [FACILITY_ID])
      await pool.query(`DELETE FROM staff_logins WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, ids])
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND entity_id = ANY($2::uuid[])`, [FACILITY_ID, ids])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, ids])
    }
    await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, session.session.id])
  }
})

test('ADR-0001 §5: folha de presença A4 vertical, pesquisa/filtros, seletor da escala e aprovação de ponto', async () => {
  const staffPanel = source('src/modules/rh/routes/StaffPanel.tsx')
  const scalePanel = source('src/modules/rh/routes/ScalePanel.tsx')
  const attendancePanel = source('src/modules/rh/routes/AttendancePanel.tsx')

  assert.match(staffPanel, /Folha de Presença/)
  assert.match(staffPanel, /PrintMasthead/)
  assert.match(staffPanel, /PortraitSheetPrintStyle/)
  assert.match(staffPanel, /PortraitSignatures/)
  assert.match(staffPanel, /<search/)
  assert.match(staffPanel, /Turno padrão/)
  assert.match(staffPanel, /Duração do turno/)
  assert.match(staffPanel, /4 h/)
  assert.match(staffPanel, /12 h/)
  assert.match(staffPanel, /eurosToCents/)
  assert.match(staffPanel, /formatEuros/)
  assert.equal(staffPanel.includes('parseFloat'), false)
  assert.equal(/rh\.[a-z]/.test(staffPanel), false)

  assert.match(scalePanel, /ChevronLeft/)
  assert.match(scalePanel, /ChevronRight/)
  assert.equal(scalePanel.includes('type="month"'), false)
  assert.equal(scalePanel.includes('parseFloat'), false)
  assert.equal(/rh\.[a-z]/.test(scalePanel), false)

  assert.match(attendancePanel, /approveAttendanceFn/)
  assert.match(attendancePanel, /rectifyAttendanceFn/)
  assert.match(attendancePanel, /Pendente RH/)
  assert.match(attendancePanel, /Ajustar/)
  assert.equal(attendancePanel.includes('parseFloat'), false)
  assert.equal(/rh\.[a-z]/.test(attendancePanel), false)

  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const session = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  let staffId = ''
  try {
    const hired = await saveStaff(session.token, {
      id: null,
      roleId: NURSE_ROLE,
      badgeCode: `FP-${probe}`,
      fullName: `Folha ${probe}`,
      taxId: '',
      socialSecurityId: '',
      phone: '',
      email: '',
      jobTitle: 'Enfermagem',
      contractType: 'sem_termo',
      hiredOn: '2026-01-02',
      defaultShift: 'M',
      dailyShiftMinutes: 480,
      vacationLeft: 22,
      vacationPrevious: 0,
      baseSalaryCents: null,
      username: '',
    })
    const person = hired.staff.find((item) => item.badgeCode === `FP-${probe}`)
    assert.ok(person)
    staffId = person.id

    await editScaleCell(session.token, { year: 2028, month: 5, staffId, workDate: '2028-05-05', cellCode: 'M', reason: '' })
    const entry = await recordAttendanceForTenant(
      { facilityId: FACILITY_ID, actorStaffId: ADMIN_ID },
      {
        staffId,
        workDate: '2028-05-05',
        clockIn: '2028-05-05T07:15:00.000Z',
        clockOut: '2028-05-05T15:15:00.000Z',
        originalClockIn: '2028-05-05T07:00:00.000Z',
        breakMinutes: 0,
        source: 'portaria',
        manualReason: 'Picagem manual para folha A4',
      },
    )
    assert.equal(entry.pendingApproval, true)

    const sheet = await readStaffAttendanceSheet(session.token, { staffId, refYear: 2028, refMonth: 5 })
    assert.equal(sheet.refYear, 2028)
    assert.equal(sheet.refMonth, 5)
    assert.equal(sheet.periodStart, '2028-04-21')
    assert.equal(sheet.periodEnd, '2028-05-20')
    assert.equal(sheet.staff.badgeCode, `FP-${probe}`)
    const day = sheet.days.find((row) => row.workDate === '2028-05-05')
    assert.ok(day)
    assert.equal(day.plannedCell, 'M')
    assert.ok(day.originalClockIn)
    assert.equal(day.approvalStatus, 'pendente_rh')
    assert.match(day.observations ?? '', /Picagem manual para folha A4/)
    assert.equal(sheet.totals.daysWorked, 1)

    await approveAttendance(session.token, { attendanceId: entry.attendanceId, note: 'Aprovado no teste' })
    await assert.rejects(() => approveAttendance(session.token, { attendanceId: entry.attendanceId }), rejected(400))
    const approvedSheet = await readStaffAttendanceSheet(session.token, { staffId, refYear: 2028, refMonth: 5 })
    assert.equal(approvedSheet.days.find((row) => row.workDate === '2028-05-05')?.approvalStatus, 'aprovado')

    await assert.rejects(
      () => readStaffAttendanceSheet(session.token, { staffId: '00000000-0000-4000-8000-000000000099', refYear: 2028, refMonth: 5 }),
      rejected(400),
    )
  } finally {
    if (staffId) {
      await pool.query(`DELETE FROM overtime_requests WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM attendance_records WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM scale_revisions WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM scale_cells WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM scale_months WHERE facility_id = $1 AND year = 2028 AND month = 5`, [FACILITY_ID])
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND entity_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, staffId])
    }
    await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, session.session.id])
  }
})

