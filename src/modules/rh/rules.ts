import { HttpError } from '../../core/auth/http-error.ts'

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const WORK_SHIFTS = new Set(['M', 'T', 'N', 'D', 'G'])
const MONTHLY_MINUTES = 22 * 8 * 60

export function assertIsoDate(value: string): string {
  const match = ISO.exec(value)
  if (!match) throw new HttpError(400, 'data inválida')
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new HttpError(400, 'data inválida')
  }
  return value
}

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = assertIsoDate(iso).split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day! + days))
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function daysBetween(earlier: string, later: string): number {
  const start = Date.parse(`${assertIsoDate(earlier)}T00:00:00Z`)
  const end = Date.parse(`${assertIsoDate(later)}T00:00:00Z`)
  return Math.round((end - start) / 86_400_000)
}

const LISBON_HM = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Lisbon',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

const LISBON_HMS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Lisbon',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function lisbonClock(now: Date): { date: string; hour: number; minute: number } {
  const parts = LISBON_HM.formatToParts(now)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  let hour = Number(pick('hour'))
  if (hour === 24) hour = 0
  return { date: `${pick('year')}-${pick('month')}-${pick('day')}`, hour, minute: Number(pick('minute')) }
}

export function todayLisbon(now = new Date()): string {
  return lisbonClock(now).date
}

export function lisbonWallToUtc(date: string, time: string): Date {
  assertIsoDate(date)
  if (!CLOCK.test(time)) throw new HttpError(400, 'hora inválida')
  const guess = new Date(`${date}T${time}:00Z`)
  if (Number.isNaN(guess.getTime())) throw new HttpError(400, 'data inválida')
  const parts = LISBON_HMS.formatToParts(guess)
  const pick = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 'NaN')
  const asZoned = Date.UTC(pick('year'), pick('month') - 1, pick('day'), pick('hour'), pick('minute'), pick('second'))
  return new Date(guess.getTime() - (asZoned - guess.getTime()))
}

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isoParts(year: number, month: number, day: number): string {
  const clamped = Math.min(Math.max(day, 1), lastDay(year, month))
  return `${year}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`
}

export function assertCutoffDay(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 31) throw new HttpError(400, 'dia de corte inválido')
  return value
}

export function computePayrollWindow(
  refYear: number,
  refMonth: number,
  cutoffDay: number,
): { periodStart: string; periodEnd: string } {
  if (!Number.isInteger(refYear) || !Number.isInteger(refMonth) || refMonth < 1 || refMonth > 12) {
    throw new HttpError(400, 'mês inválido')
  }
  const cutoff = assertCutoffDay(cutoffDay)
  const periodEnd = isoParts(refYear, refMonth, cutoff)
  const prevYear = refMonth === 1 ? refYear - 1 : refYear
  const prevMonth = refMonth === 1 ? 12 : refMonth - 1
  const periodStart = addIsoDays(isoParts(prevYear, prevMonth, cutoff), 1)
  return { periodStart, periodEnd }
}

export function payrollRefForDate(iso: string, cutoffDay: number): { refYear: number; refMonth: number } {
  const cutoff = assertCutoffDay(cutoffDay)
  const [yearText, monthText, dayText] = assertIsoDate(iso).split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  if (day <= Math.min(cutoff, lastDay(year, month))) return { refYear: year, refMonth: month }
  if (month === 12) return { refYear: year + 1, refMonth: 1 }
  return { refYear: year, refMonth: month + 1 }
}

export function weekdayIndex(iso: string): number {
  const [year, month, day] = assertIsoDate(iso).split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1, day)).getUTCDay()
}

export function businessDays(start: string, end: string, holidays: readonly string[]): string[] {
  const first = assertIsoDate(start)
  const last = assertIsoDate(end)
  if (last < first) throw new HttpError(400, 'o fim é anterior ao início')
  const closed = new Set(holidays)
  const days: string[] = []
  let cursor = first
  while (cursor <= last) {
    const dow = weekdayIndex(cursor)
    if (dow !== 0 && dow !== 6 && !closed.has(cursor)) days.push(cursor)
    if (days.length > 30) throw new HttpError(400, 'o pedido ultrapassa 30 dias úteis')
    cursor = addIsoDays(cursor, 1)
  }
  if (days.length === 0) throw new HttpError(400, 'o período não tem dias úteis')
  return days
}

export function assertFutureDays(days: readonly string[], today: string): void {
  const current = assertIsoDate(today)
  if (days.some((day) => day <= current)) throw new HttpError(400, 'as datas têm de ser posteriores a hoje')
}

export type VacationSplit = {
  previous: number
  current: number
  deductedPrev: number
  deductedCurr: number
}

export function deductVacation(previous: number, current: number, days: number): VacationSplit {
  if (!Number.isInteger(previous) || !Number.isInteger(current) || !Number.isInteger(days) || days < 1) {
    throw new HttpError(400, 'saldo de férias inválido')
  }
  if (previous + current < days) throw new HttpError(400, 'saldo de férias insuficiente')
  const deductedPrev = Math.min(previous, days)
  const deductedCurr = days - deductedPrev
  return {
    previous: previous - deductedPrev,
    current: current - deductedCurr,
    deductedPrev,
    deductedCurr,
  }
}

export function restoreVacation(previous: number, current: number, deductedPrev: number, deductedCurr: number): {
  previous: number
  current: number
} {
  const nextPrev = previous + deductedPrev
  const nextCurr = current + deductedCurr
  if (nextPrev > 30 || nextCurr > 30 || nextPrev < 0 || nextCurr < 0) {
    throw new HttpError(400, 'saldo de férias inválido')
  }
  return { previous: nextPrev, current: nextCurr }
}

export type ScaleLayer = 'open' | 'recent' | 'rectify' | 'closed'

export function scaleEditLayer(input: {
  workDate: string
  today: string
  retroactiveDays: number
  cycleClosed: boolean
}): ScaleLayer {
  if (input.cycleClosed) return 'closed'
  const workDate = assertIsoDate(input.workDate)
  const today = assertIsoDate(input.today)
  if (workDate >= today) return 'open'
  const age = daysBetween(workDate, today)
  if (age <= input.retroactiveDays) return 'recent'
  return 'rectify'
}

const OPEN_MANUAL = ['M', 'T', 'N', 'D', 'G', 'DSR', 'DSC'] as const
export type ManualCell = (typeof OPEN_MANUAL)[number]

export function manualCellCodes(defaultShift: string | null): readonly ManualCell[] {
  if (defaultShift === 'M' || defaultShift === 'T' || defaultShift === 'N' || defaultShift === 'D') {
    return [defaultShift, 'DSR', 'DSC']
  }
  return OPEN_MANUAL
}

export function assertManualCell(defaultShift: string | null, nextCode: string, previousCode: string | null): void {
  if (previousCode === 'FER' || previousCode === 'AUS' || nextCode === 'FER' || nextCode === 'AUS') {
    throw new HttpError(400, 'férias e ausências não se alteram na escala')
  }
  if (!manualCellCodes(defaultShift).some((code) => code === nextCode)) {
    throw new HttpError(400, 'esse turno não está no horário deste colaborador')
  }
}

export function dayAttendanceState(input: {
  cellCode: string | null
  hasClosedPunch: boolean
  absence: { status: string; kind: string } | null
  extraPending: boolean
  workDate?: string
  today?: string
}): string {
  if (input.absence?.status === 'pendente') return 'Baixa pendente'
  if (input.absence?.status === 'aprovada') {
    if (input.absence.kind === 'baixa_medica') return 'Baixa médica'
    if (input.absence.kind === 'falta_justificada') return 'Falta justificada'
    if (input.absence.kind === 'licenca') return 'Licença'
    return 'Falta confirmada'
  }
  if (input.extraPending) return 'Extra pendente'
  if (input.hasClosedPunch) return 'Validado'
  const working = input.cellCode === 'M' || input.cellCode === 'T' || input.cellCode === 'N' || input.cellCode === 'D' || input.cellCode === 'G'
  if (working) {
    if (input.workDate && input.today) {
      if (input.workDate > input.today) return 'Agendado'
      if (input.workDate === input.today) return 'Turno de hoje'
    }
    return 'Sem pica (divergência)'
  }
  if (input.cellCode === 'FER') return 'Férias'
  if (input.cellCode === 'DSR' || input.cellCode === 'DSC') return 'Folga'
  return 'Sem registo'
}

const CELL_DAY_LABEL: Record<string, string> = {
  M: 'turno da manhã',
  T: 'turno da tarde',
  N: 'turno da noite',
  D: 'turno do dia',
  G: 'turno geral',
  DSR: 'folga',
  DSC: 'folga de compensação',
  FER: 'férias',
  AUS: 'ausência',
}

export function cellDayLabel(code: string | null): string {
  return code ? (CELL_DAY_LABEL[code] ?? 'registo na escala') : 'sem turno registado'
}

function isFolga(code: string | null): boolean {
  return code === 'DSR' || code === 'DSC'
}

export function longDatePt(iso: string): string {
  const [year, month, day] = assertIsoDate(iso).split('-').map(Number)
  return new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year!, month! - 1, day!)))
}

export type SwapDayInput = {
  proposerName: string
  colleagueName: string
  workDate: string
  proposerCell: string | null
  colleagueCell: string | null
}

// Resumo curto de quem fica com o quê, para tabelas (RH e Página Pessoal).
export function swapSummary(input: SwapDayInput): string {
  const proposerAfter = cellDayLabel(input.colleagueCell)
  const colleagueAfter = cellDayLabel(input.proposerCell)
  const folgaNote = isFolga(input.colleagueCell) && !isFolga(input.proposerCell)
    ? ` ${input.colleagueName} cede a folga a ${input.proposerName}.`
    : isFolga(input.proposerCell) && !isFolga(input.colleagueCell)
      ? ` ${input.proposerName} cede a folga a ${input.colleagueName}.`
      : ''
  return `${input.proposerName}: ${cellDayLabel(input.proposerCell)} → ${proposerAfter}. ${input.colleagueName}: ${cellDayLabel(input.colleagueCell)} → ${colleagueAfter}.${folgaNote}`
}

// Texto do ticket quando o colega aceita: dias de cada um bem explícitos,
// quem cede/recebe a folga, sem códigos internos de permissão.
export function swapTicketText(input: SwapDayInput): { title: string; description: string } {
  const date = longDatePt(input.workDate)
  const lines = [
    `${input.proposerName} e ${input.colleagueName} aceitaram trocar o dia de ${date}.`,
    `Na escala atual desse dia: ${input.proposerName} está de ${cellDayLabel(input.proposerCell)}; ${input.colleagueName} está de ${cellDayLabel(input.colleagueCell)}.`,
    `Depois da troca: ${input.proposerName} fica de ${cellDayLabel(input.colleagueCell)}; ${input.colleagueName} fica de ${cellDayLabel(input.proposerCell)}.`,
  ]
  if (isFolga(input.colleagueCell) && !isFolga(input.proposerCell)) {
    lines.push(`É uma troca por folga: ${input.colleagueName} cede a sua folga de ${date} a ${input.proposerName} e fica com o ${cellDayLabel(input.proposerCell)} de ${input.proposerName}.`)
  } else if (isFolga(input.proposerCell) && !isFolga(input.colleagueCell)) {
    lines.push(`É uma troca por folga: ${input.proposerName} cede a sua folga de ${date} a ${input.colleagueName} e fica com o ${cellDayLabel(input.colleagueCell)} de ${input.colleagueName}.`)
  }
  lines.push('Aguarda confirmação dos Recursos Humanos / Direção Técnica.')
  return {
    title: `Troca de turno aceite — ${date} (${input.proposerName} e ${input.colleagueName})`,
    description: lines.join('\n'),
  }
}

export function plannedMinutes(cellCode: string | null, dailyShiftMinutes = 480): number {
  // ADR-0007: a duração da ficha substitui o turno fixo de 8 horas.
  if (!Number.isInteger(dailyShiftMinutes) || dailyShiftMinutes < 60 || dailyShiftMinutes > 1440) {
    throw new HttpError(400, 'duração do turno inválida')
  }
  if (cellCode && WORK_SHIFTS.has(cellCode)) return dailyShiftMinutes
  return 0
}

export function detectOvertime(input: { plannedMinutes: number; workedMinutes: number; toleranceMin: number }): number {
  const excess = input.workedMinutes - input.plannedMinutes
  if (excess <= input.toleranceMin) return 0
  return excess
}

function clockMinutes(value: string): number {
  if (!CLOCK.test(value)) throw new HttpError(400, 'janela noturna inválida')
  const [hour, minute] = value.split(':').map(Number)
  return hour! * 60 + minute!
}

function inNight(minuteOfDay: number, start: number, end: number): boolean {
  if (start === end) return false
  if (start < end) return minuteOfDay >= start && minuteOfDay < end
  return minuteOfDay >= start || minuteOfDay < end
}

export function classifyWorkedMinutes(input: {
  clockIn: Date
  clockOut: Date
  breakMinutes: number
  nightStart: string
  nightEnd: string
  holidays: readonly string[]
}): { normal: number; night: number; sundayHoliday: number; worked: number } {
  if (!Number.isInteger(input.breakMinutes) || input.breakMinutes < 0) throw new HttpError(400, 'pausa inválida')
  const gross = Math.trunc((input.clockOut.getTime() - input.clockIn.getTime()) / 60_000)
  if (gross <= 0) throw new HttpError(400, 'a saída tem de ser depois da entrada')
  if (input.breakMinutes >= gross) throw new HttpError(400, 'a pausa excede o tempo trabalhado')
  const limit = input.clockOut.getTime() - input.breakMinutes * 60_000
  const nightStart = clockMinutes(input.nightStart)
  const nightEnd = clockMinutes(input.nightEnd)
  const holidays = new Set(input.holidays)
  let normal = 0
  let night = 0
  let sundayHoliday = 0
  let cursor = input.clockIn.getTime()
  while (cursor + 60_000 <= limit) {
    const remaining = Math.floor((limit - cursor) / 60_000)
    const nextHourMs = (Math.floor(cursor / 3_600_000) + 1) * 3_600_000
    const inSameHour = Math.ceil((nextHourMs - cursor) / 60_000)
    const step = Math.min(remaining, inSameHour)
    const part = lisbonClock(new Date(cursor))
    if (weekdayIndex(part.date) === 0 || holidays.has(part.date)) {
      sundayHoliday += step
    } else {
      const baseMinute = part.hour * 60 + part.minute
      for (let offset = 0; offset < step; offset += 1) {
        if (inNight(baseMinute + offset, nightStart, nightEnd)) night += 1
        else normal += 1
      }
    }
    cursor += step * 60_000
  }
  const worked = normal + night + sundayHoliday
  return { normal, night, sundayHoliday, worked }
}

export function estimateCostCents(salaryCents: number | null, paidMinutes: number): number | null {
  if (salaryCents === null) return null
  if (!Number.isSafeInteger(salaryCents) || salaryCents < 0 || !Number.isSafeInteger(paidMinutes) || paidMinutes < 0) {
    throw new HttpError(400, 'custo estimado inválido')
  }
  if (salaryCents === 0 || paidMinutes === 0) return 0
  const product = salaryCents * paidMinutes
  if (!Number.isSafeInteger(product)) throw new HttpError(400, 'custo estimado inválido')
  return Math.trunc(product / MONTHLY_MINUTES)
}

export function centsFromDb(value: string | number | null): number | null {
  if (value === null) return null
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'valor inválido')
    return value
  }
  if (!/^\d+$/.test(value)) throw new HttpError(400, 'valor inválido')
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) throw new HttpError(400, 'valor inválido')
  return parsed
}

export function assertUsername(value: string): string {
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(value)) throw new HttpError(400, 'utilizador inválido')
  return value
}

function nameTokens(fullName: string): string[] {
  return fullName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}

/** Utilizador por defeito: primeironome.ultimonome, minúsculas, sem acentos. */
export function usernameFromName(fullName: string): string {
  const tokens = nameTokens(fullName)
  if (tokens.length === 0) throw new HttpError(400, 'nome inválido para gerar o utilizador')
  let base = tokens.length === 1 ? tokens[0]! : `${tokens[0]}.${tokens[tokens.length - 1]}`
  while (base.length < 3) base = `${base}0`
  return assertUsername(base.slice(0, 64).replace(/\.+$/, ''))
}

/** Colisão resolve com sufixo numérico: maria.silva, maria.silva2, ... */
export function uniqueUsername(base: string, taken: ReadonlySet<string>): string {
  const used = new Set([...taken].map((value) => value.toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}${suffix}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}

/**
 * PIN por defeito do PDA: iniciais do primeiro e do último nome + ano de
 * nascimento (ex.: Maria Silva, 1985 → MS1985). Sem data de nascimento
 * devolve null: o PIN fica por definir até a ficha a ter.
 */
export function defaultPdaPin(fullName: string, birthDate: string | null): string | null {
  if (!birthDate) return null
  const year = assertIsoDate(birthDate).slice(0, 4)
  const tokens = nameTokens(fullName).filter((token) => /^[a-z]/.test(token))
  if (tokens.length === 0) return null
  const initials =
    tokens.length === 1
      ? (tokens[0]!.slice(0, 2) + tokens[0]![0]).slice(0, 2).toUpperCase()
      : `${tokens[0]![0]}${tokens[tokens.length - 1]![0]}`.toUpperCase()
  return `${initials}${year}`
}

export function assertEmail(value: string): string | null {
  const text = value.trim()
  if (!text) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw new HttpError(400, 'email inválido')
  return text
}

export function blankToNull(value: string): string | null {
  const text = value.trim()
  return text ? text : null
}

export function monthBounds(year: number, month: number): { start: string; end: string } {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new HttpError(400, 'mês inválido')
  }
  const start = `${year}-${String(month).padStart(2, '0')}-01`
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  return { start, end: addIsoDays(next, -1) }
}

export function eachDate(start: string, end: string): string[] {
  const first = assertIsoDate(start)
  const last = assertIsoDate(end)
  if (last < first) throw new HttpError(400, 'o fim é anterior ao início')
  const days: string[] = []
  let cursor = first
  while (cursor <= last) {
    days.push(cursor)
    if (days.length > 366) throw new HttpError(400, 'período demasiado longo')
    cursor = addIsoDays(cursor, 1)
  }
  return days
}

export const PDA_PIN_LOCK_AFTER = 5
export const PDA_PIN_LOCK_MINUTES = 15

export function nextPdaPinLock(fails: number, now = new Date()): Date | null {
  if (!Number.isInteger(fails) || fails < PDA_PIN_LOCK_AFTER) return null
  return new Date(now.getTime() + PDA_PIN_LOCK_MINUTES * 60_000)
}

export function overlapDays(start: string, end: string, periodStart: string, periodEnd: string): string[] {
  const first = start > periodStart ? start : periodStart
  const last = end < periodEnd ? end : periodEnd
  if (last < first) return []
  return eachDate(first, last)
}


export function absenceDeductionCents(
  salaryCents: number | null,
  unjustifiedDays: number,
  dailyShiftMinutes = 480,
): number | null {
  if (!Number.isSafeInteger(unjustifiedDays) || unjustifiedDays < 0) {
    throw new HttpError(400, 'desconto de falta inválido')
  }
  if (unjustifiedDays === 0) return salaryCents === null ? null : 0
  return estimateCostCents(salaryCents, unjustifiedDays * dailyShiftMinutes)
}
