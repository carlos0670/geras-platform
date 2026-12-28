// Seed de ANÁLISE: todas as rotinas vivas ao mesmo tempo, dados fictícios.
// Base: seed-demo --with-pending (subprocesso). Por cima, acrescenta estados
// vivos por funções de serviço; SQL direto só para envelhecer registos
// (alertas/faturas antigos), como histórico fechado. Proibido em produção.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSession } from '../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../src/core/db/index.ts'
import {
  administerMed, listAlerts, prepareHandover, prescribeMed, publishClinicalNote,
  readNursing, recordFieldCareForTenant, recordVitals, refuseMed, resolveAlert,
  saveClinicalNote, saveHandover, signClinicalNote, validateClinicalNote,
} from '../src/modules/clinica/service.ts'
import { openOrder, saveEquipment, startOrder } from '../src/modules/estrutura/service.ts'
import { addFacilityHoliday, registerDevice, saveIntegration } from '../src/modules/gestao/service.ts'
import {
  approveVisit, closeGate, openResidentGate, openStaffGate, readVisits, registerWalkIn,
  requestVisit, sendFamilyMessage,
} from '../src/modules/rececao/service.ts'
import {
  acceptOwnShiftSwap, proposeShiftSwap, readAttendance, recordAbsence, recordManualAttendance,
  requestVacation, submitOwnAbsence,
} from '../src/modules/rh/service.ts'
import { createTicket, transitionTicket, updateSubtaskStatus, readTicketDetail, addTicketComment } from '../src/modules/tickets/service.ts'

if (process.env.APP_ENV === 'production') { console.error('APP_ENV=production; seed análise recusado'); process.exit(1) }
if (!process.env.DATABASE_URL?.trim()) { console.error('DATABASE_URL em falta'); process.exit(1) }
if (!process.env.SECRETS_MASTER_KEY?.trim()) process.env.SECRETS_MASTER_KEY = Buffer.alloc(32, 0x47).toString('base64')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const reset = process.argv.includes('--reset')
const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Lisbon' })
const day = (offset: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10) }
const log: string[] = []
async function step(name: string, fn: () => Promise<unknown>) {
  try { await fn(); log.push(`OK  ${name}`) } catch (e) { log.push(`FALHA ${name}: ${(e as Error).message}`) }
}

// 1. Base demo com pendentes
const args = ['--experimental-strip-types', 'scripts/seed-demo.ts', '--with-pending', ...(reset ? ['--reset'] : [])]
const base = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env: process.env })
if (base.status !== 0) { console.error('seed-demo base falhou'); process.exit(base.status ?? 1) }

const pool = getPool()
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[]
const staff = await q<{ id: string; badge_code: string }>('SELECT id, badge_code FROM staff WHERE facility_id=$1 AND active ORDER BY badge_code', [FACILITY_ID])
const byBadge = (b: string) => staff.find((s) => s.badge_code === b)?.id ?? staff[0]!.id
const residents = await q<{ id: string; full_name: string }>("SELECT id, full_name FROM residents WHERE facility_id=$1 AND status='ativo' ORDER BY full_name LIMIT 12", [FACILITY_ID])
const families = await q<{ id: string; resident_id: string }>('SELECT id, resident_id FROM families WHERE facility_id=$1 LIMIT 12', [FACILITY_ID])
const rooms = await q<{ id: string; code: string; floor_id: string }>('SELECT id, code, floor_id FROM rooms WHERE facility_id=$1 ORDER BY code LIMIT 20', [FACILITY_ID])
const token = (await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })).token
const R = (i: number) => residents[i % residents.length]!.id

// 2. Clínica / Enfermaria: medicação em todos os estados
await step('clinica medicação vencida/por administrar/SOS', async () => {
  await prescribeMed(token, { residentId: R(0), name: 'Furosemida', dose: '40 mg', dueTime: '06:00', sos: false })
  await prescribeMed(token, { residentId: R(1), name: 'Omeprazol', dose: '20 mg', dueTime: '07:30', sos: false })
  await prescribeMed(token, { residentId: R(2), name: 'Insulina glargina', dose: '12 UI', dueTime: '21:00', sos: false })
  await prescribeMed(token, { residentId: R(3), name: 'Paracetamol SOS', dose: '1 g', dueTime: '', sos: true })
  await prescribeMed(token, { residentId: R(4), name: 'Amlodipina', dose: '5 mg', dueTime: '08:00', sos: false })
  await prescribeMed(token, { residentId: R(5), name: 'Sertralina', dose: '50 mg', dueTime: '09:00', sos: false })
})
await step('clinica medicação administrada e recusada', async () => {
  const board = await readNursing(token)
  const meds = (board as { meds?: { id: string; name: string }[] }).meds ?? []
  const amlo = meds.find((m) => m.name === 'Amlodipina'); const sert = meds.find((m) => m.name === 'Sertralina')
  if (amlo) await administerMed(token, { medId: amlo.id, reason: '' })
  if (sert) await refuseMed(token, { medId: sert.id, reason: 'Utente recusou, referiu náuseas; enfermagem avisada.' })
})
await step('clinica sinais vitais normais/anormais', async () => {
  await recordVitals(token, { residentId: R(0), sys: 122, dia: 78, glucose: 104, tempTenths: 366, note: 'Controlo de rotina' })
  await recordVitals(token, { residentId: R(1), sys: 186, dia: 102, glucose: 248, tempTenths: 388, note: 'Febre e TA elevada, médico contactado' })
  await recordVitals(token, { residentId: R(2), sys: 98, dia: 60, glucose: 62, tempTenths: 359, note: 'Hipoglicemia ligeira, reforço dado' })
})
await step('clinica notas SOAP rascunho/assinada/publicada', async () => {
  const n1 = await saveClinicalNote(token, { id: null, residentId: R(0), subjective: 'Refere dor no joelho direito.', objective: 'Edema ligeiro, marcha com apoio.', assessment: 'Dor articular provável.', plan: 'Gelo, analgesia SOS, reavaliar amanhã.' })
  const notes1 = (n1 as { notes?: { id: string }[] }).notes ?? []
  const n2 = await saveClinicalNote(token, { id: null, residentId: R(1), subjective: 'Cansaço e falta de ar ao esforço.', objective: 'SpO2 93%, TA 186/102, temp 38,8.', assessment: 'Possível infeção respiratória.', plan: 'Médico contactado, vigilância horária.' })
  const notes2 = (n2 as { notes?: { id: string }[] }).notes ?? []
  const id2 = notes2.find((n) => !notes1.some((m) => m.id === n.id))?.id ?? notes2[0]?.id
  if (id2) { await signClinicalNote(token, { noteId: id2 }); await validateClinicalNote(token, { noteId: id2 }) } // modo formal: rascunho -> assinada -> validada
})
await step('clinica PDA higiene/refeição/decúbito/ocorrência', async () => {
  const kinds = [
    ['higiene', 'Higiene completa e mudança de fralda.'], ['refeicao', 'Comeu metade do almoço, boa hidratação.'],
    ['decubito', 'Mudança de decúbito para lateral esquerdo.'], ['ocorrencia', 'Queda sem lesão no corredor, levantado com ajuda, vigilância.'],
  ] as const
  for (let i = 0; i < kinds.length; i++) {
    await recordFieldCareForTenant({ facilityId: FACILITY_ID, staffId: byBadge('CM01') }, {
      residentId: R(i), source: 'pda_kiosk', kind: kinds[i]![0], summary: kinds[i]![1],
      clientEventUuid: randomUUID(), occurredAt: new Date(Date.now() - i * 3600_000).toISOString(),
    })
  }
})
await step('clinica alertas envelhecidos/visto', async () => {
  const board = await listAlerts(token)
  const alerts = (board as { alerts?: { id: string; status: string }[] }).alerts ?? []
  // Envelhecer alertas abertos para a direção ver exceções antigas (histórico).
  await pool.query("UPDATE alerts SET created_at = now() - interval '3 days' WHERE facility_id=$1 AND status='aberto'", [FACILITY_ID])
  const open = alerts.find((a) => a.status === 'aberto')
  if (open) await resolveAlert(token, { alertId: open.id, status: 'visto' })
})
await step('clinica passagem de hoje por aprovar', async () => {
  const prep = await prepareHandover(token, { shiftDate: today, shiftCode: 'M' })
  await saveHandover(token, { shiftDate: today, shiftCode: 'M', body: `${(prep as { body?: string }).body || ''}\n[Análise] Utente R1 febril, vigilância; medicação das 06:00 por administrar; queda sem lesão registada.` })
})

// 3. RH: falta, baixa, troca, férias, picagem manual
await step('rh baixa pendente (própria) e registada', async () => {
  await submitOwnAbsence({ facilityId: FACILITY_ID, staffId: byBadge('CM02') }, { startsOn: day(0), endsOn: day(2), kind: 'baixa_medica', notes: 'Atestado a entregar' })
  await recordAbsence(token, { staffId: byBadge('CT02'), startsOn: day(-1), endsOn: day(3), kind: 'baixa_medica', notes: 'Baixa médica registada pelo RH' })
})
await step('rh férias pendentes futuras', async () => {
  await requestVacation(token, { staffId: byBadge('CM03'), startsOn: day(20), endsOn: day(27) })
  await requestVacation(token, { staffId: byBadge('EN02'), startsOn: day(35), endsOn: day(42) })
})
await step('rh troca por folga aceite com ticket rh/direção/cuidados', async () => {
  // Direção autoriza o perfil Cuidadora Responsável a ver todas as trocas:
  // só assim o setor cuidados entra no ticket da troca aceite.
  await pool.query(
    `INSERT INTO role_permissions (facility_id, role_id, permission)
     SELECT $1, id, 'rh.swap.view_all' FROM roles WHERE facility_id=$1 AND code='chefia_cuidados'
     ON CONFLICT DO NOTHING`,
    [FACILITY_ID],
  )
  // Exemplo bem visível de troca por folga: CM04 de manhã, CM05 de folga
  // nesse dia; ao aceitar, o ticket diz quem cede/recebe a folga.
  await pool.query(
    `INSERT INTO scale_cells (facility_id, staff_id, work_date, cell_code, is_rectified, updated_by)
     VALUES ($1, $2, $4::date, 'M', FALSE, $2), ($1, $3, $4::date, 'DSR', FALSE, $3)
     ON CONFLICT (facility_id, staff_id, work_date) DO UPDATE SET cell_code = EXCLUDED.cell_code`,
    [FACILITY_ID, byBadge('CM04'), byBadge('CM05'), day(3)],
  )
  const board = await proposeShiftSwap(token, { proposerId: byBadge('CM04'), colleagueId: byBadge('CM05'), workDate: day(3) })
  const swap = (board as { swaps?: { id: string; status: string }[] }).swaps?.find((w) => w.status === 'proposta')
  if (swap) await acceptOwnShiftSwap({ facilityId: FACILITY_ID, staffId: byBadge('CM05') }, { swapId: swap.id })
  await proposeShiftSwap(token, { proposerId: byBadge('CT03'), colleagueId: byBadge('CT04'), workDate: day(4) })
})
await step('rh picagem manual pendente hoje', async () => {
  await recordManualAttendance(token, { staffId: byBadge('CM06'), workDate: today, clockInTime: '07:05', clockOutTime: null, endsNextDay: false, breakMinutes: 0, reason: 'Esqueceu crachá, entrada manual', source: 'portaria' })
})

// 4. Receção: dentro agora, visitas hoje/pendentes, walk-in, família
await step('rececao colaboradores dentro agora', async () => {
  await openStaffGate(token, { staffId: byBadge('CM01'), note: 'Turno da manhã' })
  await openStaffGate(token, { staffId: byBadge('EN01'), note: 'Turno da manhã' })
  await openStaffGate(token, { staffId: byBadge('CM07'), note: 'Turno da manhã' })
  // Um colaborador que já entrou e saiu hoje, para a tabela não vir vazia.
  const umaHoraAtras = new Date(Date.now() - 3600_000).toLocaleTimeString('en-GB', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' })
  const board = await openStaffGate(token, { staffId: byBadge('CT01'), note: 'Entrega de manhã', manualTime: umaHoraAtras, manualReason: 'Entrada registada na portaria (análise)' })
  const pass = (board as { passes?: { id: string; personId: string | null; closedAt: string | null }[] }).passes
    ?.find((p) => p.personId === byBadge('CT01') && p.closedAt === null)
  if (pass) await closeGate(token, { passId: pass.id })
})
await step('rececao visitas hoje pendente/aprovada/walk-in', async () => {
  const fam = families.find((f)=>f.resident_id===R(0))
  await requestVisit(token, { residentId: R(0), familyId: fam?.id ?? null, visitorName: 'Filha (análise)', kind: 'visita', scheduledAt: `${today}T15:30`, notes: 'Pedido de hoje por decidir' })
  const v2 = await requestVisit(token, { residentId: R(1), familyId: families.find((f)=>f.resident_id===R(1))?.id ?? null, visitorName: 'Filho (análise)', kind: 'visita', scheduledAt: `${today}T16:00`, notes: '' })
  const visits = (v2 as { visits?: { id: string; visitorName: string }[] }).visits ?? []
  const approved = visits.find((v) => v.visitorName.includes('Filho'))
  if (approved) await approveVisit(token, { visitId: approved.id })
  await registerWalkIn(token, { residentId: R(2), familyId: null, visitorName: 'Sobrinha sem marcação', note: 'Chegou sem agendar' })
  await registerWalkIn(token, { residentId: R(4), familyId: null, visitorName: 'Irmão (análise)', note: 'Visita da manhã' })
  await requestVisit(token, { residentId: R(3), familyId: null, visitorName: 'Saída com família', kind: 'saida', scheduledAt: `${day(1)}T10:00`, notes: 'Saída amanhã por decidir' })
})
await step('rececao mensagem família', async () => {
  if (families[0]) await sendFamilyMessage(token, { familyId: families[0].id, channel: 'canal', purpose: 'mensagem', body: 'O seu familiar passou bem a noite. Visita de hoje aguarda confirmação.' })
})
await step('rececao saída de utente hoje', async () => {
  await openResidentGate(token, { residentId: R(6), note: 'Consulta externa acompanhado' })
  await openResidentGate(token, { residentId: R(7), note: 'Passeio com família' })
  // Outro utente que saiu e já voltou.
  const board = await openResidentGate(token, { residentId: R(8), note: 'Análises no exterior' })
  const pass = (board as { passes?: { id: string; personId: string | null; closedAt: string | null }[] }).passes
    ?.find((p) => p.personId === R(8) && p.closedAt === null)
  if (pass) await closeGate(token, { passId: pass.id })
})

// 5. Estrutura: ordens e equipamentos
await step('estrutura equipamentos manutenção/avariado', async () => {
  await saveEquipment(token, { id: null, name: 'Cadeira de rodas WC-07', serialNo: 'WC-07', status: 'em_manutencao', floorId: rooms[0]?.floor_id ?? null, roomId: null })
  await saveEquipment(token, { id: null, name: 'Ar condicionado sala convívio', serialNo: 'AC-01', status: 'avariado', floorId: rooms[0]?.floor_id ?? null, roomId: null })
})
await step('estrutura ordens aberta/em curso/urgente', async () => {
  await openOrder(token, { title: 'Torneira a pingar WC piso 1', description: 'Perda de água contínua', priority: 'alta', floorId: rooms[0]?.floor_id ?? null, roomId: rooms[0]?.id ?? null, equipmentId: null })
  const b = await openOrder(token, { title: 'Campainha quarto sem som', description: 'Utente não consegue chamar', priority: 'urgente', floorId: rooms[1]?.floor_id ?? null, roomId: rooms[1]?.id ?? null, equipmentId: null })
  const orders = (b as { orders?: { id: string; title: string }[] }).orders ?? []
  const urgent = orders.find((o) => o.title.includes('Campainha'))
  if (urgent) await startOrder(token, { orderId: urgent.id })
  await openOrder(token, { title: 'Pintura corredor piso 2', description: 'Programar quando houver vaga', priority: 'baixa', floorId: rooms[2]?.floor_id ?? null, roomId: rooms[2]?.id ?? null, equipmentId: null })
})

// 6. Tickets: estados e setores
await step('tickets aberto/em curso/aguardando, setores rh/manutenção/enfermagem', async () => {
  // Admissão aberta multi-setor: cada utilizador só vê título/indicações
  // das sub-tarefas do seu setor (e Direção vê tudo); as restantes vêm
  // como «Tarefa restrita de outro setor».
  await createTicket(token, {
    templateCode: 'admissao',
    title: 'Admissão · novo utente · quarto 104',
    description: 'Admissão de amanhã com indicações privadas por setor.',
    sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
    sectorInstructions: {
      rececao: 'Validar documento e entregar horário de visitas.',
      financeiro: 'Confirmar contrato e responsável financeiro.',
      manutencao: 'Verificar campainha e cama articulada.',
      enfermagem: 'Confirmar medicação de entrada.',
      cuidados: 'Preparar enxoval e apresentar o turno.',
    },
    roomCode: '104',
  } as never)
  await createTicket(token, { templateCode: 'geral', title: 'Rever escala de Natal', description: 'Cobertura 24-26 dezembro', sectors: ['rh'] } as never)
  const t2 = await createTicket(token, { templateCode: 'avaria', title: 'Elevador lento piso 2', description: 'Demora e faz ruído', sectors: ['manutencao'] } as never)
  await transitionTicket(token, { ticketId: (t2 as { id: string }).id, nextStatus: 'em_curso' } as never)
  const t3 = await createTicket(token, { templateCode: 'geral', title: 'Stock de pensos em baixo', description: 'Repor antes do fim de semana', sectors: ['enfermagem', 'financeiro'] } as never)
  const detail = await readTicketDetail(token, { ticketId: (t3 as { id: string }).id })
  for (const sub of (detail as { subtasks?: { id: string; status: string }[] }).subtasks ?? []) {
    if (sub.status !== 'concluida') await updateSubtaskStatus(token, { ticketId: (t3 as { id: string }).id, subtaskId: sub.id, status: 'concluida' } as never)
  }
  await addTicketComment(token, { ticketId: (t3 as { id: string }).id, body: 'Encomenda feita, aguarda entrega.' } as never)
  await transitionTicket(token, { ticketId: (t3 as { id: string }).id, nextStatus: 'aguardando_confirmacao' } as never)
})

// 7. Gestão: aparelho pendente, integração desligada, feriado
await step('gestao aparelho PDA pendente', async () => { await registerDevice(token, { label: 'Tablet piso 2 (por autorizar)', deviceKind: 'pda' }) })
await step('gestao integração desligada', async () => {
  await saveIntegration(token, { category: 'whatsapp', provider: 'meta_whatsapp', environment: 'sandbox', enabled: false, configPublic: {}, secret: '' })
})
await step('gestao feriado', async () => { await addFacilityHoliday(token, { holidayDate: day(10), name: 'Feriado municipal (análise)', scope: 'municipal' }) })

// 8. Financeiro leve (faturação fora da análise detalhada): envelhecer fatura aberta
await step('financeiro fecho vencido visível', async () => {
  await pool.query("UPDATE accounting_closings SET due_on = CURRENT_DATE - 12 WHERE id IN (SELECT id FROM accounting_closings WHERE facility_id=$1 AND status IN ('fechado','exportado') AND total_cents > paid_cents LIMIT 1)", [FACILITY_ID])
})

// 9. Resumo de contagens
const counts = await q<{ rotina: string; total: string }>(`
  SELECT 'alertas abertos' rotina, count(*)::text total FROM alerts WHERE facility_id=$1 AND status IN ('aberto','visto')
  UNION ALL SELECT 'meds aprazados/sos', count(*)::text FROM meds WHERE facility_id=$1 AND status IN ('aprazado','sos')
  UNION ALL SELECT 'visitas pedido/aprovado/entrou', count(*)::text FROM visits WHERE facility_id=$1 AND status IN ('pedido','aprovado','entrou')
  UNION ALL SELECT 'portarias abertas', count(*)::text FROM gate_passes WHERE facility_id=$1 AND closed_at IS NULL
  UNION ALL SELECT 'ordens abertas/em curso', count(*)::text FROM maintenance_orders WHERE facility_id=$1 AND status IN ('aberta','em_curso')
  UNION ALL SELECT 'tickets abertos', count(*)::text FROM tickets WHERE facility_id=$1 AND status NOT IN ('concluido','cancelado')
  UNION ALL SELECT 'férias pendentes', count(*)::text FROM vacation_requests WHERE facility_id=$1 AND status='pedido'
  UNION ALL SELECT 'baixas', count(*)::text FROM staff_absences WHERE facility_id=$1
  UNION ALL SELECT 'tickets de troca abertos', count(*)::text FROM shift_swaps w JOIN tickets t ON t.id=w.ticket_id WHERE w.facility_id=$1 AND t.status NOT IN ('concluido','cancelado')
  UNION ALL SELECT 'trocas pendentes', count(*)::text FROM shift_swaps WHERE facility_id=$1 AND status NOT IN ('confirmada','recusada','cancelada')
  UNION ALL SELECT 'passagens rascunho', count(*)::text FROM handovers WHERE facility_id=$1 AND status='rascunho'
  UNION ALL SELECT 'aparelhos', count(*)::text FROM kiosk_devices WHERE facility_id=$1
`, [FACILITY_ID]).catch(() => [])
console.log('\n=== seed análise ===')
console.log(log.join('\n'))
console.log(counts.map((c) => `${c.rotina}: ${c.total}`).join('\n'))
console.log('Credenciais QA: admin / Admin!2026 · PIN PDA CM01: 1357 · CT01: 2468')
await closePool()
