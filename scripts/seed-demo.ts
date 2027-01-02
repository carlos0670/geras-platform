import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { consumePasswordLink, issueInitialPasswordLink } from '../src/core/auth/password-link.ts'
import { createSession } from '../src/core/auth/session-middleware.ts'
import { closePool, getPool, withTransaction } from '../src/core/db/index.ts'
import {
  approveHandover,
  listAlerts,
  prepareHandover,
  prescribeMed,
  recordFieldCareForTenant,
  recordVitals,
  resolveAlert,
  saveHandover,
  saveResident,
} from '../src/modules/clinica/service.ts'
import {
  completeOrder,
  issueOrderStock,
  openOrder,
  openOrderPayable,
  saveEquipment,
  startOrder,
} from '../src/modules/estrutura/service.ts'
import {
  adjustStock,
  approvePurchase,
  createPurchase,
  closeAccounting,
  exportAccountingClosings,
  paySupplierBill,
  readBilling,
  readPurchases,
  receiveResidentGoods,
  registerDirectBill,
  registerPayment,
  registerSupplierBill,
  saveCharge,
  saveContract,
  saveItem,
  saveRecurringCharge,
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
  addIsoDays,
  assertManualCell,
  computePayrollWindow,
  daysBetween,
  eachDate,
  lisbonWallToUtc,
  monthBounds,
  payrollRefForDate,
  todayLisbon,
  weekdayIndex,
} from '../src/modules/rh/rules.ts'
import type { CellCode } from '../src/modules/rh/schemas.ts'
import {
  acceptShiftSwap,
  approveAttendance,
  approveVacation,
  closeTimesheet,
  confirmMissedShift,
  confirmShiftSwap,
  decideOvertime,
  proposeShiftSwap,
  publishScale,
  readAttendance,
  recordAttendanceForTenant,
  rectifyAttendance,
  refuseVacation,
  requestVacation,
  reviewAbsence,
  saveStaff,
  setOwnPdaPin,
  submitOwnAbsence,
} from '../src/modules/rh/service.ts'
import {
  confirmTicketClosure,
  createCoordinationTicketForTenant,
  createTicket,
  readTicketDetail,
  transitionTicket,
  updateSubtaskStatus,
} from '../src/modules/tickets/service.ts'

// Simulador autocontido dos 9 módulos, estritamente proibido em produção.
if (process.env.APP_ENV === 'production') {
  console.error('APP_ENV=production; seed demo recusado')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const resetRequested = process.argv.includes('--reset')
const withPending = process.argv.includes('--with-pending')

loadDotEnv(resolve(root, '.env'))

if (process.env.APP_ENV === 'production') {
  console.error('APP_ENV=production; seed demo recusado')
  process.exit(1)
}

if (!process.env.DATABASE_URL?.trim()) {
  console.error('DATABASE_URL em falta (configure .env ou a variável de ambiente)')
  process.exit(1)
}

if (!process.env.SECRETS_MASTER_KEY?.trim()) {
  process.env.SECRETS_MASTER_KEY = Buffer.alloc(32, 0x47).toString('base64')
}

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const CUTOFF_DAY = 20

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

type Timeline = {
  today: string
  historyEnd: string
  launchOn: string
  hiredOn: string
  prevMonth: YearMonth
  currMonth: YearMonth
  nextMonth: YearMonth
  scaleMonths: YearMonth[]
  scaleStart: string
  scaleEnd: string
  scaleDays: string[]
  currPayroll: YearMonth
  lastClosedPayroll: YearMonth
  lastClosedWindow: { periodStart: string; periodEnd: string }
  attendanceStart: string
  closedMissedDay: string
  closedSickStart: string
  closedSickEnd: string
  closedOvertimeDay: string
  closedManualDay1: string
  closedManualDay2: string
  closedRectifyDay: string
  swapDay: string
  vacationStart: string
  vacationEnd: string
  secondVacationStart: string
  secondVacationEnd: string
  pendingVacationStart: string
  pendingVacationEnd: string
  visitDay1: string
  visitDay2: string
  billIssuedOn: string
  billDueOn: string
  docTag: string
}

const WORK_CELLS = new Set<CellCode>(['M', 'T', 'N', 'D', 'G'])

async function main(): Promise<void> {
  const ready = await bootstrapDatabase(resetRequested)
  if (!ready) {
    await closePool()
    process.exit(1)
  }

  const dates = buildTimeline(todayLisbon())
  const adminSession = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const adminToken = adminSession.token

  // 1. Gestão: identidade, espaços, preçário e aparelho PDA autorizado.
  const identity = await readFacilityIdentity(adminToken)
  await saveFacilityIdentity(adminToken, {
    name: 'Lar Pinheiro Manso',
    legalName: identity.legalName ?? 'Pinheiro Manso — Residência Sénior, Lda.',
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

  const { spaces, roomTypes, floorId } = await seedSpacesAndPricing(adminToken)
  const registered = await registerDevice(adminToken, { label: 'Quiosque da enfermaria', deviceKind: 'pda' })
  const kiosk = must(registered.devices, (row) => row.label === 'Quiosque da enfermaria', 'quiosque PDA')
  await setDeviceStatus(adminToken, { deviceId: kiosk.id, status: 'authorized' })

  // 2. Clínica & Contratos: 100 permanentes + 2 centro de dia + 1 fim de semana.
  const { residentPlan, residentIds, familyIds, contractIds } = await seedResidentsAndContracts(
    adminToken,
    spaces.rooms,
    roomTypes,
    dates.launchOn,
  )

  // 3. RH: 88 colaboradores operacionais (+ admin único = 89), escala de 3 meses, ponto histórico fechado até ontem.
  const { staffIds, operationalStaff } = await seedStaff(adminToken, dates.hiredOn)
  const dtId = idOf(staffIds, 'DT01')
  const dtSession = await createSession({ facilityId: FACILITY_ID, staffId: dtId, area: 'work' })
  const dtToken = dtSession.token

  const scaleCellsCount = await seedScaleAndAttendance(
    adminToken,
    dtToken,
    operationalStaff,
    staffIds,
    dates,
    withPending,
  )

  // 4. Receção: histórico fechado de visitas e passagens (ou pendentes opcionais).
  await seedReception(adminToken, residentPlan, residentIds, familyIds, dates)

  // 5. Clínica & PDA: prescrições, sinais vitais (alerta resolvido em modo padrão), passagem aprovada e eventos PDA.
  const first = residentPlan[0]!
  const second = residentPlan[1]!
  const third = residentPlan[2]!
  const fourth = residentPlan[3]!
  const dayCenter = must(residentPlan, (person) => person.stay === 'centro_dia', 'utente centro de dia')
  const weekend = must(residentPlan, (person) => person.stay === 'fim_de_semana', 'utente fim de semana')
  const firstId = idOf(residentIds, first.name)
  const secondId = idOf(residentIds, second.name)
  const thirdId = idOf(residentIds, third.name)
  const fourthId = idOf(residentIds, fourth.name)
  const dayId = idOf(residentIds, dayCenter.name)
  const weekendId = idOf(residentIds, weekend.name)

  await prescribeMed(adminToken, { residentId: firstId, name: 'Paracetamol', dose: '500 mg', dueTime: '08:00', sos: false })
  await prescribeMed(adminToken, { residentId: firstId, name: 'Losartan', dose: '50 mg', dueTime: '20:00', sos: false })
  await prescribeMed(adminToken, { residentId: secondId, name: 'Metformina', dose: '850 mg', dueTime: '13:00', sos: false })
  await recordVitals(adminToken, { residentId: firstId, sys: 180, dia: 95, glucose: null, tempTenths: null, note: 'Controlo matinal' })

  await recordFieldCareForTenant(
    { facilityId: FACILITY_ID, staffId: idOf(staffIds, 'CM01') },
    {
      residentId: firstId,
      source: 'pda_kiosk',
      kind: 'higiene',
      summary: 'Higiene matinal concluída sem intercorrências.',
      clientEventUuid: randomUUID(),
      occurredAt: lisbonWallToUtc(dates.historyEnd, '08:30').toISOString(),
    },
  )
  await recordFieldCareForTenant(
    { facilityId: FACILITY_ID, staffId: idOf(staffIds, 'CT01') },
    {
      residentId: secondId,
      source: 'pda_kiosk',
      kind: 'refeicao',
      summary: 'Almoço completo; boa hidratação.',
      clientEventUuid: randomUUID(),
      occurredAt: lisbonWallToUtc(dates.historyEnd, '13:15').toISOString(),
    },
  )

  if (!withPending) {
    const alertBoard = await listAlerts(adminToken)
    for (const alert of alertBoard.alerts) {
      if (alert.status === 'aberto' || alert.status === 'visto') {
        await resolveAlert(adminToken, { alertId: alert.id, status: 'resolvido' })
      }
    }
  }

  const handover = await prepareHandover(adminToken, { shiftDate: dates.historyEnd, shiftCode: 'M' })
  const handoverBody = handover.body || 'Passagem da manhã concluída sem ocorrências pendentes.'
  await saveHandover(adminToken, { shiftDate: dates.historyEnd, shiftCode: 'M', body: handoverBody })
  await approveHandover(adminToken, { shiftDate: dates.historyEnd, shiftCode: 'M', body: handoverBody })

  // 6. Financeiro: catálogo (recorrentes + avulsos), stock, fornecedores, compras, despesas diretas, recorrentes e fechos de contabilidade.
  const { materialId, maintenanceSupplierId } = await seedFinance(adminToken, {
    first,
    second,
    third,
    fourth,
    firstId,
    secondId,
    thirdId,
    fourthId,
    dayId,
    weekendId,
    contractIds,
    dates,
    withPending,
  })

  // 7. Estrutura: equipamentos e ordem de manutenção concluída (com consumo de stock e fatura paga).
  const enfRoom = must(spaces.rooms, (row) => row.code === 'ENF', 'quarto ENF')
  const room101 = must(spaces.rooms, (row) => row.code === '101', 'quarto 101')
  await saveEquipment(adminToken, { id: null, name: 'Cama articulada', serialNo: 'CAMA-101', status: 'operacional', floorId: floorId('1'), roomId: room101.id })
  await saveEquipment(adminToken, { id: null, name: 'Elevador', serialNo: 'ELV-0', status: 'operacional', floorId: floorId('0'), roomId: null })
  await saveEquipment(adminToken, { id: null, name: 'Desfibrilhador', serialNo: 'DESF-1', status: 'operacional', floorId: floorId('-1'), roomId: enfRoom.id })

  const orderBoard = await openOrder(adminToken, {
    title: 'Lâmpada da enfermaria',
    description: 'Substituição preventiva de luminária LED',
    priority: 'normal',
    floorId: floorId('-1'),
    roomId: enfRoom.id,
    equipmentId: null,
  })
  const maintOrder = must(orderBoard.orders, (row) => row.title === 'Lâmpada da enfermaria', 'ordem de manutenção')
  await startOrder(adminToken, { orderId: maintOrder.id })
  await issueOrderStock(adminToken, {
    orderId: maintOrder.id,
    supplyItemId: materialId,
    quantityMilli: 1_000,
    reason: 'Substituição da luminária da enfermaria',
  })
  await openOrderPayable(adminToken, {
    orderId: maintOrder.id,
    supplierId: maintenanceSupplierId,
    invoiceNumber: `MN-${dates.docTag}-01`,
    issuedOn: dates.billIssuedOn,
    dueOn: dates.billDueOn,
    totalCents: 6_500,
  })
  await completeOrder(adminToken, { orderId: maintOrder.id })

  const afterOrderPurchases = await readPurchases(adminToken)
  const maintBill = must(
    afterOrderPurchases.bills,
    (row) => row.invoiceNumber === `MN-${dates.docTag}-01`,
    'fatura da ordem de manutenção',
  )
  await paySupplierBill(adminToken, { billId: maintBill.id, amountCents: maintBill.totalCents })

  // 8. Tickets: admissão, avaria PDA e vistoria concluídos (mais um aberto opcional em --with-pending).
  await seedTickets(adminToken, { firstName: first.name, firstId, withPending })

  // 9. Credenciais de simulação (estritamente fora de produção).
  const link = await issueInitialPasswordLink('admin')
  await consumePasswordLink(link, 'Admin!2026')

  // 10. Verificação final das contagens e invariantes de histórico fechado.
  const summary = await verifySimulation(adminToken, dates, operationalStaff.length * dates.scaleDays.length, scaleCellsCount, withPending)
  console.log(
    `demo aplicada (${dates.today}, modo=${withPending ? 'com-pendentes' : 'fechado'}): ` +
    `${summary.staff} colaboradores, ${summary.permanente} permanentes, ${summary.centroDia} centro de dia, ${summary.fimDeSemana} fim de semana, ` +
    `${summary.floors} pisos, ${summary.monthlyCents} cêntimos/mês, ${summary.scaleMonths} meses na escala (${summary.scaleCells} células), ` +
    `ciclo fechado ${dates.lastClosedPayroll.year}-${String(dates.lastClosedPayroll.month).padStart(2, '0')} (${summary.closedLines} linhas), ` +
    `${summary.closedGates} portarias fechadas, ${summary.visits} visitas/saídas, ` +
    `${summary.recurringCharges} recorrentes, ${summary.invoices} fechos de contabilidade (${summary.payments} pagamentos), ` +
    `${summary.bills} contas a pagar, ${summary.tickets} tickets, ${summary.orders} ordens.`,
  )
  console.log(
    `pendentes: rh=${summary.pendingRhApprovals}, extra=${summary.pendingOvertime}, ferias=${summary.pendingVacations}, ` +
    `baixas=${summary.pendingAbsences}, trocas=${summary.pendingSwaps}, portarias=${summary.openGates}, visitas=${summary.pendingVisits}, ` +
    `alertas=${summary.openAlerts}, ordens=${summary.openOrders}, tickets=${summary.openTickets}, compras=${summary.pendingPurchases}, ` +
    `contas=${summary.openBills}, fechos em aberto=${summary.openInvoices}, extras=${summary.pendingCharges}.`,
  )
  console.log('Credenciais QA: admin / Admin!2026 · PIN PDA CM01: 1357 · CT01: 2468')
  await closePool()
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

  const currPayrollRef = payrollRefForDate(today, CUTOFF_DAY)
  const currPayroll: YearMonth = { year: currPayrollRef.refYear, month: currPayrollRef.refMonth }
  const lastClosedPayroll = shiftMonth(currPayroll, -1)
  const lastClosedWindow = computePayrollWindow(lastClosedPayroll.year, lastClosedPayroll.month, CUTOFF_DAY)
  const historyEnd = addIsoDays(today, -1)
  const attendanceStart = lastClosedWindow.periodStart < scaleStart ? lastClosedWindow.periodStart : scaleStart

  const vacationStart = nextWeekday(addIsoDays(today, 7), 1)
  const vacationEnd = addIsoDays(vacationStart, 4)
  const secondVacationStart = nextWeekday(addIsoDays(vacationEnd, 1), 1)
  const secondVacationEnd = addIsoDays(secondVacationStart, 2)
  const pendingVacationStart = nextWeekday(addIsoDays(secondVacationEnd, 1), 1)
  const pendingVacationEnd = addIsoDays(pendingVacationStart, 3)

  return {
    today,
    historyEnd,
    launchOn: monthBounds(launchMonth.year, launchMonth.month).start,
    hiredOn: monthBounds(hiredMonth.year, hiredMonth.month).start,
    prevMonth,
    currMonth,
    nextMonth,
    scaleMonths: [prevMonth, currMonth, nextMonth],
    scaleStart,
    scaleEnd,
    scaleDays: eachDate(scaleStart, scaleEnd),
    currPayroll,
    lastClosedPayroll,
    lastClosedWindow,
    attendanceStart,
    closedMissedDay: addIsoDays(lastClosedWindow.periodEnd, -7),
    closedSickStart: addIsoDays(lastClosedWindow.periodEnd, -6),
    closedSickEnd: addIsoDays(lastClosedWindow.periodEnd, -5),
    closedOvertimeDay: addIsoDays(lastClosedWindow.periodEnd, -4),
    closedManualDay1: addIsoDays(lastClosedWindow.periodEnd, -3),
    closedManualDay2: addIsoDays(lastClosedWindow.periodEnd, -2),
    closedRectifyDay: addIsoDays(lastClosedWindow.periodEnd, -1),
    swapDay: addIsoDays(today, 4),
    vacationStart,
    vacationEnd,
    secondVacationStart,
    secondVacationEnd,
    pendingVacationStart,
    pendingVacationEnd,
    visitDay1: addIsoDays(today, -2),
    visitDay2: addIsoDays(today, -1),
    billIssuedOn: currBounds.start,
    billDueOn: currBounds.end > today ? today : currBounds.end,
    docTag: `${currMonth.year}${String(currMonth.month).padStart(2, '0')}`,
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

    client.release()
    const migrated = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/migrate.ts'], {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
    })
    if (migrated.status !== 0) throw new Error('migrações falharam no seed demo')
    const client2 = await pool.connect()
    try {

    const facilitiesCheck = await client2.query<{ n: string }>('SELECT count(*)::text AS n FROM facilities')
    if (Number(facilitiesCheck.rows[0]?.n) === 0) {
      const seedSql = readFileSync(resolve(root, 'db/seed/0001_minimo.sql'), 'utf8')
      await client2.query('BEGIN')
      try {
        await client2.query(seedSql)
        await client2.query('COMMIT')
        console.log('seed mínimo aplicado automaticamente')
      } catch (error) {
        await client2.query('ROLLBACK')
        throw error
      }
    }
    } finally {
      client2.release()
    }
  } catch (error) {
    throw error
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
  for (let i = 0; i < residentPlan.length; i += 1) {
    const person = residentPlan[i]!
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
        phone: `91000${String(i + 1).padStart(4, '0')}`,
        email: '',
        taxId: String(210_000_000 + i + 1),
        billingAddress: 'Rua do Pinhal 12, Lisboa',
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
  // ADMIN_ID mantém-se o único administrador ativo do lar.
  const posts: { prefix: string; count: number; role: string; shift: Shift; minutes: number; job: string }[] = [
    { prefix: 'CM', count: 24, role: ROLES.aad, shift: 'M', minutes: 480, job: 'Cuidador' },
    { prefix: 'CT', count: 24, role: ROLES.aad, shift: 'T', minutes: 480, job: 'Cuidador' },
    { prefix: 'CN', count: 6, role: ROLES.aad, shift: 'N', minutes: 480, job: 'Cuidador' },
    { prefix: 'CR', count: 2, role: ROLES.chefia, shift: 'D', minutes: 480, job: 'Cuidadora responsável' },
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
        baseSalaryCents: 95_000,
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
  // Simulação: a equipa operacional já fez o primeiro acesso e trocou a
  // palavra-passe temporária (o valor gerado na admissão é descartado).
  await getPool().query(
    `UPDATE staff_logins
     SET must_change_password = FALSE, temporary_password_expires_at = NULL
     WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`,
    [FACILITY_ID, operationalStaff.map((person) => person.id)],
  )
  return { staffIds, operationalStaff }
}

async function seedScaleAndAttendance(
  adminToken: string,
  dtToken: string,
  operationalStaff: readonly OperationalStaff[],
  staffIds: Map<string, string>,
  dates: Timeline,
  pendingFlag: boolean,
): Promise<number> {
  const cm01 = idOf(staffIds, 'CM01')
  const cm02 = idOf(staffIds, 'CM02')
  const cm03 = idOf(staffIds, 'CM03')
  const cm04 = idOf(staffIds, 'CM04')
  const cm05 = idOf(staffIds, 'CM05')
  const cm06 = idOf(staffIds, 'CM06')
  const cm07 = idOf(staffIds, 'CM07')
  const cm10 = idOf(staffIds, 'CM10')
  const ct01 = idOf(staffIds, 'CT01')
  const ct02 = idOf(staffIds, 'CT02')
  const ct10 = idOf(staffIds, 'CT10')
  const ct11 = idOf(staffIds, 'CT11')
  const en01 = idOf(staffIds, 'EN01')

  const scaleOverrides = new Map<string, CellCode>([
    [`CM01|${dates.closedManualDay1}`, 'M'],
    [`CM05|${dates.closedManualDay2}`, 'M'],
    [`CM06|${dates.closedRectifyDay}`, 'M'],
    [`CT02|${dates.closedOvertimeDay}`, 'T'],
    [`CM02|${dates.closedMissedDay}`, 'M'],
    [`EN01|${dates.closedSickStart}`, 'M'],
    [`EN01|${dates.closedSickEnd}`, 'M'],
    [`CM03|${dates.swapDay}`, 'M'],
    [`CM04|${dates.swapDay}`, 'DSR'],
    [`CM07|${dates.today}`, 'M'],
  ])

  const allDays = eachDate(dates.attendanceStart, dates.scaleEnd)
  const scaleEntries: {
    staffId: string
    badge: string
    fullName: string
    dailyShiftMinutes: number
    workDate: string
    cellCode: CellCode
  }[] = []
  for (const person of operationalStaff) {
    for (const workDate of allDays) {
      const dayIndex = daysBetween(dates.attendanceStart, workDate)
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

  const visibleScaleCells = scaleEntries.filter(
    (entry) => entry.workDate >= dates.scaleStart && entry.workDate <= dates.scaleEnd,
  ).length

  console.log(`a gravar escala (${visibleScaleCells} células em 3 meses)`)
  await withTransaction(async (tx) => {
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
  // Mês anterior e atual publicados; mês seguinte fica em rascunho.
  await publishScale(adminToken, dates.prevMonth)
  await publishScale(adminToken, dates.currMonth)

  const skipHistoryAttendance = new Set([
    `CM01|${dates.closedManualDay1}`,
    `CM05|${dates.closedManualDay2}`,
    `CM06|${dates.closedRectifyDay}`,
    `CT02|${dates.closedOvertimeDay}`,
    `CM02|${dates.closedMissedDay}`,
    `EN01|${dates.closedSickStart}`,
    `EN01|${dates.closedSickEnd}`,
  ])
  const passDays: string[] = []
  const staffIdsArg: string[] = []
  const staffNamesArg: string[] = []
  const openedAtsArg: string[] = []
  const closedAtsArg: string[] = []
  for (const entry of scaleEntries) {
    if (entry.workDate > dates.historyEnd) continue
    if (!WORK_CELLS.has(entry.cellCode)) continue
    if (skipHistoryAttendance.has(`${entry.badge}|${entry.workDate}`)) continue
    const win = shiftWindow(entry.cellCode, entry.dailyShiftMinutes)
    passDays.push(entry.workDate)
    staffIdsArg.push(entry.staffId)
    staffNamesArg.push(entry.fullName)
    openedAtsArg.push(lisbonWallToUtc(entry.workDate, win.inTime).toISOString())
    closedAtsArg.push(lisbonWallToUtc(win.endsNextDay ? addIsoDays(entry.workDate, 1) : entry.workDate, win.outTime).toISOString())
  }

  console.log(`a gravar histórico de portaria/ponto (${passDays.length} movimentos fechados até ${dates.historyEnd})`)
  await withTransaction(async (tx) => {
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

  // Exemplos auditados no último ciclo concluído (hora manual aprovada, saída manual aprovada, retificação e hora extra decidida).
  const fullName = (id: string) => must(operationalStaff, (person) => person.id === id, id).fullName
  const addClosedPass = async (staffId: string, day: string, inTime: string, outTime: string, note: string) => {
    await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO gate_passes (facility_id, pass_day, person_kind, person_id, person_name, opened_at, closed_at, note, recorded_by)
         VALUES ($1, $2::date, 'staff', $3::uuid, $4, $5::timestamptz, $6::timestamptz, $7, $8::uuid)`,
        [
          FACILITY_ID,
          day,
          staffId,
          fullName(staffId),
          lisbonWallToUtc(day, inTime).toISOString(),
          lisbonWallToUtc(day, outTime).toISOString(),
          note,
          ADMIN_ID,
        ],
      )
    })
  }

  const manual1 = await recordAttendanceForTenant(
    { facilityId: FACILITY_ID, actorStaffId: ADMIN_ID },
    {
      staffId: cm01,
      workDate: dates.closedManualDay1,
      clockIn: lisbonWallToUtc(dates.closedManualDay1, '07:15').toISOString(),
      clockOut: lisbonWallToUtc(dates.closedManualDay1, '15:00').toISOString(),
      originalClockIn: lisbonWallToUtc(dates.closedManualDay1, '07:00').toISOString(),
      breakMinutes: 0,
      source: 'portaria',
      manualReason: 'Esquecimento de picagem na entrada; confirmado pela chefia',
    },
  )
  await addClosedPass(cm01, dates.closedManualDay1, '07:15', '15:00', 'Entrada manual (07:15) aprovada pelo RH')
  await approveAttendance(dtToken, { attendanceId: manual1.attendanceId, note: 'Confirmado pela direção técnica' })

  const manual2 = await recordAttendanceForTenant(
    { facilityId: FACILITY_ID, actorStaffId: ADMIN_ID },
    {
      staffId: cm05,
      workDate: dates.closedManualDay2,
      clockIn: lisbonWallToUtc(dates.closedManualDay2, '07:00').toISOString(),
      clockOut: lisbonWallToUtc(dates.closedManualDay2, '15:10').toISOString(),
      originalClockOut: lisbonWallToUtc(dates.closedManualDay2, '15:00').toISOString(),
      breakMinutes: 0,
      source: 'portaria',
      manualReason: 'Atraso no fecho da passagem de turno na portaria',
    },
  )
  await addClosedPass(cm05, dates.closedManualDay2, '07:00', '15:10', 'Saída manual (15:10) aprovada pelo RH')
  await approveAttendance(dtToken, { attendanceId: manual2.attendanceId, note: 'Passagem confirmada' })

  const toRectify = await recordAttendanceForTenant(
    { facilityId: FACILITY_ID, actorStaffId: ADMIN_ID },
    {
      staffId: cm06,
      workDate: dates.closedRectifyDay,
      clockIn: lisbonWallToUtc(dates.closedRectifyDay, '07:20').toISOString(),
      clockOut: lisbonWallToUtc(dates.closedRectifyDay, '15:00').toISOString(),
      originalClockIn: lisbonWallToUtc(dates.closedRectifyDay, '07:00').toISOString(),
      breakMinutes: 0,
      source: 'portaria',
      manualReason: 'Hora ajustada na entrada pela portaria',
    },
  )
  await addClosedPass(cm06, dates.closedRectifyDay, '07:10', '15:00', 'Entrada corrigida pelo RH (07:10)')
  await rectifyAttendance(dtToken, {
    attendanceId: toRectify.attendanceId,
    clockInTime: '07:10',
    clockOutTime: '15:00',
    endsNextDay: false,
    breakMinutes: 0,
    reason: 'Corrigido conforme registo de acesso da porta principal',
  })

  await recordAttendanceForTenant(
    { facilityId: FACILITY_ID, actorStaffId: ADMIN_ID },
    {
      staffId: ct02,
      workDate: dates.closedOvertimeDay,
      clockIn: lisbonWallToUtc(dates.closedOvertimeDay, '15:00').toISOString(),
      clockOut: lisbonWallToUtc(dates.closedOvertimeDay, '23:45').toISOString(),
      breakMinutes: 0,
      source: 'portaria',
    },
  )
  await addClosedPass(ct02, dates.closedOvertimeDay, '15:00', '23:45', 'Prolongamento de turno (+45 min)')

  await confirmMissedShift(dtToken, { staffId: cm02, workDate: dates.closedMissedDay })

  const proofPdf = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF').toString('base64')
  await submitOwnAbsence({ facilityId: FACILITY_ID, staffId: en01 }, {
    startsOn: dates.closedSickStart,
    endsOn: dates.closedSickEnd,
    kind: 'baixa_medica',
    notes: 'Baixa médica com comprovativo',
    attachmentName: 'comprovativo-baixa.pdf',
    attachmentMime: 'application/pdf',
    attachmentBase64: proofPdf,
  })

  const closedBoardBefore = await readAttendance(dtToken, {
    refYear: dates.lastClosedPayroll.year,
    refMonth: dates.lastClosedPayroll.month,
  })
  // Aprovar baixas pendentes com ator distinto (DT01).
  for (const absence of closedBoardBefore.absences) {
    if (absence.status === 'pendente') {
      await reviewAbsence(dtToken, {
        absenceId: absence.id,
        decision: 'aprovada',
        startsOn: absence.startsOn,
        endsOn: absence.endsOn,
        kind: absence.kind,
        notes: absence.notes ?? '',
        decisionNote: 'Comprovativo validado pelo RH',
      })
    }
  }
  // Decidir todas as horas extra pendentes do ciclo com admin (ator distinto de CT02/CM01/CM05).
  for (const ot of closedBoardBefore.overtime) {
    if (ot.status === 'pendente_aprovacao') {
      await decideOvertime(adminToken, {
        overtimeId: ot.id,
        decision: 'aprovada',
        approvedMinutes: ot.detectedMinutes,
        reason: 'Prolongamento validado no fecho do ciclo',
      })
    }
  }

  // Fechar o último ciclo de folha concluído (gera snapshot imutável em timesheet_closings + timesheet_closing_lines).
  await closeTimesheet(dtToken, {
    refYear: dates.lastClosedPayroll.year,
    refMonth: dates.lastClosedPayroll.month,
  })

  // Férias decididas (1 aprovada, 1 recusada) e troca de turno confirmada.
  const vacBoard1 = await requestVacation(adminToken, { staffId: cm10, startsOn: dates.vacationStart, endsOn: dates.vacationEnd })
  const vac1 = must(vacBoard1.requests, (row) => row.staffId === cm10 && row.startsOn === dates.vacationStart, 'férias CM10')
  await approveVacation(dtToken, { requestId: vac1.id, note: 'Aprovado pela direção técnica' })

  const vacBoard2 = await requestVacation(adminToken, { staffId: ct10, startsOn: dates.secondVacationStart, endsOn: dates.secondVacationEnd })
  const vac2 = must(vacBoard2.requests, (row) => row.staffId === ct10 && row.startsOn === dates.secondVacationStart, 'férias CT10')
  await refuseVacation(dtToken, { requestId: vac2.id, note: 'Sobreposição de equipa no turno da tarde' })

  const swapBoard = await proposeShiftSwap(adminToken, { proposerId: cm03, colleagueId: cm04, workDate: dates.swapDay })
  const swap = must(swapBoard.swaps, (row) => row.proposerId === cm03 && row.workDate === dates.swapDay, 'troca de turno')
  await acceptShiftSwap(adminToken, { swapId: swap.id })
  await confirmShiftSwap(dtToken, { swapId: swap.id })

  await setOwnPdaPin({ facilityId: FACILITY_ID, staffId: cm01 }, { pin: '1357', confirm: '1357' })
  await setOwnPdaPin({ facilityId: FACILITY_ID, staffId: ct01 }, { pin: '2468', confirm: '2468' })

  if (pendingFlag) {
    // Opcional (--with-pending): cria pendências de demonstração para testar fluxos de aprovação.
    await recordAttendanceForTenant(
      { facilityId: FACILITY_ID, actorStaffId: ADMIN_ID },
      {
        staffId: cm07,
        workDate: dates.today,
        clockIn: lisbonWallToUtc(dates.today, '07:20').toISOString(),
        clockOut: lisbonWallToUtc(dates.today, '15:40').toISOString(),
        originalClockIn: lisbonWallToUtc(dates.today, '07:00').toISOString(),
        breakMinutes: 0,
        source: 'portaria',
        manualReason: 'Picagem manual pendente de validação pelo RH',
      },
    )
    await addClosedPass(cm07, dates.today, '07:20', '15:40', 'Entrada manual pendente de revisão')
    await requestVacation(adminToken, {
      staffId: ct11,
      startsOn: dates.pendingVacationStart,
      endsOn: dates.pendingVacationEnd,
    })
  }

  return visibleScaleCells
}

async function seedReception(
  _token: string,
  residentPlan: readonly ResidentPlanItem[],
  residentIds: Map<string, string>,
  familyIds: Map<string, string>,
  dates: Timeline,
) {
  const r = (index: number) => residentPlan[index]!
  const historyVisits = [
    { day: dates.visitDay1, person: r(2), kind: 'visita' as const, personKind: 'family' as const, start: '10:30', end: '11:45', note: 'Visita familiar concluída' },
    { day: dates.visitDay1, person: r(3), kind: 'saida' as const, personKind: 'resident' as const, start: '12:00', end: '16:30', note: 'Saída com familiar concluída' },
    { day: dates.visitDay2, person: r(4), kind: 'visita' as const, personKind: 'family' as const, start: '15:00', end: '16:15', note: 'Visita familiar concluída' },
    { day: dates.visitDay2, person: r(7), kind: 'saida' as const, personKind: 'resident' as const, start: '11:00', end: '15:00', note: 'Saída com familiar concluída' },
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
    fourth: ResidentPlanItem
    firstId: string
    secondId: string
    thirdId: string
    fourthId: string
    dayId: string
    weekendId: string
    contractIds: Map<string, string>
    dates: Timeline
    withPending: boolean
  },
) {
  // Catálogo de extras: itens recorrentes por defeito + serviços avulsos.
  const catalog = [
    { name: 'Refeições extra', cents: 12_000, recurring: true },
    { name: 'Lavandaria pessoal', cents: 4_500, recurring: true },
    { name: 'Pacote de fraldas', cents: 6_500, recurring: true },
    { name: 'Cabeleireiro', cents: 1_500, recurring: false },
    { name: 'Podologia', cents: 1_800, recurring: false },
    { name: 'Transporte clínico', cents: 2_500, recurring: false },
  ]
  const extraIds = new Map<string, string>()
  for (const extra of catalog) {
    const board = await saveExtra(token, {
      id: null,
      name: extra.name,
      defaultCents: extra.cents,
      taxRateBps: 0,
      exemptionReason: 'Apoio social',
      isRecurringDefault: extra.recurring,
      active: true,
    })
    extraIds.set(extra.name, must(board.extras, (row) => row.name === extra.name, extra.name).id)
  }

  // Cobranças recorrentes por utente.
  await saveRecurringCharge(token, {
    id: null,
    residentId: input.firstId,
    catalogItemId: idOf(extraIds, 'Refeições extra'),
    description: 'Refeições extra',
    quantityMilli: 1000,
    unitCents: 12_000,
    taxRateBps: 0,
    exemptionReason: 'Apoio social',
    startsOn: input.dates.launchOn,
    endsOn: '',
  })
  await saveRecurringCharge(token, {
    id: null,
    residentId: input.firstId,
    catalogItemId: idOf(extraIds, 'Lavandaria pessoal'),
    description: 'Lavandaria pessoal',
    quantityMilli: 1000,
    unitCents: 4_500,
    taxRateBps: 0,
    exemptionReason: 'Apoio social',
    startsOn: input.dates.launchOn,
    endsOn: '',
  })
  await saveRecurringCharge(token, {
    id: null,
    residentId: input.secondId,
    catalogItemId: idOf(extraIds, 'Pacote de fraldas'),
    description: 'Pacote de fraldas',
    quantityMilli: 1000,
    unitCents: 6_500,
    taxRateBps: 0,
    exemptionReason: 'Apoio social',
    startsOn: input.dates.launchOn,
    endsOn: '',
  })
  await saveRecurringCharge(token, {
    id: null,
    residentId: input.dayId,
    catalogItemId: idOf(extraIds, 'Refeições extra'),
    description: 'Refeições extra',
    quantityMilli: 1000,
    unitCents: 12_000,
    taxRateBps: 0,
    exemptionReason: 'Apoio social',
    startsOn: input.dates.launchOn,
    endsOn: '',
  })

  // Extras avulsos do mês atual (todos incluídos nos fechos abaixo).
  const makeCharge = (residentId: string, name: string, unitCents: number) => ({
    residentId,
    catalogItemId: idOf(extraIds, name),
    chargeDate: input.dates.billIssuedOn,
    description: name,
    quantityMilli: 1000,
    unitCents,
    taxRateBps: 0,
    exemptionReason: 'Apoio social',
  })
  await saveCharge(token, makeCharge(input.dayId, 'Cabeleireiro', 1_500))
  await saveCharge(token, makeCharge(input.dayId, 'Transporte clínico', 2_500))
  await saveCharge(token, makeCharge(input.firstId, 'Podologia', 1_800))
  await saveCharge(token, makeCharge(input.weekendId, 'Podologia', 1_800))

  // Stock geral e fornecedores / prestadores em várias categorias.
  const diaper = await saveItem(token, { id: null, sku: '', name: 'Fralda adulta', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 35 })
  const cream = await saveItem(token, { id: null, sku: '', name: 'Creme de pele 200 ml', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 320 })
  const gloves = await saveItem(token, { id: null, sku: '', name: 'Luvas', category: 'higiene', unit: 'cx', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
  const material = await saveItem(token, { id: null, sku: '', name: 'Material interno', category: 'outros', unit: 'un', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
  const diaperId = must(diaper.items, (row) => row.name === 'Fralda adulta', 'fralda').id
  const creamId = must(cream.items, (row) => row.name === 'Creme de pele 200 ml', 'creme').id
  const materialId = must(material.items, (row) => row.name === 'Material interno', 'material').id
  await adjustStock(token, { supplyItemId: must(gloves.items, (row) => row.name === 'Luvas', 'luvas').id, quantityDeltaMilli: 10_000, reason: 'Stock inicial de trabalho' })
  await adjustStock(token, { supplyItemId: materialId, quantityDeltaMilli: 5_000, reason: 'Stock inicial de trabalho' })

  const suppliersToCreate = [
    { name: 'Higiene do Lar', taxId: '501234561', phone: '211111001', email: 'encomendas@higienedolar.example', category: 'higiene' },
    { name: 'Clínica & Manutenção Sul', taxId: '501234562', phone: '211111002', email: 'geral@manutencaosul.example', category: 'manutencao' },
    { name: 'Energia Atlântica', taxId: '501234563', phone: '211111003', email: 'faturacao@energiaatlantica.example', category: 'energia' },
    { name: 'Águas de Lisboa', taxId: '501234564', phone: '211111004', email: 'clientes@aguaslisboa.example', category: 'agua' },
    { name: 'Contabilidade Pinhal', taxId: '501234565', phone: '211111005', email: 'apoio@contabilidadepinhal.example', category: 'servicos' },
  ]
  const supplierIds = new Map<string, string>()
  for (const sup of suppliersToCreate) {
    const board = await saveSupplier(token, sup)
    supplierIds.set(sup.name, must(board.suppliers, (row) => row.name === sup.name, sup.name).id)
  }
  const hygieneSupplierId = idOf(supplierIds, 'Higiene do Lar')
  const maintenanceSupplierId = idOf(supplierIds, 'Clínica & Manutenção Sul')
  const energySupplierId = idOf(supplierIds, 'Energia Atlântica')
  const waterSupplierId = idOf(supplierIds, 'Águas de Lisboa')
  const servicesSupplierId = idOf(supplierIds, 'Contabilidade Pinhal')

  // Compra faturada e paga integralmente.
  const purchaseNotes = `Compra mensal ${input.dates.docTag}`
  const draft = await createPurchase(token, {
    supplierId: hygieneSupplierId,
    notes: purchaseNotes,
    items: [
      { supplyItemId: diaperId, description: 'Fralda adulta', quantityMilli: 40_000, estUnitCents: 35 },
      { supplyItemId: creamId, description: 'Creme de pele 200 ml', quantityMilli: 4_000, estUnitCents: 320 },
    ],
  })
  const request = must(draft.requests, (row) => row.notes === purchaseNotes, 'pedido de compra')
  await submitPurchase(token, { requestId: request.id, note: '' })
  await approvePurchase(token, { requestId: request.id, note: 'Aprovação da direção' })
  await registerSupplierBill(token, {
    requestId: request.id,
    invoiceNumber: `HG-${input.dates.docTag}-01`,
    issuedOn: input.dates.billIssuedOn,
    dueOn: input.dates.billDueOn,
    category: 'insumos',
  })

  // Despesas diretas / serviços (energia, água, contabilidade).
  await registerDirectBill(token, {
    supplierId: energySupplierId,
    category: 'energia',
    invoiceNumber: `EN-${input.dates.docTag}-01`,
    issuedOn: input.dates.billIssuedOn,
    dueOn: input.dates.billDueOn,
    totalCents: 148_500,
    notes: 'Fornecimento mensal de eletricidade',
  })
  await registerDirectBill(token, {
    supplierId: waterSupplierId,
    category: 'agua',
    invoiceNumber: `AG-${input.dates.docTag}-01`,
    issuedOn: input.dates.billIssuedOn,
    dueOn: input.dates.billDueOn,
    totalCents: 32_400,
    notes: 'Consumo mensal de água',
  })
  await registerDirectBill(token, {
    supplierId: servicesSupplierId,
    category: 'servicos',
    invoiceNumber: `SV-${input.dates.docTag}-01`,
    issuedOn: input.dates.billIssuedOn,
    dueOn: input.dates.billDueOn,
    totalCents: 45_000,
    notes: 'Avença mensal de contabilidade',
  })

  // Farmácia individual (stock de família, farmácia utente e farmácia lar).
  const pharmacyResidents = [input.firstId, input.secondId]
  for (let idx = 0; idx < pharmacyResidents.length; idx += 1) {
    const residentId = pharmacyResidents[idx]!
    await receiveResidentGoods(token, residentGoods(residentId, 'Creme da família', 'higiene', 'familia', 0, false, null, ''))
    await receiveResidentGoods(token, residentGoods(residentId, 'Pomada do utente', 'medicacao', 'farmacia_utente', 200, true, null, ''))
    await receiveResidentGoods(token, residentGoods(residentId, 'Xarope do lar', 'medicacao', 'farmacia_lar', 300, true, hygieneSupplierId, `FT-HG-${input.dates.docTag}-${idx + 1}`))
  }

  const purchaseBoard = await readPurchases(token)
  for (const bill of purchaseBoard.bills) {
    if (bill.status !== 'paga') {
      await paySupplierBill(token, { billId: bill.id, amountCents: bill.totalCents - bill.paidCents })
    }
  }

  // Fechar e liquidar contabilidade agrupada (mensalidade + recorrentes + extras) para faturação externa.
  const billingBefore = await readBilling(token)
  const recurringIdsFor = (residentId: string) =>
    billingBefore.recurringCharges.filter((item) => item.residentId === residentId && item.active).map((item) => item.id)
  const pendingChargeIdsFor = (residentId: string) =>
    billingBefore.charges.filter((item) => item.residentId === residentId && item.status === 'pendente').map((item) => item.id)

  // Utente 1: mês anterior (só base) + mês atual (base + recorrentes + extras).
  await closeAccounting(token, {
    residentId: input.firstId,
    refYear: input.dates.prevMonth.year,
    refMonth: input.dates.prevMonth.month,
    includeBase: true,
    recurringChargeIds: [],
    chargeIds: [],
  })

  const residentsToInvoice = [input.firstId, input.secondId, input.thirdId, input.dayId, input.weekendId]
  for (const residentId of residentsToInvoice) {
    await closeAccounting(token, {
      residentId,
      refYear: input.dates.currMonth.year,
      refMonth: input.dates.currMonth.month,
      includeBase: true,
      recurringChargeIds: recurringIdsFor(residentId),
      chargeIds: pendingChargeIdsFor(residentId),
    })
  }

  const billingAfter = await readBilling(token)
  const exportable = billingAfter.closings.filter((closing) => closing.status === 'fechado').map((closing) => closing.id)
  if (exportable.length > 0) await exportAccountingClosings(token, { closingIds: exportable })
  const billingExported = await readBilling(token)
  for (const closing of billingExported.closings) {
    if (closing.openCents > 0) {
      await registerPayment(token, {
        closingId: closing.id,
        amountCents: closing.openCents,
        method: 'transferencia',
        notes: 'Liquidação histórica da simulação',
      })
    }
  }

  if (input.withPending) {
    const pendingDraft = await createPurchase(token, {
      supplierId: hygieneSupplierId,
      notes: `Pedido pendente QA ${input.dates.docTag}`,
      items: [{ supplyItemId: diaperId, description: 'Fralda adulta', quantityMilli: 10_000, estUnitCents: 35 }],
    })
    const pendingReq = must(pendingDraft.requests, (row) => row.notes === `Pedido pendente QA ${input.dates.docTag}`, 'pedido pendente QA')
    await submitPurchase(token, { requestId: pendingReq.id, note: 'Aguarda aprovação' })

    await closeAccounting(token, {
      residentId: input.fourthId,
      refYear: input.dates.currMonth.year,
      refMonth: input.dates.currMonth.month,
      includeBase: true,
      recurringChargeIds: [],
      chargeIds: [],
    })
  }

  return { materialId, maintenanceSupplierId }
}

async function seedTickets(
  token: string,
  input: { firstName: string; firstId: string; withPending: boolean },
) {
  const closeAllSubtasks = async (ticketId: string) => {
    const detail = await readTicketDetail(token, { ticketId })
    for (const sub of detail.subtasks) {
      if (sub.status !== 'concluida') {
        await updateSubtaskStatus(token, { ticketId, subtaskId: sub.id, status: 'concluida' })
      }
    }
  }

  const admission = await createTicket(token, {
    templateCode: 'admissao',
    title: `Admissão · ${input.firstName} · 101`,
    description: 'Admissão com indicações privadas por setor.',
    sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
    sectorInstructions: {
      rececao: 'Validar documento e entregar horário de visitas.',
      financeiro: 'Confirmar contrato e responsável financeiro.',
      manutencao: 'Verificar campainha e cama articulada.',
      enfermagem: 'Confirmar medicação de entrada.',
      cuidados: 'Preparar enxoval e apresentar o turno.',
    },
    residentId: input.firstId,
    residentSafeLabel: input.firstName,
    roomCode: '101',
  })
  await closeAllSubtasks(admission.id)
  await transitionTicket(token, { ticketId: admission.id, nextStatus: 'aguardando_confirmacao' })
  await confirmTicketClosure(token, { ticketId: admission.id })

  const fault = await createCoordinationTicketForTenant(null, {
    facilityId: FACILITY_ID,
    actorStaffId: ADMIN_ID,
    actorSector: 'cuidados',
    source: 'pda',
    templateCode: 'avaria',
    title: 'Avaria do PDA da enfermaria',
    description: 'O quiosque não lia o crachá; leitor substituído e validado.',
    sectors: ['manutencao', 'cuidados'],
    roomCode: 'ENF',
  })
  await closeAllSubtasks(fault.id)
  await transitionTicket(token, { ticketId: fault.id, nextStatus: 'concluido' })

  const inspection = await createTicket(token, {
    templateCode: 'vistoria',
    title: 'Vistoria mensal de segurança',
    description: 'Iluminação e acessos dos pisos de alojamento.',
    sectors: ['manutencao'],
  })
  await closeAllSubtasks(inspection.id)
  await transitionTicket(token, { ticketId: inspection.id, nextStatus: 'aguardando_confirmacao' })
  await confirmTicketClosure(token, { ticketId: inspection.id })

  if (input.withPending) {
    await createTicket(token, {
      templateCode: 'vistoria',
      title: 'Vistoria extraordinária de acompanhamento',
      description: 'Ticket aberto para testes de fluxo.',
      sectors: ['manutencao', 'enfermagem'],
    })
  }
}

async function verifySimulation(
  token: string,
  dates: Timeline,
  expectedScaleCells: number,
  builtScaleCells: number,
  pendingFlag: boolean,
) {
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
    closed_lines: string
    visits: string
    open_gates: string
    closed_gates: string
    pending_visits: string
    pending_rh_approvals: string
    pending_overtime: string
    pending_vacations: string
    pending_absences: string
    pending_swaps: string
    open_alerts: string
    open_orders: string
    orders: string
    open_tickets: string
    tickets: string
    pending_purchases: string
    open_bills: string
    bills: string
    open_invoices: string
    invoices: string
    payments: string
    pending_charges: string
    recurring_charges: string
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
       (SELECT count(*)
          FROM timesheet_closing_lines l
          JOIN timesheet_closings c ON c.id = l.closing_id AND c.facility_id = l.facility_id
         WHERE c.facility_id = $1 AND c.ref_year = $4 AND c.ref_month = $5 AND c.status = 'fechado') AS closed_lines,
       (SELECT count(*) FROM visits WHERE facility_id = $1) AS visits,
       (SELECT count(*) FROM gate_passes WHERE facility_id = $1 AND closed_at IS NULL) AS open_gates,
       (SELECT count(*) FROM gate_passes WHERE facility_id = $1 AND closed_at IS NOT NULL) AS closed_gates,
       (SELECT count(*) FROM visits WHERE facility_id = $1 AND status IN ('pedido', 'aprovado', 'entrou')) AS pending_visits,
       (SELECT count(*) FROM attendance_records WHERE facility_id = $1 AND approval_status = 'pendente_rh') AS pending_rh_approvals,
       (SELECT count(*) FROM overtime_requests WHERE facility_id = $1 AND status = 'pendente_aprovacao') AS pending_overtime,
       (SELECT count(*) FROM vacation_requests WHERE facility_id = $1 AND status = 'pedido') AS pending_vacations,
       (SELECT count(*) FROM staff_absences WHERE facility_id = $1 AND status = 'pendente') AS pending_absences,
       (SELECT count(*) FROM shift_swaps WHERE facility_id = $1 AND status IN ('proposta', 'aceite')) AS pending_swaps,
       (SELECT count(*) FROM alerts WHERE facility_id = $1 AND status IN ('aberto', 'visto')) AS open_alerts,
       (SELECT count(*) FROM maintenance_orders WHERE facility_id = $1 AND status IN ('aberta', 'em_curso')) AS open_orders,
       (SELECT count(*) FROM maintenance_orders WHERE facility_id = $1) AS orders,
       (SELECT count(*) FROM tickets WHERE facility_id = $1 AND status NOT IN ('concluido', 'cancelado')) AS open_tickets,
       (SELECT count(*) FROM tickets WHERE facility_id = $1) AS tickets,
       (SELECT count(*) FROM purchase_requests WHERE facility_id = $1 AND status IN ('rascunho', 'pendente_aprovacao', 'aprovado')) AS pending_purchases,
       (SELECT count(*) FROM supplier_bills WHERE facility_id = $1 AND status IN ('aberta', 'paga_parcial', 'atrasada')) AS open_bills,
       (SELECT count(*) FROM supplier_bills WHERE facility_id = $1) AS bills,
       (SELECT count(*) FROM accounting_closings WHERE facility_id = $1 AND status IN ('fechado', 'exportado') AND total_cents > paid_cents) AS open_invoices,
       (SELECT count(*) FROM accounting_closings WHERE facility_id = $1) AS invoices,
       (SELECT count(*) FROM payments WHERE facility_id = $1) AS payments,
       (SELECT count(*) FROM resident_charges WHERE facility_id = $1 AND status = 'pendente') AS pending_charges,
       (SELECT count(*) FROM resident_recurring_charges WHERE facility_id = $1 AND active = TRUE) AS recurring_charges,
       EXISTS (
         SELECT 1 FROM staff_logins
         WHERE facility_id = $1 AND username = 'admin' AND password_hash IS NOT NULL
       ) AS admin_password_ok,
       (SELECT count(*) FROM staff WHERE facility_id = $1 AND badge_code IN ('CM01', 'CT01') AND pda_pin_hash IS NOT NULL) AS pin_count`,
    [FACILITY_ID, dates.scaleStart, dates.scaleEnd, dates.lastClosedPayroll.year, dates.lastClosedPayroll.month],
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
    closedLines: Number(row.closed_lines),
    visits: Number(row.visits),
    openGates: Number(row.open_gates),
    closedGates: Number(row.closed_gates),
    pendingVisits: Number(row.pending_visits),
    pendingRhApprovals: Number(row.pending_rh_approvals),
    pendingOvertime: Number(row.pending_overtime),
    pendingVacations: Number(row.pending_vacations),
    pendingAbsences: Number(row.pending_absences),
    pendingSwaps: Number(row.pending_swaps),
    openAlerts: Number(row.open_alerts),
    openOrders: Number(row.open_orders),
    orders: Number(row.orders),
    openTickets: Number(row.open_tickets),
    tickets: Number(row.tickets),
    pendingPurchases: Number(row.pending_purchases),
    openBills: Number(row.open_bills),
    bills: Number(row.bills),
    openInvoices: Number(row.open_invoices),
    invoices: Number(row.invoices),
    payments: Number(row.payments),
    pendingCharges: Number(row.pending_charges),
    recurringCharges: Number(row.recurring_charges),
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
    summary.closedLines < 80 ||
    summary.invoices < 6 ||
    summary.payments < 6 ||
    summary.recurringCharges < 4 ||
    summary.bills < 5 ||
    summary.tickets < 3 ||
    summary.orders < 1 ||
    !summary.adminPasswordOk ||
    summary.pinCount !== 2
  ) {
    throw new Error(`contagens inesperadas: ${JSON.stringify(summary)}`)
  }

  if (!pendingFlag) {
    const pendingKeys: Array<keyof typeof summary> = [
      'pendingRhApprovals',
      'pendingOvertime',
      'pendingVacations',
      'pendingAbsences',
      'pendingSwaps',
      'openGates',
      'pendingVisits',
      'openAlerts',
      'openOrders',
      'openTickets',
      'pendingPurchases',
      'openBills',
      'openInvoices',
      'pendingCharges',
    ]
    const nonZero = pendingKeys.filter((key) => summary[key] !== 0)
    if (nonZero.length > 0) {
      throw new Error(
        `modo fechado encontrou pendências inesperadas: ${nonZero.map((key) => `${key}=${summary[key]}`).join(', ')}`,
      )
    }
  }

  const closedCheck = await readAttendance(token, {
    refYear: dates.lastClosedPayroll.year,
    refMonth: dates.lastClosedPayroll.month,
  })
  if (closedCheck.closing?.status !== 'fechado' || closedCheck.divergences.length !== 0) {
    throw new Error(
      `último ciclo concluído devia estar fechado e sem divergências: status=${closedCheck.closing?.status ?? 'null'}, divergences=${closedCheck.divergences.length}`,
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
