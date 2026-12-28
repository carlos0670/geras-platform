import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { readClinicalReference } from '../../src/modules/gestao/service.ts'
import { readClinicalSettings } from '../../src/modules/gestao/service.ts'
import { celsiusToTenths, formatCelsius } from '../../src/modules/clinica/routes/display-units.ts'
import {
  addIsoDays,
  assertNoteTransition,
  assertSingleFinancialResponsible,
  assertVacancy,
  findCriticalKeyword,
  shiftBounds,
  vitalFindings,
} from '../../src/modules/clinica/rules.ts'
import {
  administerMed,
  approveHandover,
  listResidents,
  listResidentsForTenant,
  prepareHandover,
  prescribeMed,
  publishClinicalNote,
  readResidentFileForTenant,
  recordFieldCareForTenant,
  recordVitals,
  removeMed,
  saveClinicalNote,
  saveResident,
  setResidentWatch,
  signClinicalNote,
  validateClinicalNote,
} from '../../src/modules/clinica/service.ts'
import { firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const OTHER_ID = '00000000-0000-4000-8000-0000000000c1'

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

test('ADR-0003: clínica valida permissão, tenant e fronteira antes da escrita', () => {
  const service = ['service', 'service-comum', 'service-utentes', 'service-enfermaria', 'service-alertas-turno'].map((name) => source(`src/modules/clinica/${name}.ts`)).join('\n')
  const repo = source('src/modules/clinica/repo.ts')
  const reference = sliceFn(source('src/modules/gestao/service-referencias.ts'), 'readClinicalReference')
  assert.equal(reference.includes('requirePermission'), false)
  assert.equal(reference.includes('config.'), false)
  assert.match(reference, /requireFacilityId/)
  assert.match(service, /readClinicalReference/)
  assert.equal(service.includes('readClinicalSettings'), false)
  assert.equal(service.includes('readSpaces'), false)
  assert.equal(/gestao\/repo/.test(service), false)
  for (const name of ['saveResident', 'recordVitals', 'approveHandover', 'removeMed']) {
    const body = sliceFn(service, name)
    assert.ok(body.indexOf('await authorize') < body.indexOf('withTransaction'), name)
    assert.ok(body.indexOf('withTransaction') < body.indexOf('writeAudit'), name)
  }
  const meds = source('src/modules/clinica/service-enfermaria.ts').slice(source('src/modules/clinica/service-enfermaria.ts').indexOf('async function medEvent'))
  assert.ok(meds.indexOf('await authorize') < meds.indexOf('withTransaction'))
  assert.equal(/role\s*===|job_function\s*===/.test(service), false)
  assert.equal(/role\s*===|job_function\s*===/.test(repo), false)
  for (const table of ['rooms', 'resident_types', 'facility_settings', 'floors', 'floor_types', 'room_types', 'pricing_matrix', 'staff']) {
    assert.equal(new RegExp(`\\b${table}\\b`).test(repo), false, table)
  }
  assert.match(repo, /facility_id = \$1/)
  assert.match(repo, /INSERT INTO med_history/)
  assert.match(repo, /DELETE FROM meds/)
  assert.equal(repo.includes('DELETE FROM med_history'), false)
  assert.equal(repo.includes('DELETE FROM residents'), false)
  assert.equal(repo.includes('DELETE FROM clinical_notes'), false)
  assert.equal(/parseFloat|Number\.parseFloat/.test(service + repo), false)

  const nursing = source('src/modules/clinica/routes/NursingPanel.tsx')
  assert.match(nursing, /celsiusToTenths/)
  assert.match(nursing, /formatCelsius/)
  assert.match(nursing, /Temperatura/)
  assert.match(nursing, /37,8/)
  assert.match(nursing, /Ronda de medicação/)
  assert.match(nursing, /Motivo desta linha/)
  assert.match(nursing, /Glicemia \(mg\/dL\)/)
  assert.match(source('src/modules/clinica/routes/AlertsPanel.tsx'), /Responsável/)
  assert.match(source('db/migrations/0004_alert_owner.sql'), /assigned_to/)
  assert.equal(nursing.includes('décimos'), false)
  assert.equal(nursing.includes('parseFloat'), false)
  assert.equal(nursing.includes('clinica.'), false)
  for (const file of ['ResidentsPanel.tsx', 'NursingPanel.tsx', 'AlertsPanel.tsx', 'HandoverPanel.tsx']) {
    const panel = source(`src/modules/clinica/routes/${file}`)
    assert.match(panel, /<Notice/)
    assert.equal(/role\s*===|job_function\s*===/.test(panel), false)
  }
  const residents = source('src/modules/clinica/routes/ResidentsPanel.tsx')
  assert.match(residents, /DataTable/)
  assert.match(residents, /StatusBadge/)
  assert.match(residents, /<Sheet/)
  assert.match(residents, /<Btn/)
  assert.match(source('src/routes/clinica.tsx'), /ClinicaPage/)
  assert.match(source('src/ui/nav.ts'), /to: '\/clinica'[\s\S]*routed: true/)
  assert.match(source('src/routes/login.tsx'), /firstAccessiblePath/)
  assert.equal(firstAccessiblePath(['clinica.resident.view', 'config.facility.manage']), '/clinica')
  assert.equal(firstAccessiblePath(['config.facility.manage']), '/configuracao')
  assert.equal(firstAccessiblePath(['maintenance.order.create']), '/estrutura')
  assert.equal(celsiusToTenths('37,8'), 378)
  assert.equal(celsiusToTenths('37,8 °C'), 378)
  assert.equal(celsiusToTenths('37.8'), null)
  assert.equal(formatCelsius(385), '38,5')
  assert.equal(findCriticalKeyword('Queda no quarto'), 'queda')
  assert.equal(findCriticalKeyword('convulsão'), 'convulsão')
  assert.deepEqual(
    vitalFindings({ sys: 160, dia: 110, glucose: 69, tempTenths: 378 }, {
      sysHigh: 160,
      sysLow: 90,
      diaHigh: 110,
      glucoseHigh: 180,
      glucoseLow: 70,
      tempHighTenths: 378,
    }),
    ['tensão sistólica', 'tensão diastólica', 'glicemia', 'temperatura'],
  )
  assert.equal(vitalFindings({ sys: 90, dia: 109, glucose: 70, tempTenths: 377 }, {
    sysHigh: 160,
    sysLow: 90,
    diaHigh: 110,
    glucoseHigh: 180,
    glucoseLow: 70,
    tempHighTenths: 378,
  }).length, 0)
  assert.equal(assertNoteTransition('formal', 'rascunho', 'sign'), 'assinada')
  assert.equal(assertNoteTransition('formal', 'assinada', 'validate'), 'validada')
  assert.equal(assertNoteTransition('simplificado', 'rascunho', 'publish'), 'publicada')
  assert.throws(() => assertNoteTransition('formal', 'rascunho', 'publish'), rejected(400))
  assert.throws(() => assertSingleFinancialResponsible([true, true]), rejected(400))
  assert.doesNotThrow(() => assertSingleFinancialResponsible([true]))
  assert.throws(() => assertVacancy(1, 1), rejected(400))
  assert.equal(shiftBounds('2026-12-05', 'M').start.toISOString(), '2026-12-05T07:00:00.000Z')
  assert.equal(shiftBounds('2026-07-05', 'M').start.toISOString(), '2026-07-05T06:00:00.000Z')
  assert.equal(shiftBounds('2026-12-05', 'N').end.toISOString(), '2026-12-06T07:00:00.000Z')
  assert.equal(addIsoDays('2026-12-31', 1), '2027-01-01')
})

after(async () => {
  await closePool()
})

test('ADR-0002: a enfermaria lê a gestão pelo contexto e isola o lar', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const ids = {
    nurseRole: '',
    writerRole: '',
    viewerRole: '',
    nurse: '',
    writer: '',
    viewer: '',
    floorType: '',
    serviceType: '',
    floor: '',
    serviceFloor: '',
    roomType: '',
    room: '',
    serviceRoom: '',
    residentType: '',
    inactiveType: '',
  }
  const residentIds: string[] = []

  const original = await pool.query<{ mode: string; temp: number }>(
    `SELECT clinical_note_mode AS mode, vital_temp_high_tenths AS temp FROM facility_settings WHERE facility_id = $1`,
    [FACILITY_ID],
  )

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name) VALUES ($1, 'Outro Lar Clinica')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    const foreign = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, full_name) VALUES ($1, $2) RETURNING id`,
      [OTHER_ID, `Alheio ${probe}`],
    )

    const floorType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name, allows_residents) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Alojamento ${probe}`],
    )
    ids.floorType = floorType.rows[0]!.id
    const serviceType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name, allows_residents) VALUES ($1, $2, FALSE) RETURNING id`,
      [FACILITY_ID, `Servico ${probe}`],
    )
    ids.serviceType = serviceType.rows[0]!.id
    const floor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, $4) RETURNING id`,
      [FACILITY_ID, ids.floorType, `P${probe}`, `Piso ${probe}`],
    )
    ids.floor = floor.rows[0]!.id
    const serviceFloor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, $4) RETURNING id`,
      [FACILITY_ID, ids.serviceType, `S${probe}`, `Servico ${probe}`],
    )
    ids.serviceFloor = serviceFloor.rows[0]!.id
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
    const serviceRoom = await pool.query<{ id: string }>(
      `INSERT INTO rooms (facility_id, floor_id, room_type_id, code, capacity, status) VALUES ($1, $2, $3, $4, 0, 'disponivel') RETURNING id`,
      [FACILITY_ID, ids.serviceFloor, ids.roomType, `Z${probe}`],
    )
    ids.serviceRoom = serviceRoom.rows[0]!.id
    const residentType = await pool.query<{ id: string }>(
      `INSERT INTO resident_types (facility_id, name, active) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Dependente ${probe}`],
    )
    ids.residentType = residentType.rows[0]!.id
    const inactiveType = await pool.query<{ id: string }>(
      `INSERT INTO resident_types (facility_id, name, active) VALUES ($1, $2, FALSE) RETURNING id`,
      [FACILITY_ID, `Inativo ${probe}`],
    )
    ids.inactiveType = inactiveType.rows[0]!.id

    const insertRole = async (code: string, name: string, permissions: string[]) => {
      const role = await pool.query<{ id: string }>(
        `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, $3, FALSE) RETURNING id`,
        [FACILITY_ID, code, name],
      )
      const roleId = role.rows[0]!.id
      for (const permission of permissions) {
        await pool.query(
          `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
          [FACILITY_ID, roleId, permission],
        )
      }
      return roleId
    }
    ids.nurseRole = await insertRole(`enf_${probe}`, 'Enfermagem prova', [
      'clinica.resident.view',
      'clinica.resident.watch',
      'clinica.nursing.view',
      'clinica.meds.write',
      'clinica.vitals.write',
      'clinica.note.write',
      'clinica.note.sign',
      'clinica.alert.view',
      'clinica.alert.resolve',
      'clinica.handover.write',
    ])
    ids.writerRole = await insertRole(`esc_${probe}`, 'Escrita prova', ['clinica.resident.view', 'clinica.resident.write'])
    ids.viewerRole = await insertRole(`ver_${probe}`, 'Leitura prova', ['clinica.resident.view'])
    const insertStaff = async (roleId: string, badge: string, name: string) => {
      const staff = await pool.query<{ id: string }>(
        `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
        [FACILITY_ID, roleId, badge, name],
      )
      return staff.rows[0]!.id
    }
    ids.nurse = await insertStaff(ids.nurseRole, `ENF-${probe}`, 'Enfermeira prova')
    ids.writer = await insertStaff(ids.writerRole, `ESC-${probe}`, 'Admissao prova')
    ids.viewer = await insertStaff(ids.viewerRole, `VER-${probe}`, 'Leitura prova')

    const nurse = await createSession({ facilityId: FACILITY_ID, staffId: ids.nurse, area: 'work' })
    const writer = await createSession({ facilityId: FACILITY_ID, staffId: ids.writer, area: 'work' })
    const viewer = await createSession({ facilityId: FACILITY_ID, staffId: ids.viewer, area: 'work' })
    const personal = await createSession({ facilityId: FACILITY_ID, staffId: ids.nurse, area: 'personal' })
    const admin = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })

    const reference = await readClinicalReference({ facilityId: FACILITY_ID })
    assert.equal(reference.clinicalNoteMode, original.rows[0]!.mode)
    assert.ok(reference.rooms.some((room) => room.id === ids.room && room.allowsResidents))
    assert.ok(reference.residentTypes.some((type) => type.id === ids.residentType && type.active))
    await assert.rejects(() => readClinicalSettings(nurse.token), rejected(403))
    await assert.rejects(() => listResidents(null), rejected(401))
    await assert.rejects(() => listResidents(personal.token), rejected(403))
    await assert.rejects(() => saveResident(nurse.token, {}), rejected(403))
    await assert.rejects(() => recordVitals(viewer.token, {}), rejected(403))

    const base = {
      id: null,
      fullName: `Utente ${probe}`,
      title: 'Sr.',
      birthDate: '1940-01-02',
      taxId: '123456789',
      healthNumber: '111222333',
      idDocument: 'CC123',
      admittedOn: '2026-12-01',
      status: 'ativo' as const,
      dischargedOn: '',
      roomId: ids.room,
      residentTypeId: ids.residentType,
      notes: '',
      families: [
        {
          id: null,
          fullName: `Filha ${probe}`,
          relation: 'filha',
          phone: '910000000',
          email: '',
          taxId: '',
          billingAddress: '',
          financialResponsible: true,
        },
      ],
    }
    await assert.rejects(
      () => saveResident(writer.token, { ...base, fullName: `Recusado ${probe}`, roomId: ids.serviceRoom }),
      rejected(400),
    )
    await assert.rejects(
      () =>
        saveResident(writer.token, {
          ...base,
          fullName: `Duplo ${probe}`,
          families: [
            base.families[0]!,
            { ...base.families[0]!, fullName: `Filho ${probe}`, relation: 'filho', financialResponsible: true },
          ],
        }),
      rejected(400),
    )
    await assert.rejects(
      () => saveResident(writer.token, { ...base, fullName: `Tipo ${probe}`, residentTypeId: ids.inactiveType }),
      rejected(400),
    )
    const absent = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM residents WHERE facility_id = $1 AND full_name LIKE $2`,
      [FACILITY_ID, `%${probe}`],
    )
    assert.equal(absent.rows[0]!.n, '0')

    const saved = await saveResident(writer.token, base)
    const resident = saved.residents.find((item) => item.fullName === base.fullName)
    assert.ok(resident)
    residentIds.push(resident.id)
    assert.equal(resident.financialResponsible, `Filha ${probe}`)
    assert.equal(resident.roomLabel.includes(`Q${probe}`), true)
    assert.equal(resident.families.length, 1)
    const listed = await listResidentsForTenant({ facilityId: FACILITY_ID })
    assert.equal(listed.residents.some((item) => item.fullName === `Alheio ${probe}`), false)
    const foreignFile = await readResidentFileForTenant({ facilityId: OTHER_ID }, resident.id)
    assert.equal(foreignFile, null)
    const ownForeign = await readResidentFileForTenant({ facilityId: OTHER_ID }, foreign.rows[0]!.id)
    assert.equal(ownForeign?.fullName, `Alheio ${probe}`)

    await assert.rejects(
      () =>
        saveResident(writer.token, {
          ...base,
          fullName: `Segundo ${probe}`,
        }),
      rejected(400),
    )
    const stillOne = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM residents WHERE facility_id = $1 AND room_id = $2 AND status = 'ativo'`,
      [FACILITY_ID, ids.room],
    )
    assert.equal(stillOne.rows[0]!.n, '1')

    const watched = await setResidentWatch(nurse.token, { residentId: resident.id, watch: true })
    assert.equal(watched.residents.find((item) => item.id === resident.id)?.watch, true)

    await pool.query(`UPDATE facility_settings SET vital_temp_high_tenths = 360 WHERE facility_id = $1`, [FACILITY_ID])
    await recordVitals(nurse.token, {
      residentId: resident.id,
      sys: 120,
      dia: 70,
      glucose: 90,
      tempTenths: 365,
      note: '',
    })
    const warm = await pool.query<{ level: string; title: string }>(
      `SELECT level, title FROM alerts WHERE facility_id = $1 AND resident_id = $2 AND title = 'Sinais vitais fora do limiar'`,
      [FACILITY_ID, resident.id],
    )
    assert.equal(warm.rows.length, 1)
    assert.equal(warm.rows[0]!.level, 'prioridade')
    const stored = await pool.query<{ payload: { tempTenths?: number } }>(
      `SELECT payload_json AS payload FROM care_events WHERE facility_id = $1 AND resident_id = $2 AND kind = 'vitais'`,
      [FACILITY_ID, resident.id],
    )
    assert.equal(stored.rows[0]!.payload.tempTenths, 365)
    await pool.query(`UPDATE facility_settings SET vital_temp_high_tenths = $2 WHERE facility_id = $1`, [
      FACILITY_ID,
      original.rows[0]!.temp,
    ])

    await recordVitals(nurse.token, {
      residentId: resident.id,
      sys: 120,
      dia: 70,
      glucose: 90,
      tempTenths: 366,
      note: 'Queda no corredor',
    })
    const critical = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM alerts WHERE facility_id = $1 AND resident_id = $2 AND level = 'critico' AND title = 'queda'`,
      [FACILITY_ID, resident.id],
    )
    assert.equal(critical.rows[0]!.n, '1')
    await assert.rejects(
      () => recordVitals(nurse.token, { residentId: resident.id, sys: null, dia: null, glucose: null, tempTenths: 37.8, note: '' }),
      rejected(400),
    )

    const meds = await prescribeMed(nurse.token, { residentId: resident.id, name: `Paracetamol ${probe}`, dose: '1 g', dueTime: '08:00', sos: false })
    const med = meds.meds.find((item) => item.name === `Paracetamol ${probe}`)
    assert.ok(med)
    assert.equal(med.status, 'aprazado')
    await administerMed(nurse.token, { medId: med.id, reason: '' })
    const given = await pool.query<{ status: string; events: string }>(
      `SELECT m.status, (SELECT count(*)::text FROM care_events c WHERE c.facility_id = m.facility_id AND c.resident_id = m.resident_id AND c.kind = 'medicacao') AS events
       FROM meds m WHERE m.facility_id = $1 AND m.id = $2`,
      [FACILITY_ID, med.id],
    )
    assert.equal(given.rows[0]!.status, 'administrado')
    assert.equal(given.rows[0]!.events, '1')
    await assert.rejects(() => administerMed(nurse.token, { medId: med.id, reason: '' }), rejected(400))
    await removeMed(nurse.token, { medId: med.id, reason: 'alta terapêutica' })
    const history = await pool.query<{ meds: string; past: string }>(
      `SELECT (SELECT count(*)::text FROM meds WHERE facility_id = $1 AND id = $2) AS meds,
              (SELECT count(*)::text FROM med_history WHERE facility_id = $1 AND resident_id = $3 AND name = $4) AS past`,
      [FACILITY_ID, med.id, resident.id, `Paracetamol ${probe}`],
    )
    assert.equal(history.rows[0]!.meds, '0')
    assert.equal(history.rows[0]!.past, '1')

    const drafted = await saveClinicalNote(nurse.token, {
      id: null,
      residentId: resident.id,
      subjective: 'Dor',
      objective: 'Calmo',
      assessment: 'Estável',
      plan: 'Vigiar',
    })
    const note = drafted.notes.find((item) => item.residentId === resident.id && item.status === 'rascunho')
    assert.ok(note)
    await assert.rejects(() => publishClinicalNote(nurse.token, { noteId: note.id }), rejected(400))
    await signClinicalNote(nurse.token, { noteId: note.id })
    await assert.rejects(
      () =>
        saveClinicalNote(nurse.token, {
          id: note.id,
          residentId: resident.id,
          subjective: 'Alterada',
          objective: 'Calmo',
          assessment: 'Estável',
          plan: 'Vigiar',
        }),
      rejected(400),
    )
    await assert.rejects(() => validateClinicalNote(nurse.token, { noteId: note.id }), rejected(403))
    await validateClinicalNote(admin.token, { noteId: note.id })
    const validated = await pool.query<{ status: string }>(
      `SELECT status FROM clinical_notes WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, note.id],
    )
    assert.equal(validated.rows[0]!.status, 'validada')

    await pool.query(`UPDATE facility_settings SET clinical_note_mode = 'simplificado' WHERE facility_id = $1`, [FACILITY_ID])
    const simple = await saveClinicalNote(nurse.token, {
      id: null,
      residentId: resident.id,
      subjective: 'Apetite',
      objective: '',
      assessment: '',
      plan: '',
    })
    const simpleNote = simple.notes.find((item) => item.subjective === 'Apetite')
    assert.ok(simpleNote)
    await publishClinicalNote(nurse.token, { noteId: simpleNote.id })
    await assert.rejects(() => signClinicalNote(nurse.token, { noteId: simpleNote.id }), rejected(400))
    const published = await pool.query<{ status: string }>(
      `SELECT status FROM clinical_notes WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, simpleNote.id],
    )
    assert.equal(published.rows[0]!.status, 'publicada')
    await pool.query(`UPDATE facility_settings SET clinical_note_mode = $2 WHERE facility_id = $1`, [
      FACILITY_ID,
      original.rows[0]!.mode,
    ])

    const clientEventUuid = randomUUID()
    const first = await recordFieldCareForTenant(
      { facilityId: FACILITY_ID, staffId: ids.nurse },
      {
        residentId: resident.id,
        source: 'pda',
        kind: 'ocorrencia',
        summary: 'queda junto à cama',
        clientEventUuid,
        occurredAt: new Date().toISOString(),
      },
    )
    const second = await recordFieldCareForTenant(
      { facilityId: FACILITY_ID, staffId: ids.nurse },
      {
        residentId: resident.id,
        source: 'pda',
        kind: 'ocorrencia',
        summary: 'queda junto à cama',
        clientEventUuid,
        occurredAt: new Date().toISOString(),
      },
    )
    assert.equal(second.duplicate, true)
    assert.equal(second.eventId, first.eventId)
    const copies = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM care_events WHERE facility_id = $1 AND client_event_uuid = $2`,
      [FACILITY_ID, clientEventUuid],
    )
    assert.equal(copies.rows[0]!.n, '1')

    const { currentShift } = await import('../../src/modules/clinica/rules.ts')
    const shift = currentShift(new Date())
    await pool.query(`DELETE FROM handovers WHERE facility_id = $1 AND shift_date = $2::date AND shift_code = $3`, [
      FACILITY_ID,
      shift.shiftDate,
      shift.shiftCode,
    ])
    const draft = await prepareHandover(nurse.token, shift)
    assert.equal(draft.status, 'rascunho')
    assert.match(draft.body, new RegExp(base.fullName))
    const approved = await approveHandover(nurse.token, { ...shift, body: draft.body })
    assert.equal(approved.status, 'aprovado')
    await assert.rejects(() => approveHandover(nurse.token, { ...shift, body: draft.body }), rejected(400))
    const again = await prepareHandover(nurse.token, shift)
    assert.equal(again.status, 'aprovado')
  } finally {
    await pool.query(`UPDATE facility_settings SET clinical_note_mode = $2, vital_temp_high_tenths = $3 WHERE facility_id = $1`, [
      FACILITY_ID,
      original.rows[0]?.mode ?? 'formal',
      original.rows[0]?.temp ?? 378,
    ])
    if (residentIds.length > 0) {
      await pool.query(`DELETE FROM clinical_note_addenda WHERE facility_id = $1 AND note_id IN (SELECT id FROM clinical_notes WHERE facility_id = $1 AND resident_id = ANY($2::uuid[]))`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM clinical_notes WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM alerts WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM care_events WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM med_history WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM meds WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM families WHERE facility_id = $1 AND resident_id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
      await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, residentIds])
    }
    await pool.query(`DELETE FROM handovers WHERE facility_id = $1 AND created_at > now() - interval '2 hours'`, [FACILITY_ID])
    const staffIds = [ids.nurse, ids.writer, ids.viewer].filter(Boolean)
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [ids.nurseRole, ids.writerRole, ids.viewerRole].filter(Boolean)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    const roomIds = [ids.room, ids.serviceRoom].filter(Boolean)
    if (roomIds.length > 0) await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roomIds])
    const floorIds = [ids.floor, ids.serviceFloor].filter(Boolean)
    if (floorIds.length > 0) await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, floorIds])
    const floorTypeIds = [ids.floorType, ids.serviceType].filter(Boolean)
    if (floorTypeIds.length > 0) {
      await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, floorTypeIds])
    }
    if (ids.roomType) await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.roomType])
    const typeIds = [ids.residentType, ids.inactiveType].filter(Boolean)
    if (typeIds.length > 0) {
      await pool.query(`DELETE FROM resident_types WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, typeIds])
    }
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})
