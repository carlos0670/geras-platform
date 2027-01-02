import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession, readSession } from '../../src/core/auth/session-middleware.ts'
import { hashToken } from '../../src/core/auth/token.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { celsiusToTenths, formatCelsius } from '../../src/modules/pda/routes/display-units.ts'
import { assertCaregiverSelected } from '../../src/modules/pda/rules.ts'
import {
  askPersonalVacation,
  enterKiosk,
  readFieldBoard,
  readKioskBoard,
  readPersonalDesk,
  recordFieldEvent,
  reportFieldFault,
  savePersonalPin,
} from '../../src/modules/pda/service.ts'
import { nextPdaPinLock } from '../../src/modules/rh/rules.ts'
import { APP_NAV, firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const OTHER_ID = '00000000-0000-4000-8000-0000000000d6'
const AAD_ROLE = '00000000-0000-4000-8000-000000000013'
const DESK_ROLE = '00000000-0000-4000-8000-000000000014'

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

test('ADR-0006: o quiosque escolhe o cuidador, não rouba o login e não lê SQL alheio', () => {
  const service = source('src/modules/pda/service.ts')
  const repo = source('src/modules/pda/repo.ts')
  const nav = source('src/ui/nav.ts')
  const login = source('src/routes/login.tsx')
  assert.match(service, /from '\.\.\/clinica\/service\.ts'/)
  assert.match(service, /from '\.\.\/estrutura\/service\.ts'/)
  assert.match(service, /from '\.\.\/rh\/service\.ts'/)
  assert.match(service, /from '\.\.\/gestao\/service\.ts'/)
  assert.match(service, /recordFieldCareForTenant/)
  assert.match(service, /openOrderForTenant/)
  assert.match(service, /listPdaCaregivers/)
  assert.match(service, /checkPdaPin/)
  assert.match(service, /readAuthorizedKiosk/)
  assert.equal(/clinica\/repo|estrutura\/repo|rh\/repo|gestao\/repo/.test(service), false)
  assert.equal(service.includes('readSpaces'), false)
  assert.equal(service.includes('readRhConfig'), false)
  assert.equal(service.includes('readClinicalSettings'), false)
  assert.equal(service.includes('readDevices('), false)
  assert.equal(/role\s*===|job_function\s*===/.test(service + repo), false)
  assert.equal(/\bFROM\b|\bINTO\b|\bUPDATE\b/.test(repo), false)
  assert.equal(service.includes('pda_pin'), false)
  const enter = sliceFn(service, 'enterKiosk')
  assert.ok(enter.indexOf('assertCaregiverSelected') < enter.indexOf('checkPdaPin'))
  const care = sliceFn(service, 'recordFieldEvent')
  assert.ok(care.indexOf('await authorizeField') < care.indexOf('recordFieldCareForTenant'))
  const fault = sliceFn(service, 'reportFieldFault')
  assert.ok(fault.indexOf('await authorizeField') < fault.indexOf('openOrderForTenant'))
  const pin = sliceFn(source('src/modules/rh/service.ts'), 'checkPdaPin')
  assert.match(pin, /id = \$2|lockPin/)
  assert.ok(pin.indexOf('withTransaction') < pin.indexOf('writeAudit'))
  // Página pessoal é sessão separada: não é item do menu de trabalho.
  assert.equal(nav.includes("to: '/pessoal'"), false)
  assert.equal(nav.includes("'/pda-kiosk'"), false)
  assert.equal(nav.includes("to: '/pda'"), false)
  assert.equal(APP_NAV.some((item) => item.label === 'Página Pessoal'), false)
  assert.match(login, /firstAccessiblePath/)
  assert.match(login, /to="\/pda-kiosk"/)
  assert.equal(login.includes("redirect({ to: '/pda"), false)
  assert.equal(firstAccessiblePath(['rececao.portaria.manage']), '/rececao')
  assert.equal(firstAccessiblePath(['pda.record.create', 'rececao.portaria.manage']), '/rececao')
  assert.equal(firstAccessiblePath(['clinica.resident.view', 'pda.record.create']), '/clinica')
  assert.equal(firstAccessiblePath(['maintenance.order.create']), '/estrutura')
  assert.throws(() => assertCaregiverSelected(''), rejected(400))
  assert.equal(nextPdaPinLock(4), null)
  const locked = nextPdaPinLock(5, new Date('2026-12-05T12:00:00Z'))
  assert.equal(locked?.toISOString(), '2026-12-05T12:15:00.000Z')
  assert.equal(celsiusToTenths('37,2'), 372)
  assert.equal(formatCelsius(372), '37,2 °C')
  for (const file of ['PdaKioskPage.tsx', 'PdaPage.tsx', 'PessoalPage.tsx']) {
    const page = source(`src/modules/pda/routes/${file}`)
    assert.match(page, /<Notice/)
    assert.match(page, /<Btn/)
    assert.equal(page.includes('pda.record'), false, file)
    assert.equal(page.includes('maintenance.order'), false, file)
    assert.equal(/role\s*===|job_function\s*===/.test(page), false, file)
    assert.equal(page.includes('parseFloat'), false, file)
  }
  assert.match(source('src/modules/pda/routes/PessoalPage.tsx'), /DataTable/)
  assert.match(source('src/modules/pda/routes/PessoalPage.tsx'), /<Sheet/)
  assert.match(source('src/modules/pda/routes/PessoalPage.tsx'), /StatusBadge/)
  assert.match(source('src/modules/pda/routes/PessoalPage.tsx'), /formatIsoDate/)
  assert.match(source('src/modules/pda/routes/PdaKioskPage.tsx'), /Escolha o cuidador/)
  assert.match(source('src/modules/pda/routes/PdaPage.tsx'), /Enviar o mesmo registo outra vez/)
  assert.match(source('src/routes/pda.tsx'), /PdaPage/)
  assert.match(source('src/routes/pessoal.tsx'), /PessoalPage/)
  assert.match(source('src/routes/pda-kiosk.tsx'), /PdaKioskPage/)
})

after(async () => {
  await closePool()
})

test('ADR-0006: o PIN bloqueia o colaborador, o relato não se duplica e a página pessoal é própria', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const deviceCode = `kiosk-${probe}-token-value`
  const ids = { caregiver: '', colleague: '', clerk: '', outsider: '', resident: '', floor: '', floorType: '', role: '' }

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar PDA')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem campo', FALSE) RETURNING id`,
      [FACILITY_ID, `sc${probe}`],
    )
    ids.role = role.rows[0]!.id
    const hired = '2026-01-06'
    const caregiver = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, $5::date) RETURNING id`,
      [FACILITY_ID, AAD_ROLE, `C${probe}`, `Cuidador ${probe}`, hired],
    )
    const colleague = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, $5::date) RETURNING id`,
      [FACILITY_ID, AAD_ROLE, `D${probe}`, `Colega ${probe}`, hired],
    )
    const clerk = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, $5::date) RETURNING id`,
      [FACILITY_ID, DESK_ROLE, `R${probe}`, `Secretaria ${probe}`, hired],
    )
    const outsider = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, $5::date) RETURNING id`,
      [OTHER_ID, ids.role, `X${probe}`, `Fora ${probe}`, hired],
    )
    ids.caregiver = caregiver.rows[0]!.id
    ids.colleague = colleague.rows[0]!.id
    ids.clerk = clerk.rows[0]!.id
    ids.outsider = outsider.rows[0]!.id
    await pool.query(
      `INSERT INTO kiosk_devices (facility_id, device_kind, label, token_hash, status) VALUES ($1, 'pda', $2, $3, 'authorized')`,
      [FACILITY_ID, `Quiosque ${probe}`, hashToken(deviceCode)],
    )
    await pool.query(
      `INSERT INTO kiosk_devices (facility_id, device_kind, label, token_hash, status) VALUES ($1, 'pda', $2, $3, 'pending')`,
      [FACILITY_ID, `Pendente ${probe}`, hashToken(`pending-${probe}-token-value`)],
    )
    const resident = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, full_name) VALUES ($1, $2) RETURNING id`,
      [FACILITY_ID, `Utente ${probe}`],
    )
    ids.resident = resident.rows[0]!.id
    const floorType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name) VALUES ($1, $2) RETURNING id`,
      [FACILITY_ID, `Alojamento ${probe}`],
    )
    ids.floorType = floorType.rows[0]!.id
    const floor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, $4) RETURNING id`,
      [FACILITY_ID, ids.floorType, `P${probe.slice(0, 4)}`, `Piso ${probe}`],
    )
    ids.floor = floor.rows[0]!.id

    const caregiverWork = await createSession({ facilityId: FACILITY_ID, staffId: ids.caregiver, area: 'personal' })
    const colleagueWork = await createSession({ facilityId: FACILITY_ID, staffId: ids.colleague, area: 'personal' })
    const clerkWork = await createSession({ facilityId: FACILITY_ID, staffId: ids.clerk, area: 'work' })
    const clerkPersonal = await createSession({ facilityId: FACILITY_ID, staffId: ids.clerk, area: 'personal' })
    await savePersonalPin(caregiverWork.token, { pin: '1234', confirm: '1234' })
    await savePersonalPin(colleagueWork.token, { pin: '4321', confirm: '4321' })
    const clerkDesk = await savePersonalPin(clerkPersonal.token, { pin: '2468', confirm: '2468' })
    assert.equal(clerkDesk.pinDefined, true)

    const board = await readKioskBoard(deviceCode)
    assert.equal(board.caregivers.some((row) => row.fullName === `Cuidador ${probe}` && row.badgeCode === `C${probe}`), true)
    assert.equal(board.caregivers.some((row) => row.fullName === `Fora ${probe}`), false)
    await assert.rejects(() => readKioskBoard(`pending-${probe}-token-value`), rejected(401))
    await assert.rejects(() => enterKiosk(deviceCode, { pin: '1234' }), rejected(400))

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const rejectedPin = await enterKiosk(deviceCode, { staffId: ids.caregiver, pin: '0000' })
      assert.equal(rejectedPin.ok, false)
      if (!rejectedPin.ok) assert.equal(rejectedPin.reason, 'rejected')
    }
    const locked = await enterKiosk(deviceCode, { staffId: ids.caregiver, pin: '0000' })
    assert.equal(locked.ok, false)
    if (!locked.ok) assert.equal(locked.reason, 'rejected')
    const stillLocked = await enterKiosk(deviceCode, { staffId: ids.caregiver, pin: '1234' })
    assert.equal(stillLocked.ok, false)
    if (!stillLocked.ok) assert.equal(stillLocked.reason, 'locked')
    const lockRow = await pool.query<{ fails: number; until: Date | null }>(
      `SELECT pda_pin_fails AS fails, pda_pin_locked_until AS until FROM staff WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, ids.caregiver],
    )
    assert.equal(Number(lockRow.rows[0]!.fails), 5)
    const until = lockRow.rows[0]!.until
    assert.ok(until)
    const minutes = (new Date(until!).getTime() - Date.now()) / 60_000
    assert.ok(minutes > 14 && minutes < 16)
    const colleagueStill = await pool.query<{ fails: number }>(
      `SELECT pda_pin_fails AS fails FROM staff WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, ids.colleague],
    )
    assert.equal(Number(colleagueStill.rows[0]!.fails), 0)
    const device = await pool.query<{ status: string }>(
      `SELECT status FROM kiosk_devices WHERE facility_id = $1 AND label = $2`,
      [FACILITY_ID, `Quiosque ${probe}`],
    )
    assert.equal(device.rows[0]!.status, 'authorized')

    const opened = await enterKiosk(deviceCode, { staffId: ids.colleague, pin: '4321' })
    assert.equal(opened.ok, true)
    if (!opened.ok) return
    const session = await readSession(opened.token)
    assert.equal(session.area, 'pda')
    assert.equal(session.facilityId, FACILITY_ID)
    assert.equal(session.staffId, ids.colleague)
    const ttl = (session.expiresAt.getTime() - Date.now()) / 60_000
    assert.ok(ttl > 4 && ttl < 6)
    await assert.rejects(() => enterKiosk(deviceCode, { staffId: ids.outsider, pin: '4321' }), rejected(400))

    const field = await readFieldBoard(opened.token)
    assert.equal(field.residents.some((row) => row.fullName === `Utente ${probe}`), true)
    assert.equal(field.floors.some((row) => row.label.includes(`Piso ${probe}`)), true)
    const clientEventUuid = randomUUID()
    const occurredAt = new Date().toISOString()
    const first = await recordFieldEvent(opened.token, {
      residentId: ids.resident,
      kind: 'ocorrencia',
      summary: `queda ${probe}`,
      clientEventUuid,
      occurredAt,
      tempTenths: 372,
    })
    const second = await recordFieldEvent(opened.token, {
      residentId: ids.resident,
      kind: 'ocorrencia',
      summary: `queda ${probe}`,
      clientEventUuid,
      occurredAt,
      tempTenths: 372,
    })
    assert.equal(first.duplicate, false)
    assert.equal(second.duplicate, true)
    const copies = await pool.query<{ n: string; source: string; tenths: number | null }>(
      `SELECT count(*)::text AS n, max(source) AS source,
              max((payload_json->>'tempTenths')::int) AS tenths
       FROM care_events
       WHERE facility_id = $1 AND client_event_uuid = $2`,
      [FACILITY_ID, clientEventUuid],
    )
    assert.equal(copies.rows[0]!.n, '1')
    assert.equal(copies.rows[0]!.source, 'pda_kiosk')
    assert.equal(Number(copies.rows[0]!.tenths), 372)
    await assert.rejects(
      () =>
        recordFieldEvent(clerkWork.token, {
          residentId: ids.resident,
          kind: 'nota',
          summary: `secretaria ${probe}`,
          clientEventUuid: randomUUID(),
          occurredAt,
          tempTenths: null,
        }),
      rejected(403),
    )

    await reportFieldFault(opened.token, {
      title: `Avaria ${probe}`,
      description: 'Torneira',
      priority: 'alta',
      floorId: ids.floor,
      roomId: null,
      equipmentId: null,
    })
    const orders = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM maintenance_orders WHERE facility_id = $1 AND title = $2 AND reported_by = $3`,
      [FACILITY_ID, `Avaria ${probe}`, ids.colleague],
    )
    assert.equal(orders.rows[0]!.n, '1')

    const vacation = await askPersonalVacation(clerkPersonal.token, { startsOn: '2027-06-07', endsOn: '2027-06-11' })
    assert.equal(vacation.vacations.some((row) => row.startsOn === '2027-06-07' && row.status === 'pedido'), true)
    const own = await readPersonalDesk(caregiverWork.token)
    assert.equal(own.vacations.some((row) => row.startsOn === '2027-06-07'), false)
    assert.equal(own.pinDefined, true)
    const clerkView = await readPersonalDesk(clerkPersonal.token)
    assert.equal(clerkView.vacations.some((row) => row.startsOn === '2027-06-07'), true)
    await assert.rejects(() => readPersonalDesk(null), rejected(401))
    await assert.rejects(() => recordFieldEvent(null, {}), rejected(401))
  } finally {
    const staffIds = [ids.caregiver, ids.colleague, ids.clerk, ids.outsider].filter(Boolean)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM alerts WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM care_events WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM maintenance_orders WHERE facility_id = $1 AND title = $2`, [FACILITY_ID, `Avaria ${probe}`])
      await pool.query(`DELETE FROM vacation_requests WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM audit_log WHERE facility_id = ANY($1::uuid[]) AND actor_staff_id = ANY($2::uuid[])`, [
        [FACILITY_ID, OTHER_ID],
        staffIds,
      ])
      await pool.query(`DELETE FROM staff_sessions WHERE staff_id = ANY($1::uuid[])`, [staffIds])
      await pool.query(`DELETE FROM staff_logins WHERE staff_id = ANY($1::uuid[])`, [staffIds])
      await pool.query(`DELETE FROM staff WHERE id = ANY($1::uuid[])`, [staffIds])
    }
    await pool.query(`DELETE FROM kiosk_devices WHERE facility_id = $1 AND label LIKE $2`, [FACILITY_ID, `%${probe}%`])
    if (ids.resident) await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.resident])
    if (ids.floor) await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floor])
    if (ids.floorType) await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floorType])
    if (ids.role) await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.role])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})
