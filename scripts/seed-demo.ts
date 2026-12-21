import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { consumePasswordLink, issueInitialPasswordLink } from '../src/core/auth/password-link.ts'
import { createSession } from '../src/core/auth/session-middleware.ts'
import { closePool, getPool, withTransaction } from '../src/core/db/index.ts'
import {
  prepareHandover,
  prescribeMed,
  recordVitals,
  saveHandover,
  saveResident,
} from '../src/modules/clinica/service.ts'
import { openOrder, saveEquipment } from '../src/modules/estrutura/service.ts'
import {
  adjustStock,
  approvePurchase,
  createPurchase,
  issueFromContract,
  receiveResidentGoods,
  registerPayment,
  registerSupplierBill,
  saveCharge,
  saveContract,
  saveItem,
  saveSupplier,
  saveTemplate,
  submitPurchase,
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
import {
  approveVisit,
  openResidentGate,
  openStaffGate,
  registerWalkIn,
  requestVisit,
} from '../src/modules/rececao/service.ts'
import {
  addIsoDays,
  assertManualCell,
  computePayrollWindow,
  daysBetween,
  eachDate,
  lisbonWallToUtc,
  monthBounds,
  todayLisbon,
  weekdayIndex,
} from '../src/modules/rh/rules.ts'
import type { CellCode } from '../src/modules/rh/schemas.ts'
import {
  confirmMissedShift,
  proposeShiftSwap,
  publishScale,
  readAttendance,
  recordManualAttendance,
  requestVacation,
  saveStaff,
  setOwnPdaPin,
  submitOwnAbsence,
} from '../src/modules/rh/service.ts'
import {
  createCoordinationTicketForTenant,
  createTicket,
  transitionTicket,
  updateSubtaskStatus,
} from '../src/modules/tickets/service.ts'

// ADR-0001 (§11): simulador completo dos 9 módulos, estritamente proibido em produção.
if (process.env.APP_ENV === 'production') {
  console.error('APP_ENV=production; seed demo recusado')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const resetRequested = process.argv.includes('--reset')

loadDotEnv(resolve(root, '.env'))

if (process.env.APP_ENV === 'production') {
  console.error('APP_ENV=production; seed demo recusado')
  process.exit(1)
}

if (!process.env.DATABASE_URL?.trim()) {
  console.error('DATABASE_URL em falta (configure .env ou a variável de ambiente)')
  process.exit(1)
}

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

const GIVEN_NAMES = [
  'Alice', 'Ana', 'Beatriz', 'Carla', 'Daniela', 'Eva', 'Filipa', 'Glória', 'Helena', 'Inês',
  'Joana', 'Leonor', 'Marta', 'Nádia', 'Olívia', 'Patrícia', 'Rita', 'Sara', 'Teresa', 'Vera',
  'Bruno', 'Carlos', 'Duarte', 'Eduardo', 'Filipe', 'Gonçalo', 'Hélder', 'Ivo', 'João', 'Luís',
  'Miguel', 'Nuno', 'Óscar', 'Paulo', 'Rui', 'Simão', 'Tiago', 'Vasco', 'Xavier', 'André',
] as const

const SURNAMES = [
  'Almeida', 'Barbosa', 'Carvalho', 'Dias', 'Esteves', 'Fernandes', 'Gomes', 'Henriques',
] as const

type Shift = 'M' | 'T' | 'N' | 'D' | null
type StayRegime = 'permanente' | 'centro_dia' | 'fim_de_semana'
type RoomKind = 'suite' | 'individual' | 'duplo' | 'triplo'

type YearMonth = { year: number; month: number }

type OperationalStaff = {
  id: string
  badge: string
  prefix: string
  number: number
  fullName: string
  defaultShift: Shift
  dailyShiftMinutes: number
}

type ResidentPlanItem = {
  name: string
  stay: StayRegime
  roomId: string | null
  cents: number
}

const WORK_CELLS = new Set<CellCode>(['M', 'T', 'N', 'D', 'G'])

async function main(): Promise<void> {
  const ready = await bootstrapDatabase(resetRequested)
  if (!ready) {
    await closePool()
    process.exit(1)
  }

  const dates = buildTimeline(todayLisbon())
  const session = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const token = session.token

  // 1. Gestão: identidade, espaços, preçário e aparelho PDA.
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
    launchOn: dates.launchOn,
    visitHoursStart: identity.visitHoursStart,
    visitHoursEnd: identity.visitHoursEnd,
    colors: identity.colors,
  })

  const { spaces, roomTypes, floorId } = await seedSpacesAndPricing(token)
  const registered = await registerDevice(token, { label: 'Quiosque da enfermaria', deviceKind: 'pda' })
  const kiosk = must(registered.devices, (row) => row.label === 'Quiosque da enfermaria', 'quiosque PDA')
  await setDeviceStatus(token, { deviceId: kiosk.id, status: 'authorized' })

  // 2. Clínica & Contratos: 100 permanentes + 2 centro de dia + 1 fim de semana.
  const { residentPlan, residentIds, familyIds, contractIds } = await seedResidentsAndContracts(
    token,
    spaces.rooms,
    roomTypes,
    dates.launchOn,
  )

  // 3. RH: 88 colaboradores operacionais (+ admin = 89), escala dinâmica de 3 meses, ponto e pedidos.
  const { staffIds, operationalStaff } = await seedStaff(token, dates.hiredOn)
  const scaleEntries = await seedScaleAndAttendance(token, operationalStaff, staffIds, dates)

  // 4. Receção / Portaria / Visitas do dia e histórico.
  await seedReception(token, residentPlan, residentIds, familyIds, staffIds, dates)

  // 5. Clínica: prescrições, sinais vitais com alerta e passagem de turno.
  const first = residentPlan[0]!
  const second = residentPlan[1]!
  const third = residentPlan[2]!
  const dayCenter = must(residentPlan, (person) => person.stay === 'centro_dia', 'utente centro de dia')
  const weekend = must(residentPlan, (person) => person.stay === 'fim_de_semana', 'utente fim de semana')
  const firstId = idOf(residentIds, first.name)
  const secondId = idOf(residentIds, second.name)
  const thirdId = idOf(residentIds, third.name)
  const dayId = idOf(residentIds, dayCenter.name)
  const weekendId = idOf(residentIds, weekend.name)

  await prescribeMed(token, { residentId: firstId, name: 'Paracetamol', dose: '500 mg', dueTime: '08:00', sos: false })
  await prescribeMed(token, { residentId: firstId, name: 'Losartan', dose: '50 mg', dueTime: '20:00', sos: false })
  await prescribeMed(token, { residentId: secondId, name: 'Metformina', dose: '850 mg', dueTime: '13:00', sos: false })
  await recordVitals(token, { residentId: firstId, sys: 180, dia: 95, glucose: null, tempTenths: null, note: '' })
  const handover = await prepareHandover(token, { shiftDate: dates.today, shiftCode: 'M' })
  await saveHandover(token, {
    shiftDate: dates.today,
    shiftCode: 'M',
    body: handover.body || 'Passagem da manhã. Um alerta de tensão por confirmar.',
  })

  // 6. Financeiro: faturas reais, pagamentos, extras, compras, stock geral e farmácia do utente.
  await seedFinance(token, {
    first,
    second,
    third,
    firstId,
    secondId,
    dayId,
    weekendId,
    contractIds,
    dates,
  })

  // 7. Estrutura: equipamentos e ordem de manutenção.
  const enfRoom = must(spaces.rooms, (row) => row.code === 'ENF', 'quarto ENF')
  const room101 = must(spaces.rooms, (row) => row.code === '101', 'quarto 101')
  await saveEquipment(token, { id: null, name: 'Cama articulada', serialNo: 'CAMA-101', status: 'operacional', floorId: floorId('1'), roomId: room101.id })
  await saveEquipment(token, { id: null, name: 'Elevador', serialNo: 'ELV-0', status: 'operacional', floorId: floorId('0'), roomId: null })
  await saveEquipment(token, { id: null, name: 'Desfibrilhador', serialNo: 'DESF-1', status: 'operacional', floorId: floorId('-1'), roomId: enfRoom.id })
  await openOrder(token, {
    title: 'Lâmpada da enfermaria',
    description: 'Substituição preventiva de luminária',
    priority: 'normal',
    floorId: floorId('-1'),
    roomId: enfRoom.id,
    equipmentId: null,
  })

  // 8. Tickets: admissão multi-setor com instruções privadas, avaria via PDA e vistoria em confirmação.
  await createTicket(token, {
    templateCode: 'admissao',
    title: `Admissão · ${first.name} · 101`,
    description: 'Admissão com indicações privadas por setor.',
    sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
    sectorInstructions: {
      rececao: 'Validar documento e entregar horário de visitas.',
      financeiro: 'Confirmar contrato e responsável financeiro.',
      manutencao: 'Verificar campainha e cama articulada.',
      enfermagem: 'Confirmar medicação de entrada.',
      cuidados: 'Preparar enxoval e apresentar o turno.',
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
  const firstSubtask = inspection.subtasks[0]
  if (!firstSubtask) throw new Error('a vistoria não tem subtarefa')
  await updateSubtaskStatus(token, { ticketId: inspection.id, subtaskId: firstSubtask.id, status: 'concluida' })
  await transitionTicket(token, { ticketId: inspection.id, nextStatus: 'aguardando_confirmacao' })

  // 9. Credenciais de simulação (estritamente fora de produção).
  const link = await issueInitialPasswordLink('admin')
  await consumePasswordLink(link, 'Admin!2026')

  // 10. Verificação final das contagens e integridade.
  const summary = await verifySimulation(token, dates, operationalStaff.length * dates.scaleDays.length, scaleEntries.length)
  console.log(
    `demo aplicada (${dates.today}): ` +
    `${summary.staff} colaboradores, ${summary.permanente} permanentes, ${summary.centroDia} centro de dia, ${summary.fimDeSemana} fim de semana, ` +
    `${summary.floors} pisos, ${summary.monthlyCents} cêntimos/mês, ${summary.scaleMonths} meses na escala (${summary.scaleCells} células), ` +
    `${summary.closedGates} portarias fechadas, ${summary.openGates} em aberto, ${summary.visits} visitas/saídas, ` +
    `${summary.invoices} faturas (${summary.payments} pagamentos), ${summary.pendingOvertime} extra pendente, ` +
    `${summary.tickets} tickets, ${summary.alerts} alertas, ${summary.orders} ordens.`,
  )
  console.log('Credenciais QA: admin / Admin!2026 · PIN PDA CM01: 1357 · CT01: 2468')
  await closePool()
}

type Timeline = {
  today: string
  launchOn: string
  hiredOn: string
  prevMonth: YearMonth
  currMonth: YearMonth
  nextMonth: YearMonth
  scaleMonths: YearMonth[]
  scaleStart: string
  scaleEnd: string
  scaleDays: string[]
  lateDay: string
  missedDay: string
  cutoffBoundaryDay: string
  swapDay: string
  vacationStart: string
  vacationEnd: string
  secondVacationStart: string
  secondVacationEnd: string
  sickStart: string
  sickEnd: string
  billNumber: string
  billIssuedOn: string
  billDueOn: string
}

function buildTimeline(today: string): Timeline {
  const currMonth: YearMonth = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }
  const prevMonth = shiftMonth(currMonth, -1)
  const nextMonth = shiftMonth(currMonth, 1)
  const launchMonth = shiftMonth(currMonth, -3)
  const hiredMonth = shiftMonth(currMonth, -11)
  const scaleStart = monthBounds(prevMonth.year, prevMonth.month).start
  const scaleEnd = monthBounds(nextMonth.year, nextMonth.month).end
  const currBounds = monthBounds(currMonth.year, currMonth.month)
  const cutoffBoundaryDay = computePayrollWindow(currMonth.year, currMonth.month, 20).periodStart
  const vacationStart = nextWeekday(addIsoDays(today, 6), 1)
  const vacationEnd = addIsoDays(vacationStart, 4)
  const secondVacationStart = nextWeekday(addIsoDays(vacationEnd, 1), 1)
  const secondVacationEnd = addIsoDays(secondVacationStart, 2)
  const sickStart = nextWeekday(addIsoDays(today, 6), 1)
  const sickEnd = addIsoDays(sickStart, 1)
  return {
    today,
    launchOn: monthBounds(launchMonth.year, launchMonth.month).start,
    hiredOn: monthBounds(hiredMonth.year, hiredMonth.month).start,
    prevMonth,
    currMonth,
    nextMonth,
    scaleMonths: [prevMonth, currMonth, nextMonth],
    scaleStart,
    scaleEnd,
    scaleDays: eachDate(scaleStart, scaleEnd),
    lateDay: addIsoDays(today, -1),
    missedDay: addIsoDays(today, -2),
    cutoffBoundaryDay,
    swapDay: addIsoDays(today, 4),
    vacationStart,
    vacationEnd,
    secondVacationStart,
    secondVacationEnd,
    sickStart,
    sickEnd,
    billNumber: `SIM-${currMonth.year}-${String(currMonth.month).padStart(2, '0')}`,
    billIssuedOn: currBounds.start,
    billDueOn: currBounds.end,
  }
}

async function bootstrapDatabase(reset: boolean): Promise<boolean> {
  const pool = getPool()
  const client = await pool.connect()
  try {
    if (reset) {
      await client.query('BEGIN')
      try {
        await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
        await client.query('COMMIT')
        console.log('base de dados limpa (--reset)')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }

    const schemaCheck = await client.query<{ reg: string | null }>('SELECT to_regclass($1) AS reg', ['public.facilities'])
    if (!schemaCheck.rows[0]?.reg) {
      const migrationSql = readFileSync(resolve(root, 'db/migrations/0001_initial.sql'), 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(migrationSql)
        await client.query('COMMIT')
        console.log('migração 0001 aplicada automaticamente')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }

    const facilitiesCheck = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM facilities')
    if (Number(facilitiesCheck.rows[0]?.n) === 0) {
      const seedSql = readFileSync(resolve(root, 'db/seed/0001_minimo.sql'), 'utf8')
      await client.query('BEGIN')
      try {
        await client.query(seedSql)
        await client.query('COMMIT')
        console.log('seed mínimo aplicado automaticamente')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }
  } finally {
    client.release()
  }

  const existing = await pool.query<{ residents: string; staff: string }>(
    `SELECT
       (SELECT count(*) FROM residents WHERE facility_id = $1)::text AS residents,
       (SELECT count(*) FROM staff WHERE facility_id = $1 AND active = TRUE)::text AS staff`,
    [FACILITY_ID],
  )
  const hasSimulation = Number(existing.rows[0]?.residents) > 0 || Number(existing.rows[0]?.staff) > 1
  if (hasSimulation) {
    console.error('já existem dados de simulação; use --reset para recriar do zero (fora de produção)')
    return false
  }
  return true
}

async function seedSpacesAndPricing(token: string) {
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
    spaces = await saveFloor(token, {
      id: null,
      floorTypeId: floor.type,
      code: floor.code,
      name: floor.name,
      sortOrder: floor.order,
    })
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

  const pricing = await saveResidentType(token, {
    id: null,
    name: 'Acolhimento permanente',
    description: 'Estadia contínua',
    active: true,
  })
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

  return { spaces, roomTypes: { roomPlan, typeOf, residentTypeId: residentType.id }, floorId }
}

async function seedResidentsAndContracts(
  token: string,
  rooms: readonly { id: string; code: string }[],
  meta: {
    roomPlan: { floor: string; kind: RoomKind; codes: string[] }[]
    typeOf: Record<RoomKind, { id: string; capacity: number; cents: number }>
    residentTypeId: string
  },
  admittedOn: string,
) {
  const beds: { roomId: string; cents: number }[] = []
  for (const plan of meta.roomPlan) {
    const type = meta.typeOf[plan.kind]
    for (const code of plan.codes) {
      const room = must(rooms, (row) => row.code === code, `quarto ${code}`)
      const people = code === '310' ? 2 : code >= '411' && code <= '417' ? 0 : type.capacity
      for (let seat = 0; seat < people; seat += 1) beds.push({ roomId: room.id, cents: type.cents })
    }
  }
  if (beds.length !== 100) throw new Error(`a planta devia ter 100 camas e tem ${beds.length}`)

  const residentPlan: ResidentPlanItem[] = beds.map((bed, index) => ({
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
  for (const person of residentPlan) {
    const board = await saveResident(token, {
      id: null,
      fullName: person.name,
      title: '',
      birthDate: '',
      taxId: '',
      healthNumber: '',
      idDocument: '',
      admittedOn,
      status: 'ativo',
      dischargedOn: '',
      stayRegime: person.stay,
      roomId: person.roomId,
      residentTypeId: meta.residentTypeId,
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
    const saved = must(board.residents, (row) => row.fullName === person.name, `utente ${person.name}`)
    residentIds.set(person.name, saved.id)
    const primaryFamily = saved.families[0]
    if (primaryFamily) familyIds.set(person.name, primaryFamily.id)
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
  const contractIds = new Map<string, string>()
  console.log('a gravar contratos')
  for (const person of residentPlan) {
    const board = await saveContract(token, {
      id: null,
      residentId: idOf(residentIds, person.name),
      templateId,
      startsOn: admittedOn,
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
    const saved = must(board.contracts, (row) => row.residentName === person.name && row.status === 'ativo', `contrato ${person.name}`)
    contractIds.set(person.name, saved.id)
  }

  return { residentPlan, residentIds, familyIds, contractIds }
}

async function seedStaff(token: string, hiredOn: string) {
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
  const operationalStaff: OperationalStaff[] = []
  let staffIndex = 0
  console.log('a gravar equipa operacional')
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
        hiredOn,
        defaultShift: post.shift,
        dailyShiftMinutes: post.minutes,
        vacationLeft: 22,
        vacationPrevious: 0,
        baseSalaryCents: null,
        username: '',
      })
      const saved = must(board.staff, (row) => row.badgeCode === badge, `colaborador ${badge}`)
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
  return { staffIds, operationalStaff }
}

async function seedScaleAndAttendance(
  token: string,
  operationalStaff: readonly OperationalStaff[],
  staffIds: Map<string, string>,
  dates: Timeline,
) {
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

  const scaleOverrides = new Map<string, CellCode>([
    [`CM01|${dates.lateDay}`, 'M'],
    [`CM02|${dates.missedDay}`, 'M'],
    [`CM05|${dates.lateDay}`, 'M'],
    [`CM06|${dates.cutoffBoundaryDay}`, 'M'],
    [`CT02|${dates.lateDay}`, 'T'],
    [`CM03|${dates.swapDay}`, 'M'],
    [`CM04|${dates.swapDay}`, 'DSR'],
    [`EN01|${dates.sickStart}`, 'M'],
    [`EN01|${dates.sickEnd}`, 'M'],
    [`PD01|${dates.today}`, 'D'],
    [`CM01|${dates.today}`, 'M'],
    [`EN01|${dates.today}`, 'M'],
    [`CZ01|${dates.today}`, 'D'],
  ])

  const scaleEntries: {
    staffId: string
    badge: string
    fullName: string
    dailyShiftMinutes: number
    workDate: string
    cellCode: CellCode
  }[] = []
  for (const person of operationalStaff) {
    for (const workDate of dates.scaleDays) {
      const dayIndex = daysBetween(dates.scaleStart, workDate)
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

  console.log(`a gravar escala (${scaleEntries.length} células em 3 meses)`)
  await withTransaction(async (tx) => {
    // ADR-0001 (§2, §4): escala de 3 meses gravada em transação única no lar do contexto.
    for (const item of dates.scaleMonths) {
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
  await publishScale(token, dates.prevMonth)
  await publishScale(token, dates.currMonth)

  const skipHistoryAttendance = new Set([
    `CM01|${dates.lateDay}`,
    `CM02|${dates.missedDay}`,
    `CM05|${dates.lateDay}`,
    `CM06|${dates.cutoffBoundaryDay}`,
    `CT02|${dates.lateDay}`,
  ])
  const passDays: string[] = []
  const staffIdsArg: string[] = []
  const staffNamesArg: string[] = []
  const openedAtsArg: string[] = []
  const closedAtsArg: string[] = []
  for (const entry of scaleEntries) {
    if (entry.workDate > dates.lateDay) continue
    if (!WORK_CELLS.has(entry.cellCode)) continue
    if (skipHistoryAttendance.has(`${entry.badge}|${entry.workDate}`)) continue
    const win = shiftWindow(entry.cellCode, entry.dailyShiftMinutes)
    passDays.push(entry.workDate)
    staffIdsArg.push(entry.staffId)
    staffNamesArg.push(entry.fullName)
    openedAtsArg.push(lisbonWallToUtc(entry.workDate, win.inTime).toISOString())
    closedAtsArg.push(lisbonWallToUtc(win.endsNextDay ? addIsoDays(entry.workDate, 1) : entry.workDate, win.outTime).toISOString())
  }

  console.log(`a gravar histórico de portaria/ponto (${passDays.length} movimentos fechados até ${dates.lateDay})`)
  await withTransaction(async (tx) => {
    // ADR-0001 (§2, §4): histórico fechado de portaria e ponto gravado em transação única.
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

  await recordManualAttendance(token, {
    staffId: cm01,
    workDate: dates.lateDay,
    clockInTime: '08:25',
    clockOutTime: '16:00',
    endsNextDay: false,
    breakMinutes: 0,
    reason: 'Atraso de 25 minutos',
    source: 'manual',
  })
  await confirmMissedShift(token, { staffId: cm02, workDate: dates.missedDay })
  await confirmMissedShift(token, { staffId: cm06, workDate: dates.cutoffBoundaryDay })
  await recordManualAttendance(token, {
    staffId: ct02,
    workDate: dates.lateDay,
    clockInTime: '15:00',
    clockOutTime: '23:45',
    endsNextDay: false,
    breakMinutes: 0,
    reason: 'Prolongamento de turno na portaria (+45 min)',
    source: 'portaria',
  })
  const ct02Name = must(operationalStaff, (person) => person.id === ct02, 'CT02').fullName
  await withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO gate_passes (facility_id, pass_day, person_kind, person_id, person_name, opened_at, closed_at, note, recorded_by)
       VALUES ($1, $2::date, 'staff', $3::uuid, $4, $5::timestamptz, $6::timestamptz, 'Prolongamento de turno (+45 min)', $7::uuid)`,
      [
        FACILITY_ID,
        dates.lateDay,
        ct02,
        ct02Name,
        lisbonWallToUtc(dates.lateDay, '15:00').toISOString(),
        lisbonWallToUtc(dates.lateDay, '23:45').toISOString(),
        ADMIN_ID,
      ],
    )
  })

  const proofPdf = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF').toString('base64')
  await submitOwnAbsence({ facilityId: FACILITY_ID, staffId: en01 }, {
    startsOn: dates.sickStart,
    endsOn: dates.sickEnd,
    kind: 'baixa_medica',
    notes: 'Baixa pendente com comprovativo',
    attachmentName: 'comprovativo-baixa.pdf',
    attachmentMime: 'application/pdf',
    attachmentBase64: proofPdf,
  })
  await requestVacation(token, { staffId: cm10, startsOn: dates.vacationStart, endsOn: dates.vacationEnd })
  await requestVacation(token, { staffId: ct10, startsOn: dates.secondVacationStart, endsOn: dates.secondVacationEnd })
  await proposeShiftSwap(token, { proposerId: cm03, colleagueId: cm04, workDate: dates.swapDay })
  await setOwnPdaPin({ facilityId: FACILITY_ID, staffId: cm01 }, { pin: '1357', confirm: '1357' })
  await setOwnPdaPin({ facilityId: FACILITY_ID, staffId: ct01 }, { pin: '2468', confirm: '2468' })

  return scaleEntries
}

async function seedReception(
  token: string,
  residentPlan: readonly ResidentPlanItem[],
  residentIds: Map<string, string>,
  familyIds: Map<string, string>,
  staffIds: Map<string, string>,
  dates: Timeline,
) {
  for (const gate of [
    { staffId: idOf(staffIds, 'PD01'), note: 'Entrada do porteiro' },
    { staffId: idOf(staffIds, 'CM01'), note: 'Entrada turno manhã' },
    { staffId: idOf(staffIds, 'EN01'), note: 'Entrada enfermagem' },
    { staffId: idOf(staffIds, 'CZ01'), note: 'Entrada cozinha' },
  ]) {
    await openStaffGate(token, gate)
  }

  const r = (index: number) => residentPlan[index]!
  await openResidentGate(token, { residentId: idOf(residentIds, r(0).name), note: `Saída com Familiar ${r(0).name} (almoço em família)` })
  await registerWalkIn(token, {
    residentId: idOf(residentIds, r(1).name),
    familyId: idOf(familyIds, r(1).name),
    visitorName: `Familiar ${r(1).name}`,
    note: 'Visita familiar da manhã',
  })
  await registerWalkIn(token, {
    residentId: idOf(residentIds, r(2).name),
    familyId: null,
    visitorName: 'Padre Manuel Antunes',
    note: 'Visita pastoral da tarde',
  })

  const v4Name = `Familiar ${r(3).name}`
  const visitBoard4 = await requestVisit(token, {
    residentId: idOf(residentIds, r(3).name),
    familyId: idOf(familyIds, r(3).name),
    visitorName: v4Name,
    kind: 'visita',
    scheduledAt: `${dates.today}T15:00`,
    notes: 'Visita familiar agendada para a tarde',
  })
  const v4 = must(visitBoard4.visits, (row) => row.visitorName === v4Name && row.status === 'pedido' && row.kind === 'visita', 'visita agendada')
  await approveVisit(token, { visitId: v4.id })

  const v5Name = `Familiar ${r(4).name}`
  const visitBoard5 = await requestVisit(token, {
    residentId: idOf(residentIds, r(4).name),
    familyId: idOf(familyIds, r(4).name),
    visitorName: v5Name,
    kind: 'saida',
    scheduledAt: `${dates.today}T16:00`,
    notes: 'Saída de fim de tarde com familiar',
  })
  const v5 = must(visitBoard5.visits, (row) => row.visitorName === v5Name && row.status === 'pedido' && row.kind === 'saida', 'saída agendada')
  await approveVisit(token, { visitId: v5.id })

  await requestVisit(token, {
    residentId: idOf(residentIds, r(5).name),
    familyId: idOf(familyIds, r(5).name),
    visitorName: `Familiar ${r(5).name}`,
    kind: 'visita',
    scheduledAt: `${addIsoDays(dates.today, 1)}T11:00`,
    notes: 'Pedido de visita familiar para amanhã',
  })
  await requestVisit(token, {
    residentId: idOf(residentIds, r(6).name),
    familyId: idOf(familyIds, r(6).name),
    visitorName: `Familiar ${r(6).name}`,
    kind: 'saida',
    scheduledAt: `${addIsoDays(dates.today, 2)}T10:30`,
    notes: 'Pedido de saída para consulta e almoço em família',
  })

  const historyVisits = [
    { day: dates.missedDay, person: r(2), kind: 'visita' as const, personKind: 'family' as const, start: '10:30', end: '11:45', note: 'Visita familiar concluída' },
    { day: dates.missedDay, person: r(3), kind: 'saida' as const, personKind: 'resident' as const, start: '12:00', end: '16:30', note: 'Saída com familiar concluída' },
    { day: dates.lateDay, person: r(4), kind: 'visita' as const, personKind: 'family' as const, start: '15:00', end: '16:15', note: 'Visita familiar concluída' },
    { day: dates.lateDay, person: r(7), kind: 'saida' as const, personKind: 'resident' as const, start: '11:00', end: '15:00', note: 'Saída com familiar concluída' },
  ]
  await withTransaction(async (tx) => {
    for (const item of historyVisits) {
      const residentId = idOf(residentIds, item.person.name)
      const familyId = idOf(familyIds, item.person.name)
      const visitorName = `Familiar ${item.person.name}`
      const openedAt = lisbonWallToUtc(item.day, item.start).toISOString()
      const closedAt = lisbonWallToUtc(item.day, item.end).toISOString()
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO visits (facility_id, resident_id, family_id, visitor_name, kind, scheduled_at, status, notes, decided_by)
         VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6::timestamptz, 'saiu', $7, $8::uuid)
         RETURNING id`,
        [FACILITY_ID, residentId, familyId, visitorName, item.kind, openedAt, item.note, ADMIN_ID],
      )
      const visitId = inserted[0]?.id
      if (!visitId) throw new Error('visita histórica não gravada')
      const personId = item.personKind === 'family' ? familyId : residentId
      const personLabel = item.personKind === 'family' ? visitorName : item.person.name
      await tx.query(
        `INSERT INTO gate_passes (facility_id, pass_day, person_kind, person_id, person_name, visit_id, opened_at, closed_at, note, recorded_by)
         VALUES ($1, $2::date, $3, $4::uuid, $5, $6::uuid, $7::timestamptz, $8::timestamptz, $9, $10::uuid)`,
        [FACILITY_ID, item.day, item.personKind, personId, personLabel, visitId, openedAt, closedAt, item.note, ADMIN_ID],
      )
    }
  })
}

async function seedFinance(
  token: string,
  input: {
    first: ResidentPlanItem
    second: ResidentPlanItem
    third: ResidentPlanItem
    firstId: string
    secondId: string
    dayId: string
    weekendId: string
    contractIds: Map<string, string>
    dates: Timeline
  },
) {
  // Faturas e pagamentos reais (1 paga na totalidade, 1 parcial, 1 em aberto).
  const firstBilling = await issueFromContract(token, {
    contractId: idOf(input.contractIds, input.first.name),
    refYear: input.dates.prevMonth.year,
    refMonth: input.dates.prevMonth.month,
    kind: 'mensalidade',
  })
  const firstInvoice = must(
    firstBilling.invoices,
    (row) =>
      row.residentName === input.first.name &&
      row.docType === 'fatura' &&
      row.refYear === input.dates.prevMonth.year &&
      row.refMonth === input.dates.prevMonth.month &&
      row.status === 'emitida',
    'fatura do mês anterior',
  )
  await registerPayment(token, {
    invoiceId: firstInvoice.id,
    amountCents: firstInvoice.totalCents,
    method: 'transferencia',
    notes: 'Liquidação total da mensalidade anterior',
  })

  const secondBilling = await issueFromContract(token, {
    contractId: idOf(input.contractIds, input.second.name),
    refYear: input.dates.currMonth.year,
    refMonth: input.dates.currMonth.month,
    kind: 'mensalidade',
  })
  const secondInvoice = must(
    secondBilling.invoices,
    (row) =>
      row.residentName === input.second.name &&
      row.docType === 'fatura' &&
      row.refYear === input.dates.currMonth.year &&
      row.refMonth === input.dates.currMonth.month &&
      row.status === 'emitida',
    'fatura parcial do mês atual',
  )
  await registerPayment(token, {
    invoiceId: secondInvoice.id,
    amountCents: Math.floor(secondInvoice.totalCents / 2),
    method: 'mbway',
    notes: 'Pagamento parcial simulado',
  })

  await issueFromContract(token, {
    contractId: idOf(input.contractIds, input.third.name),
    refYear: input.dates.currMonth.year,
    refMonth: input.dates.currMonth.month,
    kind: 'mensalidade',
  })

  // Catálogo de extras e lançamentos pendentes na data de hoje.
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
  const makeCharge = (residentId: string, name: string, unitCents: number) => ({
    residentId,
    catalogItemId: idOf(extraIds, name),
    chargeDate: input.dates.today,
    description: name,
    quantityMilli: 1000,
    unitCents,
    taxRateBps: 0,
    exemptionReason: '',
  })
  await saveCharge(token, makeCharge(input.dayId, 'Cabeleireiro', 1_500))
  await saveCharge(token, makeCharge(input.dayId, 'Refeição avulsa', 800))
  await saveCharge(token, makeCharge(input.firstId, 'Podologia', 1_800))
  await saveCharge(token, makeCharge(input.weekendId, 'Diária extra', 2_500))

  // Stock geral, compra faturada e farmácia individual de utentes.
  const diaper = await saveItem(token, { id: null, sku: '', name: 'Fralda adulta', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 35 })
  const cream = await saveItem(token, { id: null, sku: '', name: 'Creme de pele 200 ml', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 320 })
  const gloves = await saveItem(token, { id: null, sku: '', name: 'Luvas', category: 'higiene', unit: 'cx', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
  const material = await saveItem(token, { id: null, sku: '', name: 'Material interno', category: 'outros', unit: 'un', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
  const diaperId = must(diaper.items, (row) => row.name === 'Fralda adulta', 'fralda').id
  const creamId = must(cream.items, (row) => row.name === 'Creme de pele 200 ml', 'creme').id
  await adjustStock(token, { supplyItemId: must(gloves.items, (row) => row.name === 'Luvas', 'luvas').id, quantityDeltaMilli: 10_000, reason: 'Stock inicial de trabalho' })
  await adjustStock(token, { supplyItemId: must(material.items, (row) => row.name === 'Material interno', 'material').id, quantityDeltaMilli: 5_000, reason: 'Stock inicial de trabalho' })

  const supplier = await saveSupplier(token, { name: 'Higiene do Lar', taxId: '', phone: '', email: '', category: 'higiene' })
  const supplierId = must(supplier.suppliers, (row) => row.name === 'Higiene do Lar', 'fornecedor').id
  const notes = `Compra mensal ${input.dates.billNumber}`
  const draft = await createPurchase(token, {
    supplierId,
    notes,
    items: [
      { supplyItemId: diaperId, description: 'Fralda adulta', quantityMilli: 40_000, estUnitCents: 35 },
      { supplyItemId: creamId, description: 'Creme de pele 200 ml', quantityMilli: 4_000, estUnitCents: 320 },
    ],
  })
  const request = must(draft.requests, (row) => row.notes === notes, 'pedido de compra')
  await submitPurchase(token, { requestId: request.id, note: '' })
  await approvePurchase(token, { requestId: request.id, note: 'Aprovação da simulação' })
  await registerSupplierBill(token, {
    requestId: request.id,
    invoiceNumber: input.dates.billNumber,
    issuedOn: input.dates.billIssuedOn,
    dueOn: input.dates.billDueOn,
  })

  for (const residentId of [input.firstId, input.secondId]) {
    await receiveResidentGoods(token, residentGoods(residentId, 'Creme da família', 'higiene', 'familia', 0, false, null, ''))
    await receiveResidentGoods(token, residentGoods(residentId, 'Pomada do utente', 'medicacao', 'farmacia_utente', 200, true, null, ''))
    await receiveResidentGoods(token, residentGoods(residentId, 'Xarope do lar', 'medicacao', 'farmacia_lar', 300, true, supplierId, `FT-${input.dates.billNumber}`))
  }
}

async function verifySimulation(token: string, dates: Timeline, expectedScaleCells: number, builtScaleCells: number) {
  if (builtScaleCells !== expectedScaleCells) {
    throw new Error(`escala inconsistente: esperava ${expectedScaleCells} células e gerou ${builtScaleCells}`)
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
    invoices: string
    payments: string
    tickets: string
    alerts: string
    orders: string
    admin_password_ok: boolean
    pin_count: string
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
       (SELECT count(*) FROM scale_cells WHERE facility_id = $1 AND work_date BETWEEN $2::date AND $3::date) AS scale_cells,
       (SELECT count(*) FROM scale_cells WHERE facility_id = $1 AND is_rectified = TRUE) AS rectified_cells,
       (SELECT count(*) FROM visits WHERE facility_id = $1) AS visits,
       (SELECT count(*) FROM gate_passes WHERE facility_id = $1 AND closed_at IS NULL) AS open_gates,
       (SELECT count(*) FROM gate_passes WHERE facility_id = $1 AND closed_at IS NOT NULL) AS closed_gates,
       (SELECT count(*) FROM overtime_requests WHERE facility_id = $1 AND status = 'pendente_aprovacao') AS pending_overtime,
       (SELECT count(*) FROM invoices WHERE facility_id = $1) AS invoices,
       (SELECT count(*) FROM payments WHERE facility_id = $1) AS payments,
       (SELECT count(*) FROM tickets WHERE facility_id = $1) AS tickets,
       (SELECT count(*) FROM alerts WHERE facility_id = $1) AS alerts,
       (SELECT count(*) FROM maintenance_orders WHERE facility_id = $1) AS orders,
       EXISTS (
         SELECT 1 FROM staff_logins
         WHERE facility_id = $1 AND username = 'admin' AND password_hash IS NOT NULL
       ) AS admin_password_ok,
       (SELECT count(*) FROM staff WHERE facility_id = $1 AND badge_code IN ('CM01', 'CT01') AND pda_pin_hash IS NOT NULL) AS pin_count`,
    [FACILITY_ID, dates.scaleStart, dates.scaleEnd],
  )
  const row = counts.rows[0]
  if (!row) throw new Error('contagem vazia na verificação final')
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
    invoices: Number(row.invoices),
    payments: Number(row.payments),
    tickets: Number(row.tickets),
    alerts: Number(row.alerts),
    orders: Number(row.orders),
    adminPasswordOk: row.admin_password_ok,
    pinCount: Number(row.pin_count),
  }

  if (
    summary.staff !== 89 ||
    summary.permanente !== 100 ||
    summary.centroDia !== 2 ||
    summary.fimDeSemana !== 1 ||
    summary.floors !== 6 ||
    summary.monthlyCents !== 11_240_000 ||
    summary.scaleMonths !== 3 ||
    summary.scaleCells !== expectedScaleCells ||
    summary.rectifiedCells !== 0 ||
    summary.visits !== 11 ||
    summary.openGates !== 7 ||
    summary.pendingOvertime < 1 ||
    summary.invoices < 3 ||
    summary.payments < 2 ||
    summary.tickets < 3 ||
    summary.alerts < 1 ||
    summary.orders < 1 ||
    !summary.adminPasswordOk ||
    summary.pinCount !== 2
  ) {
    throw new Error(`contagens inesperadas: ${JSON.stringify(summary)}`)
  }

  const prevAttendance = await readAttendance(token, {
    refYear: dates.prevMonth.year,
    refMonth: dates.prevMonth.month,
  })
  if (prevAttendance.closing !== null || prevAttendance.divergences.length !== 0) {
    throw new Error(
      `folha do mês anterior devia estar aberta e sem divergências: closing=${prevAttendance.closing?.status ?? 'null'}, divergences=${prevAttendance.divergences.length}`,
    )
  }

  return summary
}

function loadDotEnv(filePath: string): void {
  if (!existsSync(filePath)) return
  const content = readFileSync(filePath, 'utf8')
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    if (!key || key in process.env) continue
    let value = line.slice(idx + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

function shiftMonth(base: YearMonth, delta: number): YearMonth {
  const total = base.year * 12 + (base.month - 1) + delta
  return { year: Math.floor(total / 12), month: (total % 12) + 1 }
}

function nextWeekday(from: string, weekday: number): string {
  let cursor = from
  for (let step = 0; step < 21; step += 1) {
    cursor = addIsoDays(cursor, 1)
    if (weekdayIndex(cursor) === weekday) return cursor
  }
  return cursor
}

function personName(index: number): string {
  const given = GIVEN_NAMES[index % GIVEN_NAMES.length] ?? 'Pessoa'
  const surname = SURNAMES[Math.floor(index / GIVEN_NAMES.length) % SURNAMES.length] ?? 'Silva'
  return `${given} ${surname}`
}

function codes(from: number, to: number): string[] {
  const list: string[] = []
  for (let code = from; code <= to; code += 1) list.push(String(code))
  return list
}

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

function residentGoods(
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

await main()
