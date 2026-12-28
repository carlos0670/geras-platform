import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { celsiusToTenths, formatCelsius } from '../../src/modules/gestao/routes/display-units.ts'
import {
  assertApproverRoleIds,
  assertNightWindow,
  assertOvertimeDestination,
  assertVitalThresholds,
  payrollWindow,
} from '../../src/modules/gestao/rules.ts'
import {
  readClinicalSettings,
  readRhConfig,
  saveClinicalSettings,
  saveRhConfig,
} from '../../src/modules/gestao/service.ts'
import { addIsoDays, computePayrollWindow, dayAttendanceState, payrollRefForDate, todayLisbon } from '../../src/modules/rh/rules.ts'
import { closeTimesheet, confirmMissedShift, editScaleCell, readAttendance, reviewAbsence, saveStaff, submitOwnAbsence } from '../../src/modules/rh/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const ADMIN_ROLE = '00000000-0000-4000-8000-000000000010'
const DIRECAO_ROLE = '00000000-0000-4000-8000-000000000011'
const FINANCEIRO_ROLE = '00000000-0000-4000-8000-000000000015'
const OTHER_ID = '00000000-0000-4000-8000-0000000000ae'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  const next = text.indexOf('export async function', start + 10)
  return text.slice(start, next === -1 ? undefined : next)
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

test('ADR-0007: o ciclo segue o dia de corte e não o calendário 1 a 31', () => {
  assert.deepEqual(payrollWindow(20, 2026, 12), { periodStart: '2026-11-21', periodEnd: '2026-12-20' })
  assert.deepEqual(payrollWindow(20, 2026, 1), { periodStart: '2025-12-21', periodEnd: '2026-01-20' })
  assert.equal(payrollWindow(15, 2026, 12).periodStart, '2026-11-16')
  assert.equal(payrollWindow(31, 2026, 2).periodEnd, '2026-02-28')
  assert.equal(payrollWindow(31, 2024, 2).periodEnd, '2024-02-29')
  assert.throws(() => payrollWindow(0, 2026, 12), rejected(400))
  assert.throws(() => payrollWindow(32, 2026, 12), rejected(400))
  assert.throws(() => assertNightWindow('22:00', '22:00'), rejected(400))
  assert.deepEqual(assertNightWindow('22:00', '07:00'), { start: '22:00', end: '07:00' })
  assert.throws(
    () =>
      assertVitalThresholds({
        sysHigh: 100,
        sysLow: 100,
        diaHigh: 110,
        glucoseHigh: 180,
        glucoseLow: 70,
        tempHighTenths: 378,
      }),
    rejected(400),
  )
  assert.throws(() => assertOvertimeDestination('bonus'), rejected(400))
  assert.throws(
    () => assertApproverRoleIds(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA']),
    rejected(400),
  )
})

test('ADR-0003: clínica e RH exigem a permissão certa antes da transação', () => {
  const service = ['service', 'service-comum', 'service-acessos', 'service-config-clinica-rh'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  const clinicalSave = sliceFn(service, 'saveClinicalSettings')
  assert.ok(clinicalSave.indexOf('await authorizeClinical') < clinicalSave.indexOf('withTransaction'))
  assert.ok(clinicalSave.indexOf('withTransaction') < clinicalSave.indexOf('writeAudit'))
  const rhSave = sliceFn(service, 'saveRhConfig')
  assert.ok(rhSave.indexOf('await authorizeRbac') < rhSave.indexOf('withTransaction'))
  assert.ok(rhSave.indexOf('withTransaction') < rhSave.indexOf('writeAudit'))
  assert.equal(rhSave.includes("permission: 'rh.overtime.approve'"), true)
  const clinicalRead = sliceFn(service, 'readClinicalSettings')
  assert.ok(clinicalRead.includes('await authorizeClinical'))
  assert.equal(clinicalRead.includes('withTransaction'), false)
  const rhRead = sliceFn(service, 'readRhConfig')
  assert.ok(rhRead.includes('await authorizeRbac'))
  assert.equal(rhRead.includes('withTransaction'), false)
  assert.equal(service.includes("CLINICAL_PERMISSION = 'config.clinical_mode.manage'"), true)
  assert.equal(service.includes("RBAC_PERMISSION = 'config.rbac.manage'"), true)
  assert.equal(/role\s*===|job_function\s*===/.test(service), false)

  const repo = ['repo', 'repo-config-clinica-rh'].map((name) => source(`src/modules/gestao/${name}.ts`)).join('\n')
  const clinicalUpdate = sliceFn(repo, 'updateClinicalSettings')
  assert.equal(clinicalUpdate.includes('payroll_cutoff_day'), false)
  assert.match(clinicalUpdate, /WHERE facility_id = \$1/)
  const rhUpdate = sliceFn(repo, 'updateRhSettings')
  assert.equal(rhUpdate.includes('clinical_note_mode'), false)
  assert.equal(rhUpdate.includes('desktop_idle_minutes'), false)
  assert.match(rhUpdate, /payroll_cutoff_day = \$2/)
  const grants = sliceFn(repo, 'replaceOvertimeApprovers')
  assert.match(grants, /replaceSinglePermissionForRoles\(tx, facilityId, 'rh\.overtime\.approve', roleIds\)/)
  assert.equal(grants.includes('dashboard.view'), false)
  const helperStart = repo.indexOf('async function replaceSinglePermissionForRoles')
  const helperEnd = repo.indexOf('export async function replaceOvertimeApprovers', helperStart)
  assert.notEqual(helperStart, -1)
  assert.ok(helperEnd > helperStart)
  const grantHelper = repo.slice(helperStart, helperEnd)
  assert.match(grantHelper, /WHERE facility_id = \$1 AND permission = \$2/)
  assert.equal(grantHelper.includes('dashboard.view'), false)
  assert.equal(repo.includes('INSERT INTO facility_settings'), false)
  assert.equal(/LIMIT\s+1/i.test(repo), false)
  for (const table of ['residents', 'overtime_requests', 'timesheet_closings', 'invoices']) {
    assert.equal(new RegExp(`\\b${table}\\b`).test(repo), false, table)
    assert.equal(new RegExp(`\\b${table}\\b`).test(service), false, table)
  }

  const panel = source('src/modules/gestao/routes/ClinicalRhPanel.tsx')
  assert.match(panel, /Modo SOAP/)
  assert.match(panel, /Formal/)
  assert.match(panel, /Simplificado/)
  assert.match(panel, /Dia de corte da folha/)
  assert.match(panel, /Temperatura alta \(°C\)/)
  assert.match(panel, /37,8/)
  assert.match(panel, /celsiusToTenths/)
  assert.match(panel, /Cada perfil marcado pode aprovar ou recusar horas extra pendentes/)
  assert.match(panel, /não aprova as próprias horas extra/)
  assert.equal(panel.includes('décimos'), false)
  assert.equal(panel.includes('rh.overtime.approve'), false)
  assert.equal(panel.includes('parseFloat'), false)
  assert.equal(celsiusToTenths('37,8'), 378)
  assert.equal(celsiusToTenths('37,8 °C'), 378)
  assert.equal(celsiusToTenths('37'), 370)
  assert.equal(formatCelsius(378), '37,8')
  assert.equal(celsiusToTenths('37.8'), null)
  assert.equal(celsiusToTenths('37,85'), null)
  assert.equal(source('src/modules/gestao/routes/clinical-rh-fns.ts').includes('celsiusToTenths'), false)
  assert.match(panel, /DataTable/)
  assert.match(panel, /StatusBadge/)
  assert.match(panel, /<Sheet/)
  assert.match(panel, /<Notice/)
  assert.match(panel, /<Btn/)
  assert.equal(/role\s*===|job_function\s*===/.test(panel), false)
  assert.match(source('src/modules/gestao/routes/ConfiguracaoPage.tsx'), /ClinicalRhPanel/)
})

after(async () => {
  await closePool()
})

test('ADR-0002: SOAP, limiares, corte e aprovadores ficam no lar da sessão', async () => {
  const pool = getPool()
  const startedAt = new Date()
  const probe = randomBytes(4).toString('hex')
  const clinicalPayload = {
    clinicalNoteMode: 'simplificado' as const,
    vitalSysHigh: 170,
    vitalSysLow: 85,
    vitalDiaHigh: 100,
    vitalGlucoseHigh: 200,
    vitalGlucoseLow: 60,
    vitalTempHighTenths: 380,
  }
  const rhPayload = {
    payrollCutoffDay: 15,
    scaleRetroactiveDays: 5,
    attendanceToleranceMin: 12,
    nightShiftStart: '21:00',
    nightShiftEnd: '06:30',
    overtimeDestination: 'hour_bank' as const,
    approverRoleIds: [ADMIN_ROLE, DIRECAO_ROLE, FINANCEIRO_ROLE],
  }

  let clinicalStaff: string | null = null
  let rhStaff: string | null = null
  let deniedStaff: string | null = null
  let clinicalRole: string | null = null
  let rhRole: string | null = null
  let deniedRole: string | null = null

  try {
    await pool.query(
      `UPDATE facility_settings
       SET clinical_note_mode = 'formal',
           vital_sys_high = 160,
           vital_sys_low = 90,
           vital_dia_high = 110,
           vital_glucose_high = 180,
           vital_glucose_low = 70,
           vital_temp_high_tenths = 378,
           payroll_cutoff_day = 20,
           scale_retroactive_days = 3,
           attendance_tolerance_min = 10,
           night_shift_start = TIME '22:00',
           night_shift_end = TIME '07:00',
           overtime_destination = 'payment'
       WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    await pool.query(
      `DELETE FROM role_permissions
       WHERE facility_id = $1 AND permission = 'rh.overtime.approve' AND role_id <> $2`,
      [FACILITY_ID, ADMIN_ROLE],
    )
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Clinica')`, [OTHER_ID])
    await pool.query(
      `INSERT INTO facility_settings (facility_id, payroll_cutoff_day, clinical_note_mode)
       VALUES ($1, 7, 'simplificado')`,
      [OTHER_ID],
    )
    const foreignRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Perfil alheio', FALSE) RETURNING id`,
      [OTHER_ID, `alheio_${probe}`],
    )
    const foreignRoleId = foreignRole.rows[0]!.id

    const clinicalRoleRow = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'So clinica', FALSE) RETURNING id`,
      [FACILITY_ID, `cln_${probe}`],
    )
    clinicalRole = clinicalRoleRow.rows[0]!.id
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'config.clinical_mode.manage')`,
      [FACILITY_ID, clinicalRole],
    )
    const rhRoleRow = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'So rbac', FALSE) RETURNING id`,
      [FACILITY_ID, `rbac_${probe}`],
    )
    rhRole = rhRoleRow.rows[0]!.id
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'config.rbac.manage')`,
      [FACILITY_ID, rhRole],
    )
    const deniedRoleRow = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem clinica', FALSE) RETURNING id`,
      [FACILITY_ID, `sem_${probe}`],
    )
    deniedRole = deniedRoleRow.rows[0]!.id

    const insertStaff = async (roleId: string, badge: string, name: string) => {
      const staff = await pool.query<{ id: string }>(
        `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
         VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
        [FACILITY_ID, roleId, badge, name],
      )
      return staff.rows[0]!.id
    }
    clinicalStaff = await insertStaff(clinicalRole, `CLN-${probe}`, 'So clinica')
    rhStaff = await insertStaff(rhRole, `RBC-${probe}`, 'So rbac')
    deniedStaff = await insertStaff(deniedRole, `SEM-${probe}`, 'Sem clinica')

    const clinicalSession = await createSession({ facilityId: FACILITY_ID, staffId: clinicalStaff, area: 'work' })
    const rhSession = await createSession({ facilityId: FACILITY_ID, staffId: rhStaff, area: 'work' })
    const denied = await createSession({ facilityId: FACILITY_ID, staffId: deniedStaff, area: 'work' })
    const allowed = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
    const personal = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'personal' })

    await assert.rejects(() => readClinicalSettings(null), rejected(401))
    await assert.rejects(() => readRhConfig(null), rejected(401))
    await assert.rejects(() => readClinicalSettings(denied.token), rejected(403))
    await assert.rejects(() => readRhConfig(denied.token), rejected(403))
    await assert.rejects(() => readClinicalSettings(personal.token), rejected(403))
    await assert.rejects(() => readRhConfig(personal.token), rejected(403))
    await assert.rejects(() => readClinicalSettings(rhSession.token), rejected(403))
    await assert.rejects(() => readRhConfig(clinicalSession.token), rejected(403))
    await assert.rejects(() => saveClinicalSettings(rhSession.token, clinicalPayload), rejected(403))
    await assert.rejects(() => saveRhConfig(clinicalSession.token, rhPayload), rejected(403))
    await assert.rejects(() => saveClinicalSettings(null, clinicalPayload), rejected(401))
    await assert.rejects(
      () => saveClinicalSettings(allowed.token, { ...clinicalPayload, vitalSysHigh: 100, vitalSysLow: 100 }),
      rejected(400),
    )
    await assert.rejects(() => saveRhConfig(allowed.token, { ...rhPayload, payrollCutoffDay: 0 }), rejected(400))
    await assert.rejects(
      () => saveRhConfig(allowed.token, { ...rhPayload, nightShiftStart: '22:00', nightShiftEnd: '22:00' }),
      rejected(400),
    )
    await assert.rejects(
      () => saveRhConfig(allowed.token, { ...rhPayload, approverRoleIds: [ADMIN_ROLE, ADMIN_ROLE] }),
      rejected(400),
    )

    const untouched = await pool.query<{ mode: string; cutoff: number; idle: number }>(
      `SELECT clinical_note_mode AS mode, payroll_cutoff_day AS cutoff, desktop_idle_minutes AS idle
       FROM facility_settings WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.equal(untouched.rows[0]!.mode, 'formal')
    assert.equal(untouched.rows[0]!.cutoff, 20)
    assert.equal(untouched.rows[0]!.idle, 20)
    const auditsUntouched = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1
         AND action IN ('clinical_settings.update', 'rh_settings.update', 'overtime_approvers.update')
         AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    assert.equal(auditsUntouched.rows[0]!.n, '0')

    const clinicalOnly = await readClinicalSettings(clinicalSession.token)
    assert.equal(clinicalOnly.clinicalNoteMode, 'formal')
    assert.equal(clinicalOnly.vitalSysHigh, 160)
    assert.equal(clinicalOnly.vitalTempHighTenths, 378)
    const rhOnly = await readRhConfig(rhSession.token)
    assert.equal(rhOnly.payrollCutoffDay, 20)
    assert.equal(rhOnly.scaleRetroactiveDays, 3)
    assert.equal(rhOnly.attendanceToleranceMin, 10)
    assert.equal(rhOnly.nightShiftStart, '22:00')
    assert.equal(rhOnly.nightShiftEnd, '07:00')
    assert.equal(rhOnly.overtimeDestination, 'payment')
    assert.equal(rhOnly.roles.find((role) => role.id === ADMIN_ROLE)?.approver, true)
    assert.equal(rhOnly.roles.find((role) => role.id === DIRECAO_ROLE)?.approver, false)

    const savedClinical = await saveClinicalSettings(allowed.token, clinicalPayload)
    assert.equal(savedClinical.clinicalNoteMode, 'simplificado')
    assert.equal(savedClinical.vitalSysHigh, 170)
    assert.equal(savedClinical.vitalSysLow, 85)
    assert.equal(savedClinical.vitalGlucoseLow, 60)
    assert.equal(savedClinical.vitalTempHighTenths, 380)
    const afterClinical = await pool.query<{ cutoff: number; idle: number; pda: number }>(
      `SELECT payroll_cutoff_day AS cutoff, desktop_idle_minutes AS idle, pda_idle_minutes AS pda
       FROM facility_settings WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.equal(afterClinical.rows[0]!.cutoff, 20)
    assert.equal(afterClinical.rows[0]!.idle, 20)
    assert.equal(afterClinical.rows[0]!.pda, 5)

    const savedRh = await saveRhConfig(allowed.token, rhPayload)
    assert.equal(savedRh.payrollCutoffDay, 15)
    assert.equal(savedRh.scaleRetroactiveDays, 5)
    assert.equal(savedRh.attendanceToleranceMin, 12)
    assert.equal(savedRh.nightShiftStart, '21:00')
    assert.equal(savedRh.nightShiftEnd, '06:30')
    assert.equal(savedRh.overtimeDestination, 'hour_bank')
    assert.equal(savedRh.roles.find((role) => role.id === DIRECAO_ROLE)?.approver, true)
    assert.equal(savedRh.roles.find((role) => role.id === FINANCEIRO_ROLE)?.approver, true)
    assert.equal(savedRh.roles.find((role) => role.id === ADMIN_ROLE)?.approver, true)
    const modeKept = await pool.query<{ mode: string; idle: number }>(
      `SELECT clinical_note_mode AS mode, desktop_idle_minutes AS idle
       FROM facility_settings WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.equal(modeKept.rows[0]!.mode, 'simplificado')
    assert.equal(modeKept.rows[0]!.idle, 20)
    const direcao = await pool.query<{ permission: string }>(
      `SELECT permission FROM role_permissions WHERE facility_id = $1 AND role_id = $2 AND permission = 'dashboard.view'`,
      [FACILITY_ID, DIRECAO_ROLE],
    )
    assert.equal(direcao.rows.length, 1)

    const other = await pool.query<{ mode: string; cutoff: number }>(
      `SELECT clinical_note_mode AS mode, payroll_cutoff_day AS cutoff FROM facility_settings WHERE facility_id = $1`,
      [OTHER_ID],
    )
    assert.equal(other.rows[0]!.mode, 'simplificado')
    assert.equal(other.rows[0]!.cutoff, 7)

    const auditsBeforeReject = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND action = 'rh_settings.update' AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    await assert.rejects(
      () =>
        saveRhConfig(allowed.token, {
          ...rhPayload,
          payrollCutoffDay: 18,
          approverRoleIds: [ADMIN_ROLE, foreignRoleId],
        }),
      rejected(400),
    )
    const rolled = await pool.query<{ cutoff: number }>(
      `SELECT payroll_cutoff_day AS cutoff FROM facility_settings WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.equal(rolled.rows[0]!.cutoff, 15)
    const auditsAfterReject = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
       WHERE facility_id = $1 AND action = 'rh_settings.update' AND created_at >= $2`,
      [FACILITY_ID, startedAt],
    )
    assert.equal(auditsAfterReject.rows[0]!.n, auditsBeforeReject.rows[0]!.n)
    const foreignGrant = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM role_permissions WHERE facility_id = $1 AND role_id = $2`,
      [OTHER_ID, foreignRoleId],
    )
    assert.equal(foreignGrant.rows[0]!.n, '0')

    const audits = await pool.query<{ action: string }>(
      `SELECT action FROM audit_log
       WHERE facility_id = $1
         AND action IN ('clinical_settings.update', 'rh_settings.update', 'overtime_approvers.update')
         AND created_at >= $2
       ORDER BY action`,
      [FACILITY_ID, startedAt],
    )
    assert.deepEqual(
      audits.rows.map((row) => row.action),
      ['clinical_settings.update', 'overtime_approvers.update', 'rh_settings.update'],
    )
  } finally {
    await pool.query(
      `UPDATE facility_settings
       SET clinical_note_mode = 'formal',
           vital_sys_high = 160,
           vital_sys_low = 90,
           vital_dia_high = 110,
           vital_glucose_high = 180,
           vital_glucose_low = 70,
           vital_temp_high_tenths = 378,
           payroll_cutoff_day = 20,
           scale_retroactive_days = 3,
           attendance_tolerance_min = 10,
           night_shift_start = TIME '22:00',
           night_shift_end = TIME '07:00',
           overtime_destination = 'payment',
           desktop_idle_minutes = 20,
           pda_idle_minutes = 5
       WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    await pool.query(
      `DELETE FROM role_permissions
       WHERE facility_id = $1 AND permission = 'rh.overtime.approve' AND role_id <> $2`,
      [FACILITY_ID, ADMIN_ROLE],
    )
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission)
       VALUES ($1, $2, 'rh.overtime.approve')
       ON CONFLICT DO NOTHING`,
      [FACILITY_ID, ADMIN_ROLE],
    )
    const staffIds = [clinicalStaff, rhStaff, deniedStaff].filter((id): id is string => id !== null)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [clinicalRole, rhRole, deniedRole].filter((id): id is string => id !== null)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})

test('ADR-0007: baixa do colaborador, aprovação do RH e falta confirmada', async () => {
  const pool = getPool()
  const probe = randomBytes(3).toString('hex')
  const today = todayLisbon()
  const pastDay = addIsoDays(today, -3)
  const pastRef = payrollRefForDate(pastDay, 20)
  let futureRef = payrollRefForDate(addIsoDays(today, 1), 20)
  let futureWin = computePayrollWindow(futureRef.refYear, futureRef.refMonth, 20)
  let futureDay1 = addIsoDays(today, 1)
  let futureDay2 = addIsoDays(today, 2)
  let futureDay3 = addIsoDays(today, 3)
  if (futureDay3 > futureWin.periodEnd) {
    futureRef = futureRef.refMonth === 12
      ? { refYear: futureRef.refYear + 1, refMonth: 1 }
      : { refYear: futureRef.refYear, refMonth: futureRef.refMonth + 1 }
    futureWin = computePayrollWindow(futureRef.refYear, futureRef.refMonth, 20)
    futureDay1 = futureWin.periodStart
    futureDay2 = addIsoDays(futureWin.periodStart, 1)
    futureDay3 = addIsoDays(futureWin.periodStart, 2)
  }
  const ym = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) })
  const admin = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const hired = await saveStaff(admin.token, {
    id: null,
    roleId: '00000000-0000-4000-8000-000000000013',
    badgeCode: `BX-${probe}`,
    fullName: `Baixa ${probe}`,
    taxId: '',
    socialSecurityId: '',
    phone: '',
    email: '',
    jobTitle: 'Cuidadora',
    contractType: 'sem_termo',
    hiredOn: addIsoDays(today, -60),
    defaultShift: 'M',
    vacationLeft: 22,
    vacationPrevious: 0,
    baseSalaryCents: null,
    username: '',
  })
  const person = hired.staff.find((row) => row.badgeCode === `BX-${probe}`)
  assert.ok(person)
  await editScaleCell(admin.token, { ...ym(pastDay), staffId: person.id, workDate: pastDay, cellCode: 'M', reason: 'escala passada' })
  await editScaleCell(admin.token, { ...ym(futureDay1), staffId: person.id, workDate: futureDay1, cellCode: 'M', reason: '' })
  await editScaleCell(admin.token, { ...ym(futureDay2), staffId: person.id, workDate: futureDay2, cellCode: 'M', reason: '' })
  assert.equal(dayAttendanceState({ cellCode: 'M', hasClosedPunch: false, absence: null, extraPending: false }), 'Sem pica (divergência)')
  assert.equal(dayAttendanceState({ cellCode: 'M', hasClosedPunch: false, absence: null, extraPending: false, workDate: futureDay1, today }), 'Agendado')
  assert.equal(dayAttendanceState({ cellCode: 'M', hasClosedPunch: false, absence: null, extraPending: false, workDate: today, today }), 'Turno de hoje')
  assert.equal(dayAttendanceState({ cellCode: 'M', hasClosedPunch: false, absence: null, extraPending: false, workDate: pastDay, today }), 'Sem pica (divergência)')
  assert.equal(dayAttendanceState({ cellCode: 'AUS', hasClosedPunch: false, absence: { status: 'aprovada', kind: 'falta_injustificada' }, extraPending: false }), 'Falta confirmada')
  const beforePast = await readAttendance(admin.token, pastRef)
  assert.ok(beforePast.divergences.some((row) => row.staffId === person.id && row.workDate === pastDay && row.detail === 'Sem pica (divergência)'))
  const beforeFuture = await readAttendance(admin.token, futureRef)
  assert.equal(beforeFuture.divergences.some((row) => row.staffId === person.id && row.workDate === futureDay1 && row.detail === 'Sem pica (divergência)'), false)
  await submitOwnAbsence(
    { facilityId: FACILITY_ID, staffId: person.id },
    { startsOn: futureDay2, endsOn: futureDay2, kind: 'baixa_medica', notes: 'gripe' },
  )
  await assert.rejects(() => closeTimesheet(admin.token, futureRef), (error: unknown) => error instanceof HttpError && error.message.includes('baixa(s) ou justificação(ões) por aprovar'))
  const pending = await pool.query<{ id: string }>(
    `SELECT id FROM staff_absences WHERE facility_id = $1 AND staff_id = $2 AND status = 'pendente'`,
    [FACILITY_ID, person.id],
  )
  const absenceId = pending.rows[0]?.id
  assert.ok(absenceId)
  await reviewAbsence(admin.token, {
    absenceId,
    decision: 'aprovada',
    startsOn: futureDay2,
    endsOn: futureDay3,
    kind: 'baixa_medica',
    notes: 'gripe corrigida',
    decisionNote: 'comprovativo visto',
  })
  const cell = await pool.query<{ cell_code: string }>(
    `SELECT cell_code FROM scale_cells WHERE facility_id = $1 AND staff_id = $2 AND work_date = $3::date`,
    [FACILITY_ID, person.id, futureDay2],
  )
  assert.equal(cell.rows[0]?.cell_code, 'AUS')
  await confirmMissedShift(admin.token, { staffId: person.id, workDate: pastDay })
  const afterPast = await readAttendance(admin.token, pastRef)
  assert.equal(afterPast.divergences.some((row) => row.staffId === person.id && row.workDate === pastDay && row.detail === 'Sem pica (divergência)'), false)
  assert.equal(afterPast.absences.find((row) => row.staffId === person.id && row.startsOn === pastDay)?.kind, 'falta_injustificada')
  await pool.query(`DELETE FROM staff_absences WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, person.id])
  await pool.query(`DELETE FROM scale_revisions WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, person.id])
  await pool.query(`DELETE FROM scale_cells WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, person.id])
  await pool.query(`DELETE FROM overtime_requests WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, person.id])
  await pool.query(`DELETE FROM attendance_records WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, person.id])
  await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = $2`, [FACILITY_ID, person.id])
  await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, person.id])
})

test('ADR-0008: o colaborador não aprova a própria baixa', async () => {
  const pool = getPool()
  const probe = randomBytes(3).toString('hex')
  let roleId: string | null = null
  let staffId: string | null = null
  try {
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Ponto próprio', FALSE) RETURNING id`,
      [FACILITY_ID, `bx_${probe}`],
    )
    roleId = role.rows[0]?.id ?? null
    assert.ok(roleId)
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'rh.attendance.manage')`,
      [FACILITY_ID, roleId],
    )
    const staff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
       VALUES ($1, $2, $3, $4, DATE '2026-01-02') RETURNING id`,
      [FACILITY_ID, roleId, `BX2-${probe}`, `Própria ${probe}`],
    )
    staffId = staff.rows[0]?.id ?? null
    assert.ok(staffId)
    const session = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
    await submitOwnAbsence(
      { facilityId: FACILITY_ID, staffId },
      { startsOn: '2026-08-11', endsOn: '2026-08-11', kind: 'baixa_medica', notes: 'própria' },
    )
    const pending = await pool.query<{ id: string }>(
      `SELECT id FROM staff_absences WHERE facility_id = $1 AND staff_id = $2 AND status = 'pendente'`,
      [FACILITY_ID, staffId],
    )
    const absenceId = pending.rows[0]?.id
    assert.ok(absenceId)
    await assert.rejects(
      () =>
        reviewAbsence(session.token, {
          absenceId,
          decision: 'aprovada',
          startsOn: '2026-08-11',
          endsOn: '2026-08-11',
          kind: 'baixa_medica',
          notes: 'própria',
          decisionNote: 'não',
        }),
      (error: unknown) =>
        error instanceof HttpError && error.status === 403 && error.message === 'não pode aprovar a própria baixa',
    )
    const still = await pool.query<{ status: string }>(
      `SELECT status FROM staff_absences WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, absenceId],
    )
    assert.equal(still.rows[0]?.status, 'pendente')
  } finally {
    if (staffId) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM staff_absences WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, staffId])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, staffId])
    }
    if (roleId) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, roleId])
    }
  }
})
