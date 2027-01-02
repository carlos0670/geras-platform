import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { authenticate } from '../../src/core/auth/authenticate.ts'
import { HttpError } from '../../src/core/auth/http-error.ts'
import {
  formatTemporaryPassword,
  isTemporaryPasswordExpired,
  temporaryPasswordExpiry,
} from '../../src/core/auth/password.ts'
import { requirePermission } from '../../src/core/auth/require-permission.ts'
import { createSession, readSession, sessionTtlMs } from '../../src/core/auth/session-middleware.ts'
import { switchSessionArea } from '../../src/core/auth/switch-area.ts'
import { changeTemporaryPassword } from '../../src/core/auth/temporary-password.ts'
import { hashToken } from '../../src/core/auth/token.ts'
import { loadWorkContext } from '../../src/core/auth/work-context.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { enterKiosk, readFieldBoard, readPersonalDesk } from '../../src/modules/pda/service.ts'
import { defaultPdaPin, uniqueUsername, usernameFromName } from '../../src/modules/rh/rules.ts'
import { issueStaffAccess, resetStaffPdaPin, saveStaff } from '../../src/modules/rh/service.ts'
import { APP_NAV } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const AAD_ROLE = '00000000-0000-4000-8000-000000000013'

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

after(async () => {
  await closePool()
})

test('acesso: utilizador do nome, temporária e PIN por defeito (regras puras)', () => {
  assert.equal(usernameFromName('Mária Sílva'), 'maria.silva')
  assert.equal(usernameFromName('João Pedro dos Santos'), 'joao.santos')
  assert.equal(usernameFromName('Ana-Maria Ção'), 'ana.cao')
  assert.equal(usernameFromName('Madonna'), 'madonna')
  assert.equal(uniqueUsername('maria.silva', new Set(['maria.silva'])), 'maria.silva2')
  assert.equal(
    uniqueUsername('maria.silva', new Set(['maria.silva', 'maria.silva2'])),
    'maria.silva3',
  )
  assert.equal(formatTemporaryPassword(42), 'Manso#0042')
  assert.equal(isTemporaryPasswordExpired(new Date(Date.now() - 1000)), true)
  assert.equal(isTemporaryPasswordExpired(temporaryPasswordExpiry()), false)
  const days = (temporaryPasswordExpiry().getTime() - Date.now()) / 86_400_000
  assert.ok(days > 6.9 && days < 7.1)
  assert.equal(defaultPdaPin('Maria Silva', '1985-03-04'), 'MS1985')
  assert.equal(defaultPdaPin('João dos Santos', '1990-01-01'), 'JS1990')
  assert.equal(defaultPdaPin('Maria Silva', null), null)

  const settings = { desktop_idle_minutes: 20, personal_idle_minutes: 480, pda_idle_minutes: 5 }
  assert.equal(sessionTtlMs('work', settings), 20 * 60_000)
  assert.equal(sessionTtlMs('personal', settings), 480 * 60_000)
  assert.equal(sessionTtlMs('pda', settings), 5 * 60_000)

  const login = readFileSync('src/routes/login.tsx', 'utf8')
  assert.match(login, /Área de trabalho/)
  assert.match(login, /Página pessoal/)
  assert.match(login, /geras-login-area/)
  assert.equal(APP_NAV.some((item) => item.label === 'Página Pessoal'), false)
})

test('acesso: login temporário, PIN por defeito e sessões separadas por área', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const deviceCode = `kiosk-acesso-${probe}-token`
  const staffIds: string[] = []
  let managerRole = ''

  const hire = (managerToken: string, input: Record<string, unknown>) =>
    saveStaff(managerToken, {
      id: null,
      roleId: AAD_ROLE,
      badgeCode: `AC-${probe}-${staffIds.length}`,
      fullName: 'Mária Sílva',
      taxId: '',
      socialSecurityId: '',
      phone: '',
      email: '',
      jobTitle: 'Cuidadora',
      contractType: 'sem_termo',
      hiredOn: '2027-01-02',
      defaultShift: 'M',
      dailyShiftMinutes: 480,
      vacationLeft: 22,
      vacationPrevious: 0,
      baseSalaryCents: null,
      username: '',
      birthDate: '1985-03-04',
      ...input,
    })

  try {
    // Limpa restos de uma corrida anterior deste mesmo teste.
    await pool.query(
      `DELETE FROM staff WHERE facility_id = $1 AND full_name = 'Mária Sílva' AND badge_code LIKE 'AC-%'`,
      [FACILITY_ID],
    )
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Gestão acesso prova', FALSE) RETURNING id`,
      [FACILITY_ID, `acg_${probe}`],
    )
    managerRole = role.rows[0]!.id
    for (const permission of ['rh.staff.view', 'rh.staff.manage', 'rh.staff.salary_view']) {
      await pool.query(
        `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
        [FACILITY_ID, managerRole, permission],
      )
    }
    const managerRow = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
       VALUES ($1, $2, $3, 'Gestora Acesso', DATE '2027-01-02') RETURNING id`,
      [FACILITY_ID, managerRole, `GA-${probe}`],
    )
    const managerId = managerRow.rows[0]!.id
    staffIds.push(managerId)
    const manager = await createSession({ facilityId: FACILITY_ID, staffId: managerId, area: 'work' })
    await pool.query(
      `INSERT INTO kiosk_devices (facility_id, device_kind, label, token_hash, status)
       VALUES ($1, 'pda', $2, $3, 'authorized')`,
      [FACILITY_ID, `Quiosque acesso ${probe}`, hashToken(deviceCode)],
    )

    // 1) Utilizador automático + temporária + PIN por defeito ao admitir.
    const first = await hire(manager.token, {})
    const maria = first.staff.find((person) => person.fullName === 'Mária Sílva')!
    staffIds.push(maria.id)
    assert.ok(first.issuedAccess)
    assert.equal(first.issuedAccess!.username, 'maria.silva')
    assert.match(first.issuedAccess!.temporaryPassword, /^Manso#\d{4}$/)
    assert.equal(maria.loginState, 'temporaria')
    assert.equal(maria.pinState, 'por_defeito')
    assert.equal(maria.birthDate, '1985-03-04')
    const temp1 = first.issuedAccess!.temporaryPassword
    const stored = await pool.query<{ password_hash: string; must_change_password: boolean }>(
      `SELECT password_hash, must_change_password FROM staff_logins WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, maria.id],
    )
    assert.notEqual(stored.rows[0]!.password_hash, temp1)
    assert.equal(stored.rows[0]!.must_change_password, true)
    const audit = await pool.query<{ text: string }>(
      `SELECT COALESCE(before_json::text, '') || COALESCE(after_json::text, '') AS text
       FROM audit_log WHERE facility_id = $1 AND entity_id = $2`,
      [FACILITY_ID, maria.id],
    )
    assert.equal(audit.rows.some((row) => row.text.includes(temp1)), false)

    // Colisão de nome resolve com sufixo.
    const second = await hire(manager.token, {})
    const maria2 = second.staff.filter((person) => person.fullName === 'Mária Sílva')
      .find((person) => person.id !== maria.id)!
    staffIds.push(maria2.id)
    assert.equal(second.issuedAccess!.username, 'maria.silva2')
    assert.match(second.issuedAccess!.temporaryPassword, /^Manso#\d{4}$/)

    // 2) Temporária certa não cria sessão: obriga a trocar, nas duas áreas.
    const mustChange = await authenticate('maria.silva', temp1, 'work')
    assert.equal(mustChange.mustChangePassword, true)
    assert.equal(mustChange.token, null)
    const mustChangePersonal = await authenticate('maria.silva', temp1, 'personal')
    assert.equal(mustChangePersonal.mustChangePassword, true)
    await assert.rejects(
      () => changeTemporaryPassword({ username: 'maria.silva', currentPassword: temp1, newPassword: 'fraca', area: 'personal' }),
      rejected(400),
    )
    await assert.rejects(
      () => changeTemporaryPassword({ username: 'maria.silva', currentPassword: temp1, newPassword: temp1, area: 'personal' }),
      rejected(400),
    )
    const changed = await changeTemporaryPassword({
      username: 'maria.silva',
      currentPassword: temp1,
      newPassword: 'Nova!2027xx',
      area: 'personal',
    })
    assert.equal(changed.area, 'personal')
    assert.equal((await readSession(changed.token)).area, 'personal')
    await assert.rejects(() => authenticate('maria.silva', temp1, 'work'), rejected(401))

    // 3) Sessões separadas: pessoal não abre trabalho, trabalho não abre pessoal.
    assert.equal((await loadWorkContext(changed.token)).authenticated, false)
    await assert.rejects(
      () => requirePermission({ token: changed.token, area: 'work', permission: 'rh.staff.view' }),
      rejected(403),
    )
    await assert.rejects(() => readFieldBoard(changed.token), rejected(403))
    const desk = await readPersonalDesk(changed.token)
    assert.equal(desk.pinMustChange, true)

    const workLogin = await authenticate('maria.silva', 'Nova!2027xx', 'work')
    assert.equal(workLogin.mustChangePassword, false)
    if (workLogin.mustChangePassword) throw new Error('não devia pedir troca')
    await assert.rejects(() => readPersonalDesk(workLogin.token), rejected(403))
    await assert.rejects(
      () => switchSessionArea({ token: workLogin.token, password: 'errada!A1', targetArea: 'personal' }),
      rejected(401),
    )
    const switched = await switchSessionArea({
      token: workLogin.token,
      password: 'Nova!2027xx',
      targetArea: 'personal',
    })
    assert.equal(switched.area, 'personal')
    await assert.rejects(() => readSession(workLogin.token), rejected(401))
    assert.equal((await readPersonalDesk(switched.token)).staffId, maria.id)
    const backToWork = await switchSessionArea({
      token: switched.token,
      password: 'Nova!2027xx',
      targetArea: 'work',
    })
    assert.equal(backToWork.area, 'work')
    await assert.rejects(() => readPersonalDesk(backToWork.token), rejected(403))

    // TTLs por área a partir das definições do lar.
    const settings = await pool.query<{
      desktop_idle_minutes: number
      personal_idle_minutes: number
      pda_idle_minutes: number
    }>(
      `SELECT desktop_idle_minutes, personal_idle_minutes, pda_idle_minutes
       FROM facility_settings WHERE facility_id = $1`,
      [FACILITY_ID],
    )
    assert.ok(settings.rows[0]!.personal_idle_minutes > settings.rows[0]!.desktop_idle_minutes)
    for (const area of ['work', 'personal', 'pda'] as const) {
      const created = await createSession({ facilityId: FACILITY_ID, staffId: maria.id, area })
      const minutes = (created.session.expiresAt.getTime() - Date.now()) / 60_000
      const expected = sessionTtlMs(area, settings.rows[0]!) / 60_000
      assert.ok(Math.abs(minutes - expected) < 1, `${area}: ${minutes} != ${expected}`)
    }

    // 4) Reposição por quem gere: nova temporária revoga sessões; expirada não entra.
    const reset = await issueStaffAccess(manager.token, { staffId: maria.id })
    assert.ok(reset.issuedAccess)
    const temp2 = reset.issuedAccess!.temporaryPassword
    await assert.rejects(() => readSession(backToWork.token), rejected(401))
    await pool.query(
      `UPDATE staff_logins SET temporary_password_expires_at = now() - interval '1 hour'
       WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, maria.id],
    )
    await assert.rejects(() => authenticate('maria.silva', temp2, 'work'), rejected(401))
    await assert.rejects(
      () => changeTemporaryPassword({ username: 'maria.silva', currentPassword: temp2, newPassword: 'Outra!2027x', area: 'work' }),
      rejected(401),
    )
    const resetAgain = await issueStaffAccess(manager.token, { staffId: maria.id })
    const temp3 = resetAgain.issuedAccess!.temporaryPassword
    const changedWork = await changeTemporaryPassword({
      username: 'maria.silva',
      currentPassword: temp3,
      newPassword: 'Outra!2027x',
      area: 'work',
    })
    assert.equal((await readSession(changedWork.token)).area, 'work')
    // A própria conta não gera a própria temporária.
    await assert.rejects(() => issueStaffAccess(manager.token, { staffId: managerId }), rejected(400))

    // Só personal_access: trabalho recusado com mensagem clara, pessoal entra.
    await pool.query(
      `UPDATE staff_logins SET work_access = FALSE WHERE facility_id = $1 AND staff_id = $2`,
      [FACILITY_ID, maria2.id],
    )
    const tempMaria2 = second.issuedAccess!.temporaryPassword
    await assert.rejects(() => authenticate('maria.silva2', tempMaria2, 'work'), rejected(403))
    const maria2Personal = await authenticate('maria.silva2', tempMaria2, 'personal')
    assert.equal(maria2Personal.mustChangePassword, true)

    // 5) PIN por defeito: primeira entrada obriga a escolher, depois deixa de servir.
    const firstEntry = await enterKiosk(deviceCode, { staffId: maria.id, pin: 'MS1985' })
    assert.equal(firstEntry.ok, false)
    if (!firstEntry.ok) assert.equal(firstEntry.reason, 'must_change')

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await enterKiosk(deviceCode, { staffId: maria2.id, pin: 'ZZ0000' })
      assert.equal(wrong.ok, false)
    }
    const locked = await enterKiosk(deviceCode, { staffId: maria2.id, pin: 'MS1985' })
    assert.equal(locked.ok, false)
    if (!locked.ok) assert.equal(locked.reason, 'locked')
    await pool.query(
      `UPDATE staff SET pda_pin_fails = 0, pda_pin_locked_until = NULL WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, maria2.id],
    )
    const chosen = await enterKiosk(deviceCode, {
      staffId: maria2.id,
      pin: 'ms1985',
      newPin: '1357',
      confirm: '1357',
    })
    assert.equal(chosen.ok, true)
    if (chosen.ok) assert.equal((await readSession(chosen.token)).area, 'pda')
    const defaultAgain = await enterKiosk(deviceCode, { staffId: maria2.id, pin: 'MS1985' })
    assert.equal(defaultAgain.ok, false)
    const ownPin = await enterKiosk(deviceCode, { staffId: maria2.id, pin: '1357' })
    assert.equal(ownPin.ok, true)

    // Repor PIN por defeito volta a obrigar à troca.
    await resetStaffPdaPin(manager.token, { staffId: maria2.id })
    const resetEntry = await enterKiosk(deviceCode, { staffId: maria2.id, pin: 'MS1985' })
    assert.equal(resetEntry.ok, false)
    if (!resetEntry.ok) assert.equal(resetEntry.reason, 'must_change')

    // 6) Sem data de nascimento: PIN por definir, sem partir; com data, gera.
    const noBirth = await hire(manager.token, {
      fullName: `Sem Nascimento ${probe}`,
      birthDate: '',
      username: `sem.nascimento.${probe}`,
    })
    const sem = noBirth.staff.find((person) => person.fullName === `Sem Nascimento ${probe}`)!
    staffIds.push(sem.id)
    assert.equal(sem.pinState, 'por_definir')
    assert.ok(noBirth.issuedAccess)
    const missing = await enterKiosk(deviceCode, { staffId: sem.id, pin: '1234' })
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.reason, 'missing')
    await assert.rejects(() => resetStaffPdaPin(manager.token, { staffId: sem.id }), rejected(400))
    const withBirth = await saveStaff(manager.token, {
      id: sem.id,
      roleId: AAD_ROLE,
      badgeCode: sem.badgeCode,
      fullName: sem.fullName,
      taxId: '',
      socialSecurityId: '',
      phone: '',
      email: '',
      jobTitle: 'Cuidadora',
      contractType: 'sem_termo',
      hiredOn: '2027-01-02',
      defaultShift: 'M',
      dailyShiftMinutes: 480,
      vacationLeft: 22,
      vacationPrevious: 0,
      baseSalaryCents: null,
      username: sem.username ?? '',
      birthDate: '1992-06-07',
    })
    const semAfter = withBirth.staff.find((person) => person.id === sem.id)!
    assert.equal(semAfter.pinState, 'por_defeito')
    assert.equal(withBirth.issuedAccess, null)

    // Áreas na ficha: só página pessoal não entra no trabalho.
    const personalOnly = await hire(manager.token, {
      fullName: `Só Pessoal ${probe}`,
      username: `so.pessoal.${probe}`,
      workAccess: false,
      personalAccess: true,
    })
    const soPessoal = personalOnly.staff.find((person) => person.fullName === `Só Pessoal ${probe}`)!
    staffIds.push(soPessoal.id)
    assert.equal(soPessoal.workAccess, false)
    assert.equal(soPessoal.personalAccess, true)
    await assert.rejects(
      () => authenticate(`so.pessoal.${probe}`, personalOnly.issuedAccess!.temporaryPassword, 'work'),
      rejected(403),
    )
    const personalEntry = await authenticate(
      `so.pessoal.${probe}`,
      personalOnly.issuedAccess!.temporaryPassword,
      'personal',
    )
    assert.equal(personalEntry.mustChangePassword, true)
  } finally {
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND entity_id = ANY($2::uuid[])`, [
        FACILITY_ID,
        staffIds,
      ])
      await pool.query(`DELETE FROM staff_sessions WHERE staff_id = ANY($1::uuid[])`, [staffIds])
      await pool.query(`DELETE FROM staff_logins WHERE staff_id = ANY($1::uuid[])`, [staffIds])
      await pool.query(`DELETE FROM staff WHERE id = ANY($1::uuid[])`, [staffIds])
    }
    await pool.query(`DELETE FROM kiosk_devices WHERE facility_id = $1 AND label = $2`, [
      FACILITY_ID,
      `Quiosque acesso ${probe}`,
    ])
    if (managerRole) await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, managerRole])
  }
})
