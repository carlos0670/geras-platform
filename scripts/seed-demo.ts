import { createSession } from '../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../src/core/db/index.ts'
import { openOrder } from '../src/modules/estrutura/service.ts'
import {
  issueFromContract,
  receiveResidentGoods,
  saveContract,
  saveItem,
  saveSupplier,
  saveTemplate,
} from '../src/modules/financeiro/service.ts'
import { readDevices, readFacilityIdentity, registerDevice, saveFacilityIdentity, saveFloor, saveFloorType, savePrice, saveResidentType, saveRoom, saveRoomType, setDeviceStatus } from '../src/modules/gestao/service.ts'
import { saveResident } from '../src/modules/clinica/service.ts'
import { approveVacation, editScaleCell, recordManualAttendance, requestVacation, saveStaff, submitOwnAbsence } from '../src/modules/rh/service.ts'
import {
  createCoordinationTicketForTenant,
  createTicket,
  transitionTicket,
  updateSubtaskStatus,
} from '../src/modules/tickets/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const ROLES = {
  direcao: '00000000-0000-4000-8000-000000000011',
  enfermagem: '00000000-0000-4000-8000-000000000012',
  aad: '00000000-0000-4000-8000-000000000013',
  rececao: '00000000-0000-4000-8000-000000000014',
  financeiro: '00000000-0000-4000-8000-000000000015',
  manutencao: '00000000-0000-4000-8000-000000000016',
} as const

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

const admin = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
const token = admin.token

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
const enfermaria = spaces.floorTypes.find((row) => row.name === 'Enfermaria')!
spaces = await saveFloorType(token, { id: null, name: 'Alojamento', allowsResidents: true })
const alojamento = spaces.floorTypes.find((row) => row.name === 'Alojamento')!
for (const floor of [
  { code: 'P0', name: 'Enfermaria', type: enfermaria.id, order: 0 },
  { code: 'P1', name: 'Nascente', type: alojamento.id, order: 1 },
  { code: 'P2', name: 'Poente', type: alojamento.id, order: 2 },
  { code: 'P3', name: 'Sul', type: alojamento.id, order: 3 },
]) {
  spaces = await saveFloor(token, { id: null, floorTypeId: floor.type, code: floor.code, name: floor.name, sortOrder: floor.order })
}
spaces = await saveRoomType(token, { id: null, name: 'Individual', defaultCapacity: 1 })
spaces = await saveRoomType(token, { id: null, name: 'Duplo', defaultCapacity: 2 })
const individual = spaces.roomTypes.find((row) => row.name === 'Individual')!
const duplo = spaces.roomTypes.find((row) => row.name === 'Duplo')!
const p0 = spaces.floors.find((row) => row.code === 'P0')!
spaces = await saveRoom(token, { id: null, floorId: p0.id, roomTypeId: individual.id, code: 'ENF', capacity: 0, status: 'disponivel', notes: '' })
const roomIds: string[] = []
const roomPlan = [
  { floor: 'P1', codes: ['101', '102', '103', '104'] },
  { floor: 'P2', codes: ['201', '202', '203'] },
  { floor: 'P3', codes: ['301', '302', '303'] },
]
for (const plan of roomPlan) {
  const floor = spaces.floors.find((row) => row.code === plan.floor)
  if (!floor) throw new Error(`falta o piso ${plan.floor}`)
  for (const code of plan.codes) {
    spaces = await saveRoom(token, { id: null, floorId: floor.id, roomTypeId: duplo.id, code, capacity: 2, status: 'disponivel', notes: '' })
    const room = spaces.rooms.find((row) => row.code === code)
    if (room) roomIds.push(room.id)
  }
}

const pricing = await saveResidentType(token, { id: null, name: 'Acolhimento permanente', description: 'Estadia continua', active: true })
const residentType = pricing.residentTypes.find((row) => row.name === 'Acolhimento permanente')!
await savePrice(token, {
  id: null,
  roomTypeId: duplo.id,
  residentTypeId: residentType.id,
  monthlyCents: 185_000,
  taxRateBps: 0,
  exemptionReason: 'Apoio social',
})

const names = ['Adelaide Pires', 'Benedita Ramos', 'Custódio Neves', 'Dulce Rocha', 'Ernesto Vaz', 'Fernanda Lopes']
const residents: string[] = []
for (let index = 0; index < 20; index += 1) {
  const fullName = names[index] ?? `Utente ${index + 1} Demo`
  const board = await saveResident(token, {
    id: null,
    fullName,
    title: '',
    birthDate: '',
    taxId: '',
    healthNumber: '',
    idDocument: '',
    admittedOn: '2026-11-01',
    status: 'ativo',
    dischargedOn: '',
    roomId: roomIds[index % roomIds.length]!,
    residentTypeId: residentType.id,
    notes: '',
    families: index === 0
      ? [{ id: null, fullName: 'Teresa Pires', relation: 'filha', phone: '', email: '', taxId: '', billingAddress: 'Rua do Pinhal 12', financialResponsible: true }]
      : [],
  })
  const saved = board.residents.find((row) => row.fullName === fullName)
  if (saved) residents.push(saved.id)
}

const staffPlan = [
  { name: 'Marta Alves', badge: 'C01', role: ROLES.enfermagem, shift: 'M' as const, job: 'Enfermagem' },
  { name: 'Bruno Costa', badge: 'C02', role: ROLES.aad, shift: 'T' as const, job: 'Cuidador' },
  { name: 'Carla Dias', badge: 'C03', role: ROLES.enfermagem, shift: 'N' as const, job: 'Enfermagem' },
  { name: 'Duarte Esteves', badge: 'C04', role: ROLES.aad, shift: 'D' as const, job: 'Cuidador' },
  { name: 'Eva Fernandes', badge: 'C05', role: ROLES.rececao, shift: 'M' as const, job: 'Portaria' },
  { name: 'Filipe Gomes', badge: 'C06', role: ROLES.manutencao, shift: 'T' as const, job: 'Manutenção' },
  { name: 'Graça Henriques', badge: 'C07', role: ROLES.enfermagem, shift: null, job: 'Enfermagem' },
  { name: 'Hélder Inácio', badge: 'C08', role: ROLES.aad, shift: 'M' as const, job: 'Cuidador' },
  { name: 'Inês Jardim', badge: 'C09', role: ROLES.direcao, shift: null, job: 'Direção técnica' },
  { name: 'João Keller', badge: 'C10', role: ROLES.financeiro, shift: 'G' as const, job: 'Financeiro' },
]
const staffIds: string[] = []
for (const person of staffPlan) {
  const board = await saveStaff(token, {
    id: null,
    roleId: person.role,
    badgeCode: person.badge,
    fullName: person.name,
    taxId: '',
    socialSecurityId: '',
    phone: '',
    email: '',
    jobTitle: person.job,
    contractType: 'sem_termo',
    hiredOn: '2026-01-06',
    defaultShift: person.shift,
    vacationLeft: 22,
    vacationPrevious: 0,
    baseSalaryCents: null,
    username: '',
  })
  const saved = board.staff.find((row) => row.badgeCode === person.badge)
  if (saved) staffIds.push(saved.id)
}

function days(year: number, month: number): string[] {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return Array.from({ length: count }, (_, index) => {
    const day = index + 1
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  })
}

for (const iso of [...days(2026, 11), ...days(2026, 12)]) {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay()
  const weekend = dow === 0 || dow === 6
  for (let index = 0; index < staffPlan.length; index += 1) {
    const person = staffPlan[index]!
    const code = weekend ? 'DSR' : person.shift === 'G' || person.shift === null ? (index % 2 === 0 ? 'M' : 'T') : person.shift
    if (person.shift && person.shift !== 'G' && code !== 'DSR' && code !== person.shift) continue
    await editScaleCell(token, { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), staffId: staffIds[index]!, workDate: iso, cellCode: code, reason: iso < '2026-12-06' ? 'Amostra de dois meses' : '' })
  }
}

const vacation = await requestVacation(token, { staffId: staffIds[0]!, startsOn: '2026-12-22', endsOn: '2026-12-23' })
const approved = vacation.requests.find((row) => row.staffId === staffIds[0] && row.status === 'pedido')
if (approved) await approveVacation(token, { requestId: approved.id, note: 'Amostra aprovada' })
await requestVacation(token, { staffId: staffIds[1]!, startsOn: '2026-12-28', endsOn: '2026-12-29' })

await recordManualAttendance(token, { staffId: staffIds[4]!, workDate: '2026-12-07', clockInTime: '08:00', clockOutTime: '16:00', endsNextDay: false, breakMinutes: 30, reason: 'Amostra da portaria', source: 'portaria' })
await recordManualAttendance(token, { staffId: staffIds[0]!, workDate: '2026-12-08', clockInTime: '23:00', clockOutTime: '07:00', endsNextDay: true, breakMinutes: 0, reason: 'Amostra da enfermaria', source: 'enfermaria' })
await recordManualAttendance(token, { staffId: staffIds[7]!, workDate: '2026-12-09', clockInTime: '07:00', clockOutTime: '18:00', endsNextDay: false, breakMinutes: 30, reason: 'Amostra manual com extra', source: 'manual' })

await submitOwnAbsence({ facilityId: FACILITY_ID, staffId: staffIds[2]! }, { startsOn: '2026-12-15', endsOn: '2026-12-16', kind: 'baixa_medica', notes: 'Amostra pendente' })

const template = await saveTemplate(token, {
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
const templateId = template[0]?.id
if (templateId && residents[0]) {
  const contracts = await saveContract(token, {
    id: null,
    residentId: residents[0],
    templateId,
    startsOn: '2026-11-01',
    endsOn: '',
    monthlyCents: 185_000,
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
  const contract = contracts.contracts.find((row) => row.residentName === 'Adelaide Pires')
  if (contract) await issueFromContract(token, { contractId: contract.id, refYear: 2026, refMonth: 12, kind: 'mensalidade' })
}

await saveItem(token, { id: null, sku: '', name: 'Luvas', category: 'higiene', unit: 'cx', minMilli: 0, active: true, usageScope: 'interno', defaultChargeCents: null })
const gloves = (await saveItem(token, { id: null, sku: '', name: 'Fralda demo', category: 'higiene', unit: 'un', minMilli: 0, active: true, usageScope: 'utente', defaultChargeCents: 40 })).items.find((row) => row.name === 'Fralda demo')
if (gloves && residents[0]) {
  await getPool().query('UPDATE supply_items SET current_qty = 20 WHERE facility_id = $1 AND id = $2', [FACILITY_ID, gloves.id])
}
const supplier = await saveSupplier(token, { name: 'Farmácia Central', taxId: '', phone: '', email: '', category: 'clinico' })
const supplierId = supplier.suppliers.find((row) => row.name === 'Farmácia Central')?.id ?? null
if (residents[1]) {
  await receiveResidentGoods(token, { residentId: residents[1], itemName: 'Creme da família', itemKind: 'higiene', ownership: 'familia', unit: 'un', quantityMilli: 1_000, minMilli: 2_000, expiryDate: '', notes: 'Família', unitCostCents: 0, chargeAccount: false, supplierId: null, invoiceNumber: '' })
  await receiveResidentGoods(token, { residentId: residents[1], itemName: 'Pomada do utente', itemKind: 'medicacao', ownership: 'farmacia_utente', unit: 'un', quantityMilli: 1_000, minMilli: 0, expiryDate: '', notes: '', unitCostCents: 200, chargeAccount: true, supplierId: null, invoiceNumber: '' })
  if (supplierId) {
    await receiveResidentGoods(token, { residentId: residents[1], itemName: 'Xarope do lar', itemKind: 'medicacao', ownership: 'farmacia_lar', unit: 'un', quantityMilli: 1_000, minMilli: 0, expiryDate: '', notes: '', unitCostCents: 300, chargeAccount: true, supplierId, invoiceNumber: 'FT-DEMO-1' })
  }
}

await openOrder(token, { title: 'Lâmpada da enfermaria', description: 'Amostra', priority: 'normal', floorId: p0.id, roomId: null, equipmentId: null })
const registered = await registerDevice(token, { label: 'Quiosque da enfermaria', deviceKind: 'pda' })
const device = registered.devices.find((row) => row.label === 'Quiosque da enfermaria')
if (device) await setDeviceStatus(token, { deviceId: device.id, status: 'authorized' })
await readDevices(token)

// Amostra de Tickets Internos (ADR-0009): 1 Admissão multi-setor, 1 Avaria PDA (internal), 1 A aguardar confirmação.
await createTicket(token, {
  templateCode: 'admissao',
  title: 'Admissão · D.ª Pires · Q-101',
  description: 'Admissão agendada no Quarto 101 — D.ª Pires.',
  sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
  sectorInstructions: {
    rececao: 'Validar documento civil e entregar guia de horários de visita à família.',
    financeiro: 'Confirmar contrato mensal e responsável financeiro.',
    manutencao: 'Verificar campainha de chamada e instalar grades laterais.',
    enfermagem: 'Validar prescrição de entrada e registar sinais vitais iniciais.',
    cuidados: 'Preparar enxoval e apresentar equipa de turno à utente.',
  },
  residentId: residents[0] ?? null,
  residentSafeLabel: 'D.ª Pires',
  roomCode: 'Q-101',
})
await createCoordinationTicketForTenant(null, {
  facilityId: FACILITY_ID,
  actorStaffId: ADMIN_ID,
  actorSector: 'cuidados',
  source: 'pda',
  templateCode: 'avaria',
  title: 'Campainha do quarto com falha intermitente',
  description: 'Reportado via Modo PDA durante ronda da manhã.',
  sectors: ['manutencao', 'cuidados'],
  roomCode: 'Q-102',
})
const confirmSample = await createTicket(token, {
  templateCode: 'vistoria',
  title: 'Vistoria mensal de segurança — Piso 0',
  description: 'Verificação periódica de iluminação de emergência e acessos.',
  sectors: ['manutencao'],
})
if (confirmSample.subtasks[0]) {
  await updateSubtaskStatus(token, {
    ticketId: confirmSample.id,
    subtaskId: confirmSample.subtasks[0].id,
    status: 'concluida',
  })
  await transitionTicket(token, {
    ticketId: confirmSample.id,
    nextStatus: 'aguardando_confirmacao',
  })
}

console.log('amostra demo aplicada')
await closePool()
