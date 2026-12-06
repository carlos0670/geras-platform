import { createSession } from '../src/core/auth/session-middleware.ts'
import { consumePasswordLink, issueInitialPasswordLink } from '../src/core/auth/password-link.ts'
import { closePool, getPool } from '../src/core/db/index.ts'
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
import { openResidentGate, openStaffGate, registerWalkIn } from '../src/modules/rececao/service.ts'
import { confirmMissedShift, editScaleCell, proposeShiftSwap, recordManualAttendance, requestVacation, saveStaff, setOwnPdaPin, submitOwnAbsence } from '../src/modules/rh/service.ts'
import { todayLisbon } from '../src/modules/rh/rules.ts'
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
const staffIds = new Map<string, string>()
let staffIndex = 0
console.log('a gravar a rotação')
for (const post of posts) {
  for (let number = 1; number <= post.count; number += 1) {
    const badge = `${post.prefix}${String(number).padStart(2, '0')}`
    const board = await saveStaff(token, {
      id: null,
      roleId: post.role,
      badgeCode: badge,
      fullName: personName(staffIndex),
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
const cm01 = idOf(staffIds, 'CM01')
const cm02 = idOf(staffIds, 'CM02')
const cm03 = idOf(staffIds, 'CM03')
const cm04 = idOf(staffIds, 'CM04')
const cm10 = idOf(staffIds, 'CM10')
const ct10 = idOf(staffIds, 'CT10')
const en01 = idOf(staffIds, 'EN01')
const pd01 = idOf(staffIds, 'PD01')
const ct01 = idOf(staffIds, 'CT01')

await editScaleCell(token, {
  year: Number(lateDay.slice(0, 4)),
  month: Number(lateDay.slice(5, 7)),
  staffId: cm01,
  workDate: lateDay,
  cellCode: 'M',
  reason: 'Simulação da rotina',
})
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
const dayCenter = residentPlan.find((person) => person.stay === 'centro_dia')!
const firstId = idOf(residentIds, first.name)
const secondId = idOf(residentIds, second.name)
const dayId = idOf(residentIds, dayCenter.name)
await openResidentGate(token, { residentId: firstId, note: 'Saída do utente' })
await openStaffGate(token, { staffId: pd01, note: 'Entrada do porteiro' })
await registerWalkIn(token, { residentId: secondId, familyId: null, visitorName: 'Visita da tarde', note: 'Visita do dia' })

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
       WHERE c.facility_id = $1 AND c.status = 'ativo' AND r.stay_regime = 'permanente') AS monthly`,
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
}
if (summary.staff !== 89 || summary.permanente !== 100 || summary.centroDia !== 2 || summary.fimDeSemana !== 1 || summary.floors !== 6 || summary.monthlyCents !== 11_240_000) {
  throw new Error(`contagens inesperadas: ${JSON.stringify(summary)}`)
}
console.log(`demo aplicada: ${summary.staff} colaboradores, ${summary.permanente} permanentes, ${summary.centroDia} centro de dia, ${summary.fimDeSemana} fim de semana, ${summary.floors} pisos, ${summary.monthlyCents} cêntimos/mês`)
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
