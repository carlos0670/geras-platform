import type { Kpi, KpiGroup, ShiftBoard, ShiftCode, ShiftCrew, ShiftSources, ShiftUrgency } from './schemas.ts'

const OPEN_ORDER = new Set(['aberta', 'em_curso'])
const ORDER_PRIORITY = new Set(['baixa', 'normal', 'alta', 'urgente'])
const ALERT_LEVEL = new Set(['aviso', 'prioridade', 'critico'])
const PERSON_KIND = new Set(['staff', 'resident', 'family', 'visitor'])
const LEVEL_RANK: Record<string, number> = { critico: 0, prioridade: 1, aviso: 2 }

function lisbonClock(now: Date): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  let hour = Number(pick('hour'))
  if (hour === 24) hour = 0
  return { date: `${pick('year')}-${pick('month')}-${pick('day')}`, hour, minute: Number(pick('minute')) }
}

function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(year ?? 2000, (month ?? 1) - 1, day ?? 1))
  date.setUTCDate(date.getUTCDate() + days)
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function currentShift(now: Date): { shiftDate: string; shiftCode: ShiftCode } {
  const clock = lisbonClock(now)
  const minutes = clock.hour * 60 + clock.minute
  if (minutes >= 7 * 60 && minutes < 15 * 60) return { shiftDate: clock.date, shiftCode: 'M' }
  if (minutes >= 15 * 60 && minutes < 23 * 60) return { shiftDate: clock.date, shiftCode: 'T' }
  if (minutes >= 23 * 60) return { shiftDate: clock.date, shiftCode: 'N' }
  return { shiftDate: addIsoDays(clock.date, -1), shiftCode: 'N' }
}

function groupFor(label: string): KpiGroup {
  if (['Alertas abertos', 'Utentes ativos', 'Em vigilância', 'Internados', 'Limiar de temperatura', 'Medicação por dar', 'Última temperatura'].includes(label)) return 'clinico'
  if (['A receber', 'A pagar', 'Valor em stock', 'Stock baixo', 'Em atraso', 'Custo das ordens'].includes(label)) return 'financeiro'
  if (label === 'O seu posto') return 'pessoal'
  return 'operacao'
}
function countKpi(label: string, value: number, detail: string | null = null, link?: { to: string; search?: Record<string, string> }): Kpi {
  return { label, group: groupFor(label), kind: 'count', value, detail, link }
}
function ageMinutes(from: string, now: Date): number {
  const parsed = new Date(from.includes('T') && !from.endsWith('Z') ? `${from}:00`.replace(':00:00', ':00') : from)
  const time = parsed.getTime()
  return Number.isFinite(time) ? Math.max(0, Math.floor((now.getTime() - time) / 60000)) : 0
}

function centsKpi(
  label: string,
  value: number,
  detail: string | null = null,
  link?: { to: string; search?: Record<string, string> },
): Kpi {
  return { label, group: groupFor(label), kind: 'cents', value, detail, link }
}

function dueCents(total: number, paid: number): number {
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(paid) || paid < 0 || total < paid) return 0
  return total - paid
}

function sumCents(values: number[]): number {
  let total = 0
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) continue
    total += value
  }
  return total
}

function onShift(cellCode: string, shiftCode: ShiftCode): boolean {
  return cellCode === shiftCode || cellCode === 'D' || cellCode === 'G'
}

function cellLabel(cellCode: string | null): string {
  if (cellCode === 'M') return 'Manhã'
  if (cellCode === 'T') return 'Tarde'
  if (cellCode === 'N') return 'Noite'
  if (cellCode === 'D') return 'Dia'
  if (cellCode === 'G') return 'Geral'
  if (cellCode === 'DSR') return 'Descanso'
  if (cellCode === 'DSC') return 'Descanso compensatório'
  if (cellCode === 'FER') return 'Férias'
  if (cellCode === 'AUS') return 'Ausência'
  return 'Sem escala'
}

function handoverStatus(status: string): ShiftBoard['handover'] {
  if (status === 'rascunho' || status === 'aprovado' || status === 'por_criar') return status
  return null
}

function asLevel(level: string): 'aviso' | 'prioridade' | 'critico' {
  if (level === 'prioridade' || level === 'critico') return level
  return 'aviso'
}

export function composeShiftBoard(sources: ShiftSources, now: Date): ShiftBoard {
  const shift = currentShift(now)
  const kpis: Kpi[] = []

  const openAlerts =
    sources.alerts?.filter((alert) => alert.status === 'aberto' && ALERT_LEVEL.has(alert.level)) ?? null
  if (openAlerts) {
    kpis.push(countKpi('Alertas abertos', openAlerts.length, null, { to: '/clinica', search: { tab: 'alertas', status: 'aberto' } }))
  }

  if (sources.map) {
    const detail =
      sources.map.lodgingRooms > 0
        ? `${sources.map.occupiedBeds} de ${sources.map.lodgingBeds} camas · ${sources.map.occupiedRooms} de ${sources.map.lodgingRooms} quartos`
        : 'Sem quartos de alojamento'
    kpis.push({ label: 'Ocupação', group: 'operacao', kind: 'bps', value: sources.map.occupancyBps, detail, link: { to: '/estrutura', search: { tab: 'mapa' } } })
  }

  const passes = sources.gate?.passes ?? null
  if (passes) {
    const inside = passes.filter((pass) => pass.closedAt === null).length
    kpis.push(countKpi('Movimentos do dia', passes.length, inside === 1 ? '1 ainda no lar' : `${inside} ainda no lar`, { to: '/rececao', search: { tab: 'portaria' } }))
  }

  if (sources.visits) {
    kpis.push(countKpi('Visitas pendentes', sources.visits.filter((visit) => visit.status === 'pedido').length, null, { to: '/rececao', search: { tab: 'visitas' } }))
  }

  if (sources.residents) {
    const active = sources.residents.filter((resident) => resident.status === 'ativo')
    kpis.push(countKpi('Utentes ativos', active.length, null, { to: '/clinica', search: { tab: 'utentes' } }))
    kpis.push(countKpi('Em vigilância', active.filter((resident) => resident.watch).length, null, { to: '/clinica', search: { tab: 'utentes' } }))
    kpis.push(countKpi('Internados', sources.residents.filter((resident) => resident.status === 'internado').length, null, { to: '/clinica', search: { tab: 'utentes' } }))
  }

  const tempHigh = sources.nursing?.tempHighTenths ?? sources.clinicalTenths
  if (tempHigh !== null && tempHigh !== undefined) {
    kpis.push({
      label: 'Limiar de temperatura',
      group: 'clinico',
      kind: 'celsius',
      tenths: tempHigh,
      detail: null,
      link: sources.clinicalTenths !== null
        ? { to: '/configuracao', search: { tab: 'clinica-rh' } }
        : sources.nursing
          ? { to: '/clinica', search: { tab: 'enfermaria' } }
          : undefined,
    })
  }

  if (sources.nursing) {
    const pending = sources.nursing.meds.filter((med) => med.status === 'aprazado' || med.status === 'sos').length
    kpis.push(countKpi('Medicação por dar', pending, null, { to: '/clinica', search: { tab: 'enfermaria' } }))
    const latest = [...sources.nursing.vitals]
      .filter((vital) => vital.tempTenths !== null)
      .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))[0]
    if (latest?.tempTenths !== null && latest?.tempTenths !== undefined) {
      kpis.push({ label: 'Última temperatura', group: 'clinico', kind: 'celsius', tenths: latest.tempTenths, detail: latest.residentName, link: { to: '/clinica', search: { tab: 'enfermaria' } } })
    }
  }

  const crew: ShiftCrew[] | null = sources.scale
    ? sources.scale
        .filter((cell) => cell.workDate === shift.shiftDate && onShift(cell.cellCode, shift.shiftCode))
        .map((cell) => ({ staffName: cell.staffName, cellCode: cell.cellCode }))
    : null
  const presentCount = sources.attendance?.records.filter((record) => record.workDate === shift.shiftDate && record.clockOut === null).length ?? null
  if (crew) kpis.push(countKpi('Equipa de turno', crew.length, presentCount === null ? 'Escalados neste turno' : `${presentCount} presentes de ${crew.length} escalados`, { to: '/rh', search: { tab: 'escala' } }))

  if (sources.attendance) {
    const present = sources.attendance.records.filter((record) => record.workDate === shift.shiftDate && record.clockOut === null)
    kpis.push(countKpi('Presentes', present.length, crew ? `${present.length} presentes de ${crew.length} escalados` : 'Presenças em aberto hoje', { to: '/rh', search: { tab: 'ponto' } }))
    kpis.push(
      countKpi(
        'Extras por decidir',
        sources.attendance.overtime.filter((row) => row.status === 'pendente_aprovacao').length,
        null,
        { to: '/rh', search: { tab: 'ponto' } },
      ),
    )
  }

  if (sources.vacations) {
    kpis.push(countKpi('Férias pedidas', sources.vacations.filter((row) => row.status === 'pedido').length, null, { to: '/rh', search: { tab: 'ferias' } }))
  }

  const openOrders =
    sources.orders
      ?.filter((order) => OPEN_ORDER.has(order.status) && ORDER_PRIORITY.has(order.priority))
      .map((order) => ({
        title: order.title,
        place: order.place,
        status: order.status as 'aberta' | 'em_curso',
        priority: order.priority as 'baixa' | 'normal' | 'alta' | 'urgente',
        totalCents: order.totalCents,
      })) ?? null
  if (openOrders) {
    kpis.push(countKpi('Ordens abertas', openOrders.length, null, { to: '/estrutura', search: { tab: 'ordens' } }))
    const costs = openOrders.map((order) => order.totalCents).filter((value): value is number => value !== null)
    if (costs.length === openOrders.length && (openOrders.length === 0 ? sources.cash !== null : true)) {
      kpis.push(centsKpi('Custo das ordens', sumCents(costs), null, { to: '/estrutura', search: { tab: 'ordens' } }))
    }
  }

  if (sources.fieldResidents !== null) {
    kpis.push(countKpi('Utentes no PDA', sources.fieldResidents, null, { to: '/pda' }))
  }

  if (sources.cash) {
    kpis.push(centsKpi('A receber', sources.cash.receivableCents, `Fechos e faturas antigas reconciliados na Caixa`, { to: '/financeiro', search: { tab: 'caixa' } }))
    kpis.push(centsKpi('A pagar', sources.cash.payableCents, null, { to: '/financeiro', search: { tab: 'caixa' } }))
    kpis.push(centsKpi('Valor em stock', sources.cash.stockCents, null, { to: '/financeiro', search: { tab: 'caixa' } }))
  }

  if (sources.stockLow !== null) kpis.push(countKpi('Stock baixo', sources.stockLow, null, { to: '/financeiro', search: { tab: 'stock' } }))

  if (sources.invoices || sources.closings) {
    const late = (sources.invoices ?? []).filter((invoice) => invoice.status === 'em_atraso')
    const lateClosings = (sources.closings ?? []).filter((closing) => closing.openCents > 0 && closing.dueDate < shift.shiftDate && closing.status !== 'em_revisao')
    const open = sumCents([...late.map((invoice) => dueCents(invoice.totalCents, invoice.paidCents)), ...lateClosings.map((closing) => closing.openCents)])
    kpis.push(centsKpi('Em atraso', open, `${lateClosings.length} fechos · ${late.length} faturas antigas`, { to: '/financeiro', search: { tab: 'faturacao' } }))
  }

  if (sources.own) {
    const detail = sources.own.clockedIn ? 'Presença em aberto' : sources.own.vacationLeft === 1 ? '1 dia de férias' : `${sources.own.vacationLeft} dias de férias`
    kpis.push({ label: 'O seu posto', group: 'pessoal', kind: 'text', value: cellLabel(sources.own.cellCode), detail, link: { to: '/pessoal' } })
  }

  const urgencies: ShiftUrgency[] = []
  for (const alert of openAlerts ?? []) {
    urgencies.push({
      key: `alert-${alert.createdAt}-${alert.title}`,
      title: alert.title,
      detail: alert.residentName ? `Utente: ${alert.residentName}` : 'Alerta clínico aberto',
      owner: alert.ownerName ?? 'Sem dono — assumir na Enfermaria',
      ageMinutes: ageMinutes(alert.createdAt, now),
      tone: alert.level === 'critico' ? 'danger' : 'warn',
      link: { to: '/clinica', search: { tab: 'alertas', status: 'aberto' } },
    })
  }
  const clock = lisbonClock(now)
  for (const med of sources.nursing?.meds ?? []) {
    if (med.status !== 'aprazado' || !med.dueTime) continue
    const [hour, minute] = med.dueTime.split(':').map(Number)
    const due = (hour ?? 0) * 60 + (minute ?? 0)
    const current = clock.hour * 60 + clock.minute
    if (due <= current) urgencies.push({ key: `med-${med.residentName}-${med.name}-${med.dueTime}`, title: `Medicação em atraso: ${med.name}`, detail: `${med.residentName} · prevista ${med.dueTime}`, owner: 'Enfermaria', ageMinutes: current - due, tone: 'danger', link: { to: '/clinica', search: { tab: 'enfermaria' } } })
  }
  if (sources.handover && sources.handover.status !== 'aprovado') {
    urgencies.push({ key: 'handover', title: sources.handover.status === 'por_criar' ? 'Passagem de turno por criar' : 'Passagem de turno em rascunho', detail: 'Fechar antes da troca de turno', owner: 'Equipa de turno', ageMinutes: null, tone: 'warn', link: { to: '/clinica', search: { tab: 'passagem' } } })
  }
  for (const visit of sources.visits ?? []) {
    if (visit.status !== 'pedido') continue
    const age = ageMinutes(visit.scheduledAt, now)
    if (visit.scheduledAt.slice(0, 10) <= shift.shiftDate) urgencies.push({ key: `visit-${visit.visitorName}-${visit.scheduledAt}`, title: `Visita por decidir: ${visit.visitorName}`, detail: `Para ${visit.residentName}`, owner: 'Receção', ageMinutes: age, tone: age > 0 ? 'warn' : 'neutral', link: { to: '/rececao', search: { tab: 'visitas' } } })
  }
  for (const order of sources.orders ?? []) {
    if (!OPEN_ORDER.has(order.status) || (order.priority !== 'alta' && order.priority !== 'urgente')) continue
    urgencies.push({ key: `order-${order.title}-${order.openedAt}`, title: `Ordem ${order.priority}: ${order.title}`, detail: order.place, owner: order.providerName ?? 'Manutenção', ageMinutes: ageMinutes(order.openedAt, now), tone: order.priority === 'urgente' ? 'danger' : 'warn', link: { to: '/estrutura', search: { tab: 'ordens' } } })
  }
  const overtimePending = sources.attendance?.overtime.filter((row) => row.status === 'pendente_aprovacao').length ?? 0
  if (overtimePending > 0) urgencies.push({ key: 'overtime', title: `${overtimePending} horas extra por decidir`, detail: 'Bloqueiam o fecho da folha', owner: 'RH / aprovador', ageMinutes: null, tone: 'warn', link: { to: '/rh', search: { tab: 'ponto' } } })
  const vacationPending = sources.vacations?.filter((row) => row.status === 'pedido').length ?? 0
  if (vacationPending > 0) urgencies.push({ key: 'vacations', title: `${vacationPending} pedidos de férias por decidir`, detail: 'A aguardar decisão', owner: 'RH', ageMinutes: null, tone: 'neutral', link: { to: '/rh', search: { tab: 'ferias' } } })
  if ((sources.stockLow ?? 0) > 0) urgencies.push({ key: 'stock-low', title: `${sources.stockLow} artigos em stock baixo`, detail: 'Verificar antes de faltar', owner: 'Financeiro / stock', ageMinutes: null, tone: 'warn', link: { to: '/financeiro', search: { tab: 'stock' } } })
  for (const closing of sources.closings ?? []) {
    if (closing.openCents > 0 && closing.dueDate < shift.shiftDate && closing.status !== 'em_revisao') {
      urgencies.push({ key: `closing-${closing.residentName}-${closing.dueDate}`, title: `Fecho vencido: ${closing.residentName}`, detail: `Venceu em ${closing.dueDate}`, owner: 'Financeiro', ageMinutes: ageMinutes(`${closing.dueDate}T00:00:00Z`, now), tone: 'warn', link: { to: '/financeiro', search: { tab: 'faturacao' } } })
    }
  }
  urgencies.sort((a, b) => {
    const rank = (tone: ShiftUrgency['tone']) => tone === 'danger' ? 0 : tone === 'warn' ? 1 : 2
    return rank(a.tone) - rank(b.tone) || (b.ageMinutes ?? -1) - (a.ageMinutes ?? -1)
  })

  const holiday = sources.facility?.holidays.find((row) => row.holidayDate === shift.shiftDate) ?? null

  return {
    shiftDate: shift.shiftDate,
    shiftCode: shift.shiftCode,
    handover: sources.handover ? handoverStatus(sources.handover.status) : null,
    visitWindow: sources.facility
      ? { start: sources.facility.visitHoursStart, end: sources.facility.visitHoursEnd }
      : null,
    holidayName: holiday?.name ?? null,
    pdaPinDefined: sources.own ? sources.own.pinDefined : null,
    kpis,
    urgencies,
    alerts: openAlerts
      ? [...openAlerts]
          .sort((left, right) => {
            const rank = (LEVEL_RANK[left.level] ?? 9) - (LEVEL_RANK[right.level] ?? 9)
            if (rank !== 0) return rank
            return left.createdAt.localeCompare(right.createdAt)
          })
          .map((alert) => ({
            level: asLevel(alert.level),
            title: alert.title,
            residentName: alert.residentName,
            ownerName: alert.ownerName,
            createdAt: alert.createdAt,
            ageMinutes: ageMinutes(alert.createdAt, now),
          }))
      : null,
    movements: passes
      ? passes
          .filter((pass) => PERSON_KIND.has(pass.personKind))
          .map((pass) => ({
            personName: pass.personName,
            personKind: pass.personKind as 'staff' | 'resident' | 'family' | 'visitor',
            openedAt: pass.openedAt,
            closedAt: pass.closedAt,
          }))
      : null,
    movementDay: sources.gate?.day ?? null,
    orders: openOrders,
    crew,
  }
}
