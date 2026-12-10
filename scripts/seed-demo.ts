import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSession } from '../src/core/auth/session-middleware.ts'
import { consumePasswordLink, issueInitialPasswordLink } from '../src/core/auth/password-link.ts'
import { closePool, getPool, withTransaction } from '../src/core/db/index.ts'
import { saveResident } from '../src/modules/clinica/service.ts'
import { prescribeMed, prepareHandover, recordVitals, saveHandover } from '../src/modules/clinica/service.ts'
import { openOrder, saveEquipment } from '../src/modules/estrutura/service.ts'
import {
  approvePurchase,
  createPurchase,
  registerSupplierBill,
  saveCharge,
  saveContract,
  saveItem,
  saveSupplier,
  saveTemplate,
  submitPurchase,
  adjustStock,
  receiveResidentGoods,
} from '../src/modules/financeiro/service.ts'
import {
  readFacilityIdentity,
  registerDevice,
  saveExtra,
  saveFacilityIdentity,
  saveFloor,
  saveFloorType,
  savePrice,
  saveResidentType,
  saveRoom,
  saveRoomType,
  setDeviceStatus,
} from '../src/modules/gestao/service.ts'
import { approveVisit, openResidentGate, openStaffGate, registerWalkIn, requestVisit } from '../src/modules/rececao/service.ts'
import { confirmMissedShift, editScaleCell, proposeShiftSwap, publishScale, readAttendance, recordManualAttendance, requestVacation, saveStaff, setOwnPdaPin, submitOwnAbsence } from '../src/modules/rh/service.ts'
import { assertManualCell, daysBetween, eachDate, lisbonWallToUtc, todayLisbon, weekdayIndex } from '../src/modules/rh/rules.ts'
import type { CellCode } from '../src/modules/rh/schemas.ts'
import { createCoordinationTicketForTenant, createTicket, transitionTicket, updateSubtaskStatus } from '../src/modules/tickets/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const ROLES = {
  direcao: '00000000-0000-4000-8000-000000000011',
  enfermagem: '00000000-0000-4000-8000-000000000012',
  aad: '00000000-0000-4000-8000-000000000013',
  rececao: '00000000-0000-4000-8000-000000000014',
  financeiro: '00000000-0000-4000-8000-000000000015',
  manutencao: '00000000-0000-4000-8000-000000000016',
  chefia: '00000000-0000-4000-8000-000000000017',
} as const

const GIVEN = [
  'Alice', 'Ana', 'Beatriz', 'Carla', 'Daniela', 'Eva', 'Filipa', 'Glória', 'Helena', 'Inês',
  'Joana', 'Leonor', 'Marta', 'Nádia', 'Olívia', 'Patrícia', 'Rita', 'Sara', 'Teresa', 'Vera',
  'Bruno', 'Carlos', 'Duarte', 'Eduardo', 'Filipe', 'Gonçalo', 'Hélder', 'Ivo', 'João', 'Luís',
  'Miguel', 'Nuno', 'Óscar', 'Paulo', 'Rui', 'Simão', 'Tiago', 'Vasco', 'Xavier', 'André',
]
const SURNAMES = ['Almeida', 'Barbosa', 'Carvalho', 'Dias', 'Esteves', 'Fernandes', 'Gomes', 'Henriques']

if (process.env.APP_ENV === 'production') {
  console.error('APP_ENV=production; seed demo recusado')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const existingFacilities = await getPool().query<{ n: string }>('SELECT count(*)::text AS n FROM facilities')
if (Number(existingFacilities.rows[0]?.n) === 0) {
  const minSql = readFileSync(resolve(root, 'db/seed/0001_minimo.sql'), 'utf8')
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    await client.query(minSql)
    await client.query('COMMIT')
    console.log('seed mínimo aplicado automaticamente')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

const existing = await getPool().query<{ n: string }>(
  'SELECT count(*)::text AS n FROM residents WHERE facility_id = $1',
  [FACILITY_ID],
)
if (Number(existing.rows[0]?.n) > 0) {
  console.error('já existem utentes; seed demo recusado')
  process.exit(1)
}

function personName(index: number): string {
  const given = GIVEN[index % GIVEN.length] ?? 'Pessoa'
  const surname = SURNAMES[Math.floor(index / GIVEN.length) % SURNAMES.length] ?? 'Silva'
  return `${given} ${surname}`
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function nextWeekday(from: string, weekday: number): string {
  let cursor = from
  for (let step = 0; step < 21; step += 1) {
    cursor = addDays(cursor, 1)
    if (new Date(`${cursor}T00:00:00Z`).getUTCDay() === weekday) return cursor
  }
  return cursor
}

function codes(from: number, to: number): string[] {
  const list: string[] = []
  for (let code = from; code <= to; code += 1) list.push(String(code))
  return list
}

const session = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
const token = session.token

const identity = await readFacilityIdentity(token)
await saveFacilityIdentity(token, {
  name: 'Lar Pinheiro Manso',
  legalName: identity.legalName ?? '',
  taxId: identity.taxId ?? '514827361',
  address: identity.address ?? 'Rua do Pinhal 12',
  postalCode: identity.postalCode ?? '1200-001',
  city: identity.city ?? 'Lisboa',
  municipality: identity.municipality ?? 'Lisboa',
  phone: identity.phone ?? '212345678',
  email: identity.email ?? 'lar@pinheiromanso.example',
  invoiceSeriesPrefix: 'FT',
  launchOn: identity.launchOn ?? '2026-09-01',
  visitHoursStart: identity.visitHoursStart,
  visitHoursEnd: identity.visitHoursEnd,
  colors: identity.colors,
})

let spaces = await saveFloorType(token, { id: null, name: 'Enfermaria', allowsResidents: false })
const enfermaria = must(spaces.floorTypes, (row) => row.name === 'Enfermaria', 'tipo Enfermaria')
spaces = await saveFloorType(token, { id: null, name: 'Espaços comuns', allowsResidents: false })
const comuns = must(spaces.floorTypes, (row) => row.name === 'Espaços comuns', 'tipo Espaços comuns')
spaces = await saveFloorType(token, { id: null, name: 'Alojamento', allowsResidents: true })
const alojamento = must(spaces.floorTypes, (row) => row.name === 'Alojamento', 'tipo Alojamento')
for (const floor of [
  { code: '-1', name: 'Enfermaria', type: enfermaria.id, order: 0 },
  { code: '0', name: 'Espaços comuns', type: comuns.id, order: 1 },
  { code: '1', name: 'Piso 1', type: alojamento.id, order: 2 },
  { code: '2', name: 'Piso 2', type: alojamento.id, order: 3 },
  { code: '3', name: 'Piso 3', type: alojamento.id, order: 4 },
  { code: '4', name: 'Piso 4', type: alojamento.id, order: 5 },
]) {
  spaces = await saveFloor(token, { id: null, floorTypeId: floor.type, code: floor.code, name: floor.name, sortOrder: floor.order })
}
spaces = await saveRoomType(token, { id: null, name: 'Suíte', defaultCapacity: 1 })
spaces = await saveRoomType(token, { id: null, name: 'Individual', defaultCapacity: 1 })
spaces = await saveRoomType(token, { id: null, name: 'Duplo', defaultCapacity: 2 })
spaces = await saveRoomType(token, { id: null, name: 'Triplo', defaultCapacity: 3 })
const suiteType = must(spaces.roomTypes, (row) => row.name === 'Suíte', 'tipo Suíte')
const individualType = must(spaces.roomTypes, (row) => row.name === 'Individual', 'tipo Individual')
const doubleType = must(spaces.roomTypes, (row) => row.name === 'Duplo', 'tipo Duplo')
const tripleType = must(spaces.roomTypes, (row) => row.name === 'Triplo', 'tipo Triplo')

const floorId = (code: string) => must(spaces.floors, (row) => row.code === code, `piso ${code}`).id
spaces = await saveRoom(token, { id: null, floorId: floorId('-1'), roomTypeId: individualType.id, code: 'ENF', capacity: 0, status: 'disponivel', notes: '' })
spaces = await saveRoom(token, { id: null, floorId: floorId('0'), roomTypeId: individualType.id, code: 'SALA', capacity: 0, status: 'disponivel', notes: '' })

type RoomKind = 'suite' | 'individual' | 'duplo' | 'triplo'
const roomPlan: { floor: string; kind: RoomKind; codes: string[] }[] = [
  { floor: '1', kind: 'suite', codes: codes(101, 108) },
  { floor: '1', kind: 'individual', codes: codes(109, 116) },
  { floor: '2', kind: 'individual', codes: codes(201, 208) },
  { floor: '2', kind: 'duplo', codes: codes(209, 220) },
  { floor: '3', kind: 'duplo', codes: codes(301, 309) },
  { floor: '3', kind: 'triplo', codes: codes(310, 319) },
  { floor: '4', kind: 'duplo', codes: ['401'] },
  { floor: '4', kind: 'triplo', codes: codes(410, 417) },
]
const typeOf: Record<RoomKind, { id: string; capacity: number; cents: number }> = {
  suite: { id: suiteType.id, capacity: 1, cents: 140_000 },
  individual: { id: individualType.id, capacity: 1, cents: 130_000 },
  duplo: { id: doubleType.id, capacity: 2, cents: 110_000 },
  triplo: { id: tripleType.id, capacity: 3, cents: 100_000 },
}
for (const plan of roomPlan) {
  const type = typeOf[plan.kind]
  for (const code of plan.codes) {
    spaces = await saveRoom(token, {
      id: null,
      floorId: floorId(plan.floor),
      roomTypeId: type.id,
      code,
      capacity: type.capacity,
      status: 'disponivel',
      notes: '',
    })
  }
}

const pricing = await saveResidentType(token, { id: null, name: 'Acolhimento permanente', description: 'Estadia continua', active: true })
const residentType = must(pricing.residentTypes, (row) => row.name === 'Acolhimento permanente', 'tipo de utente')
for (const kind of ['suite', 'individual', 'duplo', 'triplo'] as const) {
  await savePrice(token, {
    id: null,
    roomTypeId: typeOf[kind].id,
    residentTypeId: residentType.id,
    monthlyCents: typeOf[kind].cents,
    taxRateBps: 0,
    exemptionReason: 'Apoio social',
  })
}

const beds: { roomId: string; cents: number }[] = []
for (const plan of roomPlan) {
  const type = typeOf[plan.kind]
  for (const code of plan.codes) {
    const room = must(spaces.rooms, (row) => row.code === code, `quarto ${code}`)
    const people = code === '310' ? 2 : code >= '411' && code <= '417' ? 0 : type.capacity
    for (let seat = 0; seat < people; seat += 1) beds.push({ roomId: room.id, cents: type.cents })
  }
}
if (beds.length !== 100) throw new Error(`a planta devia ter 100 camas e tem ${beds.length}`)

type Stay = 'permanente' | 'centro_dia' | 'fim_de_semana'
const residentPlan: { name: string; stay: Stay; roomId: string | null; cents: number }[] = beds.map((bed, index) => ({
  name: personName(index),
  stay: 'permanente',
  roomId: bed.roomId,
  cents: bed.cents,
}))
residentPlan.push(
  { name: 'Helena Nogueira', stay: 'centro_dia', roomId: null, cents: 45_000 },
  { name: 'Irene Queirós', stay: 'centro_dia', roomId: null, cents: 45_000 },
  { name: 'Júlio Ramalho', stay: 'fim_de_semana', roomId: null, cents: 25_000 },
)

console.log(`a admitir ${residentPlan.length} utentes`)
const residentIds = new Map<string, string>()
const familyIds = new Map<string, string>()
for (const [index, person] of residentPlan.entries()) {
  const board = await saveResident(token, {
    id: null,
    fullName: person.name,
    title: '',
    birthDate: '',
    taxId: '',
    healthNumber: '',
    idDocument: '',
    admittedOn: '2026-09-01',
    status: 'ativo',
    dischargedOn: '',
    stayRegime: person.stay,
    roomId: person.roomId,
    residentTypeId: residentType.id,
    notes: '',
    families: [{
      id: null,
      fullName: `Familiar ${person.name}`,
      relation: 'filho',
      phone: '',
      email: '',
      taxId: '',
      billingAddress: 'Rua do Pinhal 12',
      financialResponsible: true,
    }],
  })
  const saved = board.residents.find((row) => row.fullName === person.name)
  if (!saved) throw new Error(`utente não gravado: ${person.name}`)
  residentIds.set(person.name, saved.id)
  const primaryFamily = saved.families[0]
  if (primaryFamily) familyIds.set(person.name, primaryFamily.id)
  if ((index + 1) % 25 === 0) console.log(`utentes ${index + 1}/${residentPlan.length}`)
}

const templates = await saveTemplate(token, {
  id: null,
  name: 'Mensalidade padrão',
  billingTiming: 'antecipada',
  extrasBillingMode: 'mes_seguinte',
  midMonthRule: 'mes_inteiro',
  defaultDueDay: 8,
  defaultTaxRateBps: 0,
  defaultExemptionCode: 'Apoio social',
  active: true,
})
const templateId = templates[0]?.id ?? null
console.log('a gravar contratos')
for (const person of residentPlan) {
  const residentId = residentIds.get(person.name)
  if (!residentId) throw new Error(`falta o utente ${person.name}`)
  await saveContract(token, {
    id: null,
    residentId,
    templateId,
    startsOn: '2026-09-01',
    endsOn: '',
    monthlyCents: person.cents,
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
}

type Shift = 'M' | 'T' | 'N' | 'D' | null
const posts: { prefix: string; count: number; role: string; shift: Shift; minutes: number; job: string }[] = [
  { prefix: 'CM', count: 24, role: ROLES.aad, shift: 'M', minutes: 480, job: 'Cuidador' },
  { prefix: 'CT', count: 24, role: ROLES.aad, shift: 'T', minutes: 480, job: 'Cuidador' },
  { prefix: 'CN', count: 6, role: ROLES.aad, shift: 'N', minutes: 480, job: 'Cuidador' },
  { prefix: 'CR', count: 2, role: ROLES.chefia, shift: 'D', minutes: 480, job: 'Cuidadora chefe' },
  { prefix: 'PD', count: 2, role: ROLES.rececao, shift: 'D', minutes: 720, job: 'Portaria' },
  { prefix: 'PN', count: 2, role: ROLES.rececao, shift: 'N', minutes: 720, job: 'Portaria' },
  { prefix: 'EN', count: 5, role: ROLES.enfermagem, shift: null, minutes: 480, job: 'Enfermagem' },
  { prefix: 'DT', count: 1, role: ROLES.direcao, shift: 'M', minutes: 360, job: 'Direção técnica' },
  { prefix: 'CB', count: 1, role: ROLES.financeiro, shift: 'M', minutes: 360, job: 'Contabilidade' },
  { prefix: 'AA', count: 1, role: ROLES.financeiro, shift: 'M', minutes: 360, job: 'Administrativo' },
  { prefix: 'RH', count: 1, role: ROLES.financeiro, shift: 'M', minutes: 360, job: 'Recursos humanos' },
  { prefix: 'MR', count: 1, role: ROLES.manutencao, shift: 'M', minutes: 360, job: 'Manutenção' },
  { prefix: 'MD', count: 1, role: ROLES.enfermagem, shift: 'M', minutes: 240, job: 'Médico' },
  { prefix: 'FI', count: 1, role: ROLES.enfermagem, shift: 'M', minutes: 240, job: 'Fisioterapia' },
  { prefix: 'TO', count: 1, role: ROLES.enfermagem, shift: 'M', minutes: 240, job: 'Terapia ocupacional' },
  { prefix: 'PS', count: 1, role: ROLES.enfermagem, shift: 'M', minutes: 240, job: 'Psicologia' },
  { prefix: 'AS', count: 1, role: ROLES.enfermagem, shift: 'M', minutes: 240, job: 'Serviço social' },
  { prefix: 'LP', count: 7, role: ROLES.manutencao, shift: null, minutes: 480, job: 'Limpeza' },
  { prefix: 'CZ', count: 2, role: ROLES.manutencao, shift: 'D', minutes: 480, job: 'Cozinha' },
  { prefix: 'LV', count: 2, role: ROLES.manutencao, shift: 'M', minutes: 480, job: 'Lavandaria' },
  { prefix: 'MN', count: 2, role: ROLES.manutencao, shift: 'M', minutes: 480, job: 'Manutenção' },
]
type OperationalStaff = {
  id: string
  badge: string
  prefix: string
  number: number
  fullName: string
  defaultShift: Shift
  dailyShiftMinutes: number
}

const staffIds = new Map<string, string>()
const operationalStaff: OperationalStaff[] = []
let staffIndex = 0
console.log('a gravar a rotação')
for (const post of posts) {
  for (let number = 1; number <= post.count; number += 1) {
    const badge = `${post.prefix}${String(number).padStart(2, '0')}`
    const fullName = personName(staffIndex)
    const board = await saveStaff(token, {
      id: null,
      roleId: post.role,
      badgeCode: badge,
      fullName,
      taxId: '',
      socialSecurityId: '',
      phone: '',
      email: '',
      jobTitle: post.job,
      contractType: 'sem_termo',
      hiredOn: '2026-01-02',
      defaultShift: post.shift,
      dailyShiftMinutes: post.minutes,
      vacationLeft: 22,
      vacationPrevious: 0,
      baseSalaryCents: null,
      username: '',
    })
    const saved = board.staff.find((row) => row.badgeCode === badge)
    if (!saved) throw new Error(`colaborador não gravado: ${badge}`)
    staffIds.set(badge, saved.id)
    operationalStaff.push({
      id: saved.id,
      badge,
      prefix: post.prefix,
      number,
      fullName: saved.fullName,
      defaultShift: post.shift,
      dailyShiftMinutes: post.minutes,
    })
    staffIndex += 1
  }
}
if (staffIndex !== 88) throw new Error(`a rotação devia ter 88 pessoas e tem ${staffIndex}`)

const today = todayLisbon()
const lateDay = addDays(today, -1)
const missedDay = addDays(today, -2)
const swapDay = addDays(today, 4)
const vacationStart = nextWeekday(addDays(today, 6), 1)
const vacationEnd = addDays(vacationStart, 4)
const secondVacation = nextWeekday(addDays(vacationEnd, 1), 1)
const sickStart = nextWeekday(addDays(today, 6), 1)
const cutoffBoundaryDay = '2026-11-21'
const cm01 = idOf(staffIds, 'CM01')
const cm02 = idOf(staffIds, 'CM02')
const cm03 = idOf(staffIds, 'CM03')
const cm04 = idOf(staffIds, 'CM04')
const cm06 = idOf(staffIds, 'CM06')
const cm10 = idOf(staffIds, 'CM10')
const ct01 = idOf(staffIds, 'CT01')
const ct02 = idOf(staffIds, 'CT02')
const ct10 = idOf(staffIds, 'CT10')
const en01 = idOf(staffIds, 'EN01')
const pd01 = idOf(staffIds, 'PD01')
const cz01 = idOf(staffIds, 'CZ01')

const SCALE_MONTHS = [
  { year: 2026, month: 11 },
  { year: 2026, month: 12 },
  { year: 2027, month: 1 },
] as const
const SCALE_START = '2026-11-01'
const SCALE_END = '2027-01-31'
const scaleDays = eachDate(SCALE_START, SCALE_END)
if (scaleDays.length !== 92) throw new Error(`a escala de nov/dez/jan devia ter 92 dias e tem ${scaleDays.length}`)

const scaleOverrides = new Map<string, CellCode>([
  [`CM01|${lateDay}`, 'M'],
  [`CM02|${missedDay}`, 'M'],
  [`CM06|${cutoffBoundaryDay}`, 'M'],
  [`CM05|${lateDay}`, 'M'],
  [`CT02|${lateDay}`, 'T'],
  [`CM03|${swapDay}`, 'M'],
  [`CM04|${swapDay}`, 'DSR'],
  [`EN01|${sickStart}`, 'M'],
  [`EN01|${addDays(sickStart, 1)}`, 'M'],
  [`PD01|${today}`, 'D'],
  [`CM01|${today}`, 'M'],
  [`EN01|${today}`, 'M'],
  [`CZ01|${today}`, 'D'],
])

const scaleEntries: { staffId: string; badge: string; fullName: string; dailyShiftMinutes: number; workDate: string; cellCode: CellCode }[] = []
for (const person of operationalStaff) {
  for (const workDate of scaleDays) {
    const dayIndex = daysBetween(SCALE_START, workDate)
    const cellCode = scaleOverrides.get(`${person.badge}|${workDate}`) ?? plannedCellCode(person, workDate, dayIndex)
    assertManualCell(person.defaultShift, cellCode, null)
    scaleEntries.push({
      staffId: person.id,
      badge: person.badge,
      fullName: person.fullName,
      dailyShiftMinutes: person.dailyShiftMinutes,
      workDate,
      cellCode,
    })
  }
}

console.log(`a gravar escala (${scaleEntries.length} células de nov/dez/jan)`)
await withTransaction(async (tx) => {
  // ADR-0002 / ADR-0004: escala de novembro, dezembro e janeiro gravada em transação única no lar do contexto.
  for (const item of SCALE_MONTHS) {
    await tx.query(
      `INSERT INTO scale_months (facility_id, year, month, status)
       VALUES ($1, $2, $3, 'rascunho')
       ON CONFLICT (facility_id, year, month) DO NOTHING`,
      [FACILITY_ID, item.year, item.month],
    )
  }
  await tx.query(
    `INSERT INTO scale_cells (facility_id, staff_id, work_date, cell_code, is_rectified, updated_by)
     SELECT $1, staff_id, work_date, cell_code, FALSE, $5
     FROM unnest($2::uuid[], $3::date[], $4::text[]) AS t(staff_id, work_date, cell_code)
     ON CONFLICT (facility_id, staff_id, work_date)
     DO UPDATE SET cell_code = EXCLUDED.cell_code,
                   is_rectified = FALSE,
                   updated_by = EXCLUDED.updated_by,
                   updated_at = now()`,
    [
      FACILITY_ID,
      scaleEntries.map((entry) => entry.staffId),
      scaleEntries.map((entry) => entry.workDate),
      scaleEntries.map((entry) => entry.cellCode),
      ADMIN_ID,
    ],
  )
})
await publishScale(token, { year: 2026, month: 11 })
await publishScale(token, { year: 2026, month: 12 })

const WORK_CELLS = new Set<CellCode>(['M', 'T', 'N', 'D', 'G'])
const historyEnd = lateDay < SCALE_END ? lateDay : SCALE_END
const skipHistoryAttendance = new Set([
  `CM01|${lateDay}`,
  `CM02|${missedDay}`,
  `CM06|${cutoffBoundaryDay}`,
  `CM05|${lateDay}`,
  `CT02|${lateDay}`,
])
if (historyEnd >= SCALE_START) {
  const passDays: string[] = []
  const staffIdsArg: string[] = []
  const staffNamesArg: string[] = []
  const openedAtsArg: string[] = []
  const closedAtsArg: string[] = []
  for (const entry of scaleEntries) {
    if (entry.workDate > historyEnd) continue
    if (!WORK_CELLS.has(entry.cellCode)) continue
    if (skipHistoryAttendance.has(`${entry.badge}|${entry.workDate}`)) continue
    const win = shiftWindow(entry.cellCode, entry.dailyShiftMinutes)
    const clockIn = lisbonWallToUtc(entry.workDate, win.inTime)
    const clockOut = lisbonWallToUtc(win.endsNextDay ? addDays(entry.workDate, 1) : entry.workDate, win.outTime)
    passDays.push(entry.workDate)
    staffIdsArg.push(entry.staffId)
    staffNamesArg.push(entry.fullName)
    openedAtsArg.push(clockIn.toISOString())
    closedAtsArg.push(clockOut.toISOString())
  }
  console.log(`a gravar histórico de portaria/ponto (${passDays.length} movimentos fechados até ${historyEnd})`)
  await withTransaction(async (tx) => {
    // ADR-0002 / ADR-0004: histórico fechado da portaria e ponto gravado em transação única no lar do contexto.
    await tx.query(
      `INSERT INTO gate_passes (facility_id, pass_day, person_kind, person_id, person_name, opened_at, closed_at, note, recorded_by)
       SELECT $1, pass_day, 'staff', staff_id, staff_name, opened_at, closed_at, 'Registo de portaria', $6
       FROM unnest($2::date[], $3::uuid[], $4::text[], $5::timestamptz[], $7::timestamptz[])
         AS t(pass_day, staff_id, staff_name, opened_at, closed_at)`,
      [FACILITY_ID, passDays, staffIdsArg, staffNamesArg, openedAtsArg, ADMIN_ID, closedAtsArg],
    )
    await tx.query(
      `INSERT INTO attendance_records (facility_id, staff_id, work_date, clock_in, clock_out, break_minutes, source)
       SELECT $1, staff_id, work_date, clock_in, clock_out, 0, 'portaria'
       FROM unnest($2::uuid[], $3::date[], $4::timestamptz[], $5::timestamptz[])
         AS t(staff_id, work_date, clock_in, clock_out)`,
      [FACILITY_ID, staffIdsArg, passDays, openedAtsArg, closedAtsArg],
    )
  })
}

if (lateDay < SCALE_START || lateDay > SCALE_END) {
  await editScaleCell(token, {
    year: Number(lateDay.slice(0, 4)),
    month: Number(lateDay.slice(5, 7)),
    staffId: cm01,
    workDate: lateDay,
    cellCode: 'M',
    reason: 'Simulação da rotina',
  })
  await editScaleCell(token, {
    year: Number(lateDay.slice(0, 4)),
    month: Number(lateDay.slice(5, 7)),
    staffId: ct02,
    workDate: lateDay,
    cellCode: 'T',
    reason: 'Simulação da rotina',
  })
}
await recordManualAttendance(token, {
  staffId: cm01,
  workDate: lateDay,
  clockInTime: '08:25',
  clockOutTime: '16:00',
  endsNextDay: false,
  breakMinutes: 0,
  reason: 'Atraso de 25 minutos',
  source: 'manual',
})
await confirmMissedShift(token, { staffId: cm02, workDate: missedDay })
if (today > cutoffBoundaryDay) {
  await confirmMissedShift(token, { staffId: cm06, workDate: cutoffBoundaryDay })
}
await recordManualAttendance(token, {
  staffId: ct02,
  workDate: lateDay,
  clockInTime: '15:00',
  clockOutTime: '23:45',
  endsNextDay: false,
  breakMinutes: 0,
  reason: 'Prolongamento de turno na portaria (+45 min)',
  source: 'portaria',
})
const ct02Name = must(operationalStaff, (person) => person.id === ct02, 'CT02').fullName
await withTransaction(async (tx) => {
  // ADR-0002: passagem da portaria correspondente ao prolongamento de CT02 no mesmo lar.
  await tx.query(
    `INSERT INTO gate_passes (facility_id, pass_day, person_kind, person_id, person_name, opened_at, closed_at, note, recorded_by)
     VALUES ($1, $2::date, 'staff', $3::uuid, $4, $5::timestamptz, $6::timestamptz, 'Prolongamento de turno (+45 min)', $7::uuid)`,
    [
      FACILITY_ID,
      lateDay,
      ct02,
      ct02Name,
      lisbonWallToUtc(lateDay, '15:00').toISOString(),
      lisbonWallToUtc(lateDay, '23:45').toISOString(),
      ADMIN_ID,
    ],
  )
})
const proof = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF').toString('base64')
await submitOwnAbsence({ facilityId: FACILITY_ID, staffId: en01 }, {
  startsOn: sickStart,
  endsOn: addDays(sickStart, 1),
  kind: 'baixa_medica',
  notes: 'Baixa pendente com comprovativo',
  attachmentName: 'comprovativo-baixa.pdf',
  attachmentMime: 'application/pdf',
  attachmentBase64: proof,
})
await requestVacation(token, { staffId: cm10, startsOn: vacationStart, endsOn: vacationEnd })
await requestVacation(token, { staffId: ct10, startsOn: secondVacation, endsOn: addDays(secondVacation, 2) })
await proposeShiftSwap(token, { proposerId: cm03, colleagueId: cm04, workDate: swapDay })
await setOwnPdaPin({ facilityId: FACILITY_ID, staffId: cm01 }, { pin: '1357', confirm: '1357' })
await setOwnPdaPin({ facilityId: FACILITY_ID, staffId: ct01 }, { pin: '2468', confirm: '2468' })

const first = residentPlan[0]!
const second = residentPlan[1]!
const third = residentPlan[2]!
const fourth = residentPlan[3]!
const fifth = residentPlan[4]!
const sixth = residentPlan[5]!
const seventh = residentPlan[6]!
const eighth = residentPlan[7]!
const dayCenter = residentPlan.find((person) => person.stay === 'centro_dia')!
const firstId = idOf(residentIds, first.name)
const secondId = idOf(residentIds, second.name)
const thirdId = idOf(residentIds, third.name)
const fourthId = idOf(residentIds, fourth.name)
const fifthId = idOf(residentIds, fifth.name)
const sixthId = idOf(residentIds, sixth.name)
const seventhId = idOf(residentIds, seventh.name)
const eighthId = idOf(residentIds, eighth.name)
const dayId = idOf(residentIds, dayCenter.name)

for (const gate of [
  { staffId: pd01, note: 'Entrada do porteiro' },
  { staffId: cm01, note: 'Entrada turno manhã' },
  { staffId: en01, note: 'Entrada enfermagem' },
  { staffId: cz01, note: 'Entrada cozinha' },
]) {
  await openStaffGate(token, gate)
}
await openResidentGate(token, { residentId: firstId, note: `Saída com Familiar ${first.name} (almoço em família)` })
await registerWalkIn(token, {
  residentId: secondId,
  familyId: idOf(familyIds, second.name),
  visitorName: `Familiar ${second.name}`,
  note: 'Visita familiar da manhã',
})
await registerWalkIn(token, {
  residentId: thirdId,
  familyId: null,
  visitorName: 'Padre Manuel Antunes',
  note: 'Visita pastoral da tarde',
})

const fourthVisitor = `Familiar ${fourth.name}`
const visitBoard4 = await requestVisit(token, {
  residentId: fourthId,
  familyId: idOf(familyIds, fourth.name),
  visitorName: fourthVisitor,
  kind: 'visita',
  scheduledAt: `${today}T15:00`,
  notes: 'Visita familiar agendada para a tarde',
})
const visit4 = must(visitBoard4.visits, (row) => row.visitorName === fourthVisitor && row.status === 'pedido' && row.kind === 'visita', 'visita agendada de hoje')
await approveVisit(token, { visitId: visit4.id })

const fifthVisitor = `Familiar ${fifth.name}`
const visitBoard5 = await requestVisit(token, {
  residentId: fifthId,
  familyId: idOf(familyIds, fifth.name),
  visitorName: fifthVisitor,
  kind: 'saida',
  scheduledAt: `${today}T16:00`,
  notes: 'Saída de fim de tarde com familiar',
})
const visit5 = must(visitBoard5.visits, (row) => row.visitorName === fifthVisitor && row.status === 'pedido' && row.kind === 'saida', 'saída agendada de hoje')
await approveVisit(token, { visitId: visit5.id })

await requestVisit(token, {
  residentId: sixthId,
  familyId: idOf(familyIds, sixth.name),
  visitorName: `Familiar ${sixth.name}`,
  kind: 'visita',
  scheduledAt: `${addDays(today, 1)}T11:00`,
  notes: 'Pedido de visita familiar para amanhã',
})
await requestVisit(token, {
  residentId: seventhId,
  familyId: idOf(familyIds, seventh.name),
  visitorName: `Familiar ${seventh.name}`,
  kind: 'saida',
  scheduledAt: `${addDays(today, 2)}T10:30`,
  notes: 'Pedido de saída para consulta e almoço em família',
})

const historyVisits: {
  day: string
  residentId: string
  familyId: string
  visitorName: string
  kind: 'visita' | 'saida'
  personKind: 'family' | 'resident'
  personId: string
  personName: string
  startTime: string
  endTime: string
  note: string
}[] = [
  {
    day: addDays(today, -2),
    residentId: thirdId,
    familyId: idOf(familyIds, third.name),
    visitorName: `Familiar ${third.name}`,
    kind: 'visita',
    personKind: 'family',
    personId: idOf(familyIds, third.name),
    personName: `Familiar ${third.name}`,
    startTime: '10:30',
    endTime: '11:45',
    note: 'Visita familiar concluída',
  },
  {
    day: addDays(today, -2),
    residentId: fourthId,
    familyId: idOf(familyIds, fourth.name),
    visitorName: `Familiar ${fourth.name}`,
    kind: 'saida',
    personKind: 'resident',
    personId: fourthId,
    personName: fourth.name,
    startTime: '12:00',
    endTime: '16:30',
    note: 'Saída com familiar concluída',
  },
  {
    day: addDays(today, -1),
    residentId: fifthId,
    familyId: idOf(familyIds, fifth.name),
    visitorName: `Familiar ${fifth.name}`,
    kind: 'visita',
    personKind: 'family',
    personId: idOf(familyIds, fifth.name),
    personName: `Familiar ${fifth.name}`,
    startTime: '15:00',
    endTime: '16:15',
    note: 'Visita familiar concluída',
  },
  {
    day: addDays(today, -1),
    residentId: eighthId,
    familyId: idOf(familyIds, eighth.name),
    visitorName: `Familiar ${eighth.name}`,
    kind: 'saida',
    personKind: 'resident',
    personId: eighthId,
    personName: eighth.name,
    startTime: '11:00',
    endTime: '15:00',
    note: 'Saída com familiar concluída',
  },
]

await withTransaction(async (tx) => {
  // ADR-0002 / ADR-0004: histórico concluído de visitas e saídas gravado em transação única no lar do contexto.
  for (const item of historyVisits) {
    const openedAt = lisbonWallToUtc(item.day, item.startTime).toISOString()
    const closedAt = lisbonWallToUtc(item.day, item.endTime).toISOString()
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO visits (facility_id, resident_id, family_id, visitor_name, kind, scheduled_at, status, notes, decided_by)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6::timestamptz, 'saiu', $7, $8::uuid)
       RETURNING id`,
      [FACILITY_ID, item.residentId, item.familyId, item.visitorName, item.kind, openedAt, item.note, ADMIN_ID],
    )
    const visitId = inserted[0]?.id
    if (!visitId) throw new Error('visita histórica não gravada')
    await tx.query(
      `INSERT INTO gate_passes (facility_id, pass_day, person_kind, person_id, person_name, visit_id, opened_at, closed_at, note, recorded_by)
       VALUES ($1, $2::date, $3, $4::uuid, $5, $6::uuid, $7::timestamptz, $8::timestamptz, $9, $10::uuid)`,
      [FACILITY_ID, item.day, item.personKind, item.personId, item.personName, visitId, openedAt, closedAt, item.note, ADMIN_ID],
    )
  }
})

await prescribeMed(token, { residentId: firstId, name: 'Paracetamol', dose: '500 mg', dueTime: '08:00', sos: false })
await prescribeMed(token, { residentId: firstId, name: 'Losartan', dose: '50 mg', dueTime: '20:00', sos: false })
await prescribeMed(token, { residentId: secondId, name: 'Metformina', dose: '850 mg', dueTime: '13:00', sos: false })
await recordVitals(token, { residentId: firstId, sys: 180, dia: 95, glucose: null, tempTenths: null, note: '' })
const handover = await prepareHandover(token, { shiftDate: today, shiftCode: 'M' })
await saveHandover(token, { shiftDate: today, shiftCode: 'M', body: handover.body || 'Passagem da manhã. Um alerta de tensão por confirmar.' })

const catalog = [
  { name: 'Cabeleireiro', cents: 1_500 },
  { name: 'Refeição avulsa', cents: 800 },
  { name: 'Podologia', cents: 1_800 },
  { name: 'Diária extra', cents: 2_500 },
]
const extraIds = new Map<string, string>()
for (const extra of catalog) {
  const board = await saveExtra(token, {
    id: null,
    name: extra.name,
    defaultCents: extra.cents,
    taxRateBps: 0,
    exemptionReason: '',
    active: true,
  })
  extraIds.set(extra.name, must(board.extras, (row) => row.name === extra.name, extra.name).id)
}
await saveCharge(token, charge(dayId, 'Cabeleireiro', 1_500))
await saveCharge(token, charge(dayId, 'Refeição avulsa', 800))
await saveCharge(token, charge(firstId, 'Podologia', 1_800))
await saveCharge(token, charge(idOf(residentIds, 'Júlio Ramalho'), 'Diária extra', 2_500))

const diaper = await saveItem(token, { id: null, sku: '', name: 'Fralda adulta', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 35 })
const cream = await saveItem(token, { id: null, sku: '', name: 'Creme de pele 200 ml', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 320 })
const gloves = await saveItem(token, { id: null, sku: '', name: 'Luvas', category: 'higiene', unit: 'cx', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
const material = await saveItem(token, { id: null, sku: '', name: 'Material interno', category: 'outros', unit: 'un', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
const diaperId = must(diaper.items, (row) => row.name === 'Fralda adulta', 'fralda').id
const creamId = must(cream.items, (row) => row.name === 'Creme de pele 200 ml', 'creme').id
await adjustStock(token, { supplyItemId: must(gloves.items, (row) => row.name === 'Luvas', 'luvas').id, quantityDeltaMilli: 10_000, reason: 'Amostra de stock de trabalho' })
await adjustStock(token, { supplyItemId: must(material.items, (row) => row.name === 'Material interno', 'material').id, quantityDeltaMilli: 5_000, reason: 'Amostra de stock de trabalho' })
const supplier = await saveSupplier(token, { name: 'Higiene do Lar', taxId: '', phone: '', email: '', category: 'higiene' })
const supplierId = must(supplier.suppliers, (row) => row.name === 'Higiene do Lar', 'fornecedor').id
const draft = await createPurchase(token, {
  supplierId,
  notes: 'Compra de dezembro SIM-2026-12',
  items: [
    { supplyItemId: diaperId, description: 'Fralda adulta', quantityMilli: 40_000, estUnitCents: 35 },
    { supplyItemId: creamId, description: 'Creme de pele 200 ml', quantityMilli: 4_000, estUnitCents: 320 },
  ],
})
const request = draft.requests.find((row) => row.notes === 'Compra de dezembro SIM-2026-12')
if (!request) throw new Error('falta a compra de dezembro')
await submitPurchase(token, { requestId: request.id, note: '' })
await approvePurchase(token, { requestId: request.id, note: 'Amostra de dezembro' })
await registerSupplierBill(token, { requestId: request.id, invoiceNumber: 'SIM-2026-12', issuedOn: '2026-12-01', dueOn: '2026-12-31' })

for (const residentId of [firstId, secondId]) {
  await receiveResidentGoods(token, goods(residentId, 'Creme da família', 'higiene', 'familia', 0, false, null, ''))
  await receiveResidentGoods(token, goods(residentId, 'Pomada do utente', 'medicacao', 'farmacia_utente', 200, true, null, ''))
  await receiveResidentGoods(token, goods(residentId, 'Xarope do lar', 'medicacao', 'farmacia_lar', 300, true, supplierId, 'FT-DEMO-1'))
}

const enfRoom = must(spaces.rooms, (row) => row.code === 'ENF', 'ENF')
const room101 = must(spaces.rooms, (row) => row.code === '101', '101')
await saveEquipment(token, { id: null, name: 'Cama articulada', serialNo: 'CAMA-101', status: 'operacional', floorId: floorId('1'), roomId: room101.id })
await saveEquipment(token, { id: null, name: 'Elevador', serialNo: 'ELV-0', status: 'operacional', floorId: floorId('0'), roomId: null })
await saveEquipment(token, { id: null, name: 'Desfibrilhador', serialNo: 'DESF-1', status: 'operacional', floorId: floorId('-1'), roomId: enfRoom.id })
await openOrder(token, { title: 'Lâmpada da enfermaria', description: 'Amostra', priority: 'normal', floorId: floorId('-1'), roomId: enfRoom.id, equipmentId: null })

const registered = await registerDevice(token, { label: 'Quiosque da enfermaria', deviceKind: 'pda' })
const device = registered.devices.find((row) => row.label === 'Quiosque da enfermaria')
if (!device) throw new Error('falta o quiosque')
await setDeviceStatus(token, { deviceId: device.id, status: 'authorized' })

await createTicket(token, {
  templateCode: 'admissao',
  title: `Admissão · ${first.name} · 101`,
  description: 'Admissão com indicações privadas por setor.',
  sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
  sectorInstructions: {
    rececao: 'Validar o documento e entregar o horário de visitas. Indicação privada da receção.',
    financeiro: 'Confirmar o contrato e o responsável financeiro. Indicação privada do financeiro.',
    manutencao: 'Verificar a campainha e a cama. Indicação privada da manutenção.',
    enfermagem: 'Confirmar a medicação de entrada. Indicação privada da enfermagem.',
    cuidados: 'Preparar o enxoval e apresentar o turno. Indicação privada dos cuidados.',
  },
  residentId: firstId,
  residentSafeLabel: first.name,
  roomCode: '101',
})
await createCoordinationTicketForTenant(null, {
  facilityId: FACILITY_ID,
  actorStaffId: ADMIN_ID,
  actorSector: 'cuidados',
  source: 'pda',
  templateCode: 'avaria',
  title: 'Avaria do PDA da enfermaria',
  description: 'O quiosque não lê o crachá. Fecho interno.',
  sectors: ['manutencao', 'cuidados'],
  roomCode: 'ENF',
})
const inspection = await createTicket(token, {
  templateCode: 'vistoria',
  title: 'Vistoria mensal de segurança',
  description: 'Iluminação e acessos dos pisos de alojamento.',
  sectors: ['manutencao'],
})
const subtask = inspection.subtasks[0]
if (!subtask) throw new Error('a vistoria não tem subtarefa')
await updateSubtaskStatus(token, { ticketId: inspection.id, subtaskId: subtask.id, status: 'concluida' })
await transitionTicket(token, { ticketId: inspection.id, nextStatus: 'aguardando_confirmacao' })

if (process.env.APP_ENV !== 'production') {
  const link = await issueInitialPasswordLink('admin')
  await consumePasswordLink(link, 'Admin!2026')
}

const counts = await getPool().query<{
  staff: string
  permanente: string
  centro_dia: string
  fim_de_semana: string
  floors: string
  monthly: string
  scale_months: string
  scale_cells: string
  rectified_cells: string
  visits: string
  open_gates: string
  closed_gates: string
  pending_overtime: string
}>(
  `SELECT
     (SELECT count(*) FROM staff WHERE facility_id = $1 AND active) AS staff,
     (SELECT count(*) FROM residents WHERE facility_id = $1 AND stay_regime = 'permanente') AS permanente,
     (SELECT count(*) FROM residents WHERE facility_id = $1 AND stay_regime = 'centro_dia') AS centro_dia,
     (SELECT count(*) FROM residents WHERE facility_id = $1 AND stay_regime = 'fim_de_semana') AS fim_de_semana,
     (SELECT count(*) FROM floors WHERE facility_id = $1) AS floors,
     (SELECT coalesce(sum(c.monthly_cents), 0)
        FROM resident_contracts c
        JOIN residents r ON r.id = c.resident_id AND r.facility_id = c.facility_id
       WHERE c.facility_id = $1 AND c.status = 'ativo' AND r.stay_regime = 'permanente') AS monthly,
     (SELECT count(*) FROM scale_months WHERE facility_id = $1) AS scale_months,
     (SELECT count(*) FROM scale_cells WHERE facility_id = $1 AND work_date BETWEEN DATE '2026-11-01' AND DATE '2027-01-31') AS scale_cells,
     (SELECT count(*) FROM scale_cells WHERE facility_id = $1 AND work_date BETWEEN DATE '2026-11-01' AND DATE '2027-01-31' AND is_rectified = TRUE) AS rectified_cells,
     (SELECT count(*) FROM visits WHERE facility_id = $1) AS visits,
     (SELECT count(*) FROM gate_passes WHERE facility_id = $1 AND closed_at IS NULL) AS open_gates,
     (SELECT count(*) FROM gate_passes WHERE facility_id = $1 AND closed_at IS NOT NULL) AS closed_gates,
     (SELECT count(*) FROM overtime_requests WHERE facility_id = $1 AND status = 'pendente_aprovacao') AS pending_overtime`,
  [FACILITY_ID],
)
const row = counts.rows[0]
if (!row) throw new Error('contagem vazia')
const summary = {
  staff: Number(row.staff),
  permanente: Number(row.permanente),
  centroDia: Number(row.centro_dia),
  fimDeSemana: Number(row.fim_de_semana),
  floors: Number(row.floors),
  monthlyCents: Number(row.monthly),
  scaleMonths: Number(row.scale_months),
  scaleCells: Number(row.scale_cells),
  rectifiedCells: Number(row.rectified_cells),
  visits: Number(row.visits),
  openGates: Number(row.open_gates),
  closedGates: Number(row.closed_gates),
  pendingOvertime: Number(row.pending_overtime),
}
if (
  summary.staff !== 89
  || summary.permanente !== 100
  || summary.centroDia !== 2
  || summary.fimDeSemana !== 1
  || summary.floors !== 6
  || summary.monthlyCents !== 11_240_000
  || summary.scaleMonths !== 3
  || summary.scaleCells !== 8_096
  || summary.rectifiedCells !== 0
  || summary.visits !== 11
  || summary.openGates !== 7
  || summary.pendingOvertime < 1
) {
  throw new Error(`contagens inesperadas: ${JSON.stringify(summary)}`)
}
if (today > '2026-11-20') {
  const novBoard = await readAttendance(token, { refYear: 2026, refMonth: 11 })
  if (novBoard.closing !== null || novBoard.divergences.length !== 0) {
    throw new Error(`folha de novembro devia estar aberta e sem divergências: closing=${novBoard.closing?.status ?? 'null'}, divergences=${novBoard.divergences.length}`)
  }
}
console.log(
  `demo aplicada: ${summary.staff} colaboradores, ${summary.permanente} permanentes, ${summary.centroDia} centro de dia, ${summary.fimDeSemana} fim de semana, ${summary.floors} pisos, ${summary.monthlyCents} cêntimos/mês, ` +
  `${summary.scaleMonths} meses na escala (${summary.scaleCells} células), ${summary.closedGates} portarias fechadas, ${summary.openGates} portarias em aberto, ${summary.visits} visitas/saídas, ${summary.pendingOvertime} extra pendente`,
)
console.log('admin / Admin!2026 fora de produção. PIN CM01 1357 e CT01 2468. O token do quiosque não fica registado.')
await closePool()

function must<T>(rows: readonly T[], match: (row: T) => boolean, label: string): T {
  const found = rows.find(match)
  if (!found) throw new Error(`falta ${label}`)
  return found
}

function idOf(map: Map<string, string>, key: string): string {
  const id = map.get(key)
  if (!id) throw new Error(`falta ${key}`)
  return id
}

function plannedCellCode(person: OperationalStaff, workDate: string, dayIndex: number): CellCode {
  if (person.prefix === 'CM') return (dayIndex + (person.number - 1)) % 6 < 4 ? 'M' : 'DSR'
  if (person.prefix === 'CT') return (dayIndex + (person.number - 1)) % 6 < 4 ? 'T' : 'DSR'
  if (person.prefix === 'CN') return (dayIndex + (person.number - 1)) % 6 < 4 ? 'N' : 'DSR'
  if (person.prefix === 'PD') return (dayIndex + (person.number - 1) * 2) % 4 < 2 ? 'D' : 'DSR'
  if (person.prefix === 'PN') return (dayIndex + (person.number - 1) * 2) % 4 < 2 ? 'N' : 'DSR'
  if (person.prefix === 'CR' || person.prefix === 'CZ') return (dayIndex + (person.number - 1) * 3) % 7 < 5 ? 'D' : 'DSR'
  if (person.prefix === 'LV' || person.prefix === 'MN') return (dayIndex + (person.number - 1) * 3) % 7 < 5 ? 'M' : 'DSR'
  if (person.prefix === 'EN') {
    const cycle: CellCode[] = ['M', 'M', 'T', 'T', 'M', 'DSR', 'DSR']
    const offsets = [0, 1, 2, 4, 5]
    return cycle[(dayIndex + (offsets[person.number - 1] ?? 0)) % 7]!
  }
  if (person.prefix === 'LP') {
    const cycle: CellCode[] = ['M', 'M', 'M', 'T', 'T', 'DSR', 'DSR']
    return cycle[(dayIndex + (person.number - 1)) % 7]!
  }
  const dow = weekdayIndex(workDate)
  return dow === 0 || dow === 6 ? 'DSR' : 'M'
}

function shiftWindow(cellCode: CellCode, dailyShiftMinutes: number): { inTime: string; outTime: string; endsNextDay: boolean } {
  if (dailyShiftMinutes === 240) return { inTime: '09:00', outTime: '13:00', endsNextDay: false }
  if (dailyShiftMinutes === 360) return { inTime: '09:00', outTime: '15:00', endsNextDay: false }
  if (dailyShiftMinutes === 720) {
    if (cellCode === 'N') return { inTime: '20:00', outTime: '08:00', endsNextDay: true }
    return { inTime: '08:00', outTime: '20:00', endsNextDay: false }
  }
  if (cellCode === 'M') return { inTime: '07:00', outTime: '15:00', endsNextDay: false }
  if (cellCode === 'T') return { inTime: '15:00', outTime: '23:00', endsNextDay: false }
  if (cellCode === 'N') return { inTime: '23:00', outTime: '07:00', endsNextDay: true }
  return { inTime: '09:00', outTime: '17:00', endsNextDay: false }
}

function charge(residentId: string, name: string, unitCents: number) {
  return {
    residentId,
    catalogItemId: idOf(extraIds, name),
    chargeDate: '2026-12-06',
    description: name,
    quantityMilli: 1000,
    unitCents,
    taxRateBps: 0,
    exemptionReason: '',
  }
}

function goods(
  residentId: string,
  itemName: string,
  itemKind: 'higiene' | 'medicacao',
  ownership: 'familia' | 'farmacia_utente' | 'farmacia_lar',
  unitCostCents: number,
  chargeAccount: boolean,
  supplierId: string | null,
  invoiceNumber: string,
) {
  return {
    residentId,
    itemName,
    itemKind,
    ownership,
    unit: 'un',
    quantityMilli: 1_000,
    minMilli: 0,
    expiryDate: '',
    notes: '',
    unitCostCents,
    chargeAccount,
    supplierId,
    invoiceNumber,
  }
}
