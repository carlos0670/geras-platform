import { HttpError } from '../../core/auth/http-error.ts'
import type { AlertLevel, NoteStatus, ShiftCode } from './schemas.ts'

const KEYWORDS: ReadonlyArray<{ needle: string; label: string }> = [
  { needle: 'queda', label: 'queda' },
  { needle: 'convulsao', label: 'convulsão' },
  { needle: 'falta de ar', label: 'falta de ar' },
  { needle: 'sangramento', label: 'sangramento' },
  { needle: 'nao responde', label: 'não responde' },
  { needle: 'dor forte', label: 'dor forte' },
]

export type VitalReading = {
  sys: number | null
  dia: number | null
  glucose: number | null
  tempTenths: number | null
}

export type VitalLimits = {
  sysHigh: number
  sysLow: number
  diaHigh: number
  glucoseHigh: number
  glucoseLow: number
  tempHighTenths: number
}

export type NoteAction = 'sign' | 'validate' | 'publish'

export function foldClinicalText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export function findCriticalKeyword(text: string): string | null {
  const folded = foldClinicalText(text)
  for (const item of KEYWORDS) {
    if (folded.includes(item.needle)) return item.label
  }
  return null
}

export function assertVitalReading(reading: VitalReading): void {
  if (reading.sys === null && reading.dia === null && reading.glucose === null && reading.tempTenths === null) {
    throw new HttpError(400, 'indique pelo menos um sinal vital')
  }
}

export function vitalFindings(reading: VitalReading, limits: VitalLimits): string[] {
  const found: string[] = []
  if (reading.sys !== null && (reading.sys >= limits.sysHigh || reading.sys < limits.sysLow)) found.push('tensão sistólica')
  if (reading.dia !== null && reading.dia >= limits.diaHigh) found.push('tensão diastólica')
  if (reading.glucose !== null && (reading.glucose >= limits.glucoseHigh || reading.glucose < limits.glucoseLow)) {
    found.push('glicemia')
  }
  if (reading.tempTenths !== null && reading.tempTenths >= limits.tempHighTenths) found.push('temperatura')
  return found
}

export function formatTenths(tenths: number): string {
  const whole = Math.trunc(tenths / 10)
  const fraction = Math.abs(tenths % 10)
  return `${whole},${fraction}`
}

export function vitalSummary(reading: VitalReading, note: string | null): string {
  const parts: string[] = []
  if (reading.sys !== null && reading.dia !== null) parts.push(`TA ${reading.sys}/${reading.dia}`)
  else if (reading.sys !== null) parts.push(`Sistólica ${reading.sys}`)
  else if (reading.dia !== null) parts.push(`Diastólica ${reading.dia}`)
  if (reading.glucose !== null) parts.push(`Glicemia ${reading.glucose}`)
  if (reading.tempTenths !== null) parts.push(`Temperatura ${formatTenths(reading.tempTenths)} °C`)
  if (note) parts.push(note)
  return parts.join('. ')
}

export function alertFromFindings(
  keyword: string | null,
  findings: readonly string[],
): { level: AlertLevel; title: string; details: string } | null {
  if (!keyword && findings.length === 0) return null
  if (keyword) {
    const details = findings.length > 0 ? `Sinais fora do limiar: ${findings.join(', ')}` : 'Palavra crítica no registo'
    return { level: 'critico', title: keyword, details }
  }
  return { level: 'prioridade', title: 'Sinais vitais fora do limiar', details: findings.join(', ') }
}

export function assertNoteTransition(
  mode: 'formal' | 'simplificado',
  status: NoteStatus,
  action: NoteAction,
): NoteStatus {
  if (mode === 'formal' && action === 'sign' && status === 'rascunho') return 'assinada'
  if (mode === 'formal' && action === 'validate' && status === 'assinada') return 'validada'
  if (mode === 'simplificado' && action === 'publish' && status === 'rascunho') return 'publicada'
  throw new HttpError(400, 'transição da nota inválida')
}

export function noteIsMutable(status: NoteStatus): boolean {
  return status === 'rascunho'
}

export function addendumAllowed(status: NoteStatus): boolean {
  return status === 'assinada' || status === 'validada' || status === 'publicada'
}

export function assertNoteBody(parts: {
  subjective: string | null
  objective: string | null
  assessment: string | null
  plan: string | null
}): void {
  if (!parts.subjective && !parts.objective && !parts.assessment && !parts.plan) {
    throw new HttpError(400, 'a nota está vazia')
  }
}

export function assertMedPending(status: string): void {
  if (status !== 'aprazado' && status !== 'sos') throw new HttpError(400, 'medicação já tratada')
}

export function assertSingleFinancialResponsible(flags: readonly boolean[]): void {
  if (flags.length === 0) return
  const marked = flags.filter(Boolean).length
  if (marked !== 1) throw new HttpError(400, 'indique um responsável financeiro')
}

export function assertAssignableRoom<T extends { allowsResidents: boolean; status: string }>(
  room: T | undefined,
): asserts room is T {
  if (!room || !room.allowsResidents) throw new HttpError(400, 'este piso não admite utentes')
  if (room.status === 'inativo' || room.status === 'em_manutencao') throw new HttpError(400, 'quarto indisponível')
}

export function assertVacancy(capacity: number, occupiedByOthers: number): void {
  if (!Number.isInteger(capacity) || capacity < 1 || occupiedByOthers >= capacity) {
    throw new HttpError(400, 'quarto sem vaga')
  }
}

export function assertActiveEpisode(status: string): void {
  if (status !== 'ativo' && status !== 'internado') throw new HttpError(400, 'utente sem episódio ativo')
}

export function assertAlertTransition(current: string, next: 'visto' | 'resolvido'): void {
  if (current === 'resolvido') throw new HttpError(400, 'alerta já resolvido')
  if (current === 'visto' && next === 'visto') throw new HttpError(400, 'alerta já visto')
  if (current !== 'aberto' && current !== 'visto') throw new HttpError(400, 'alerta inválido')
}

export function blankToNull(value: string): string | null {
  const text = value.trim()
  return text === '' ? null : text
}

export function assertIsoDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, 'data inválida')
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day!))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month! - 1 || date.getUTCDate() !== day) {
    throw new HttpError(400, 'data inválida')
  }
  return value
}

export function assertDischarge(status: string, dischargedOn: string): string | null {
  if (status === 'alta' || status === 'obito') {
    if (!dischargedOn) throw new HttpError(400, 'indique a data de saída')
    return assertIsoDate(dischargedOn)
  }
  return null
}

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = assertIsoDate(iso).split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day! + days))
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function lisbonWallToUtc(date: string, time: string): Date {
  assertIsoDate(date)
  if (!/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'hora inválida')
  const guess = new Date(`${date}T${time}:00Z`)
  if (Number.isNaN(guess.getTime())) throw new HttpError(400, 'data inválida')
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(guess)
  const pick = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 'NaN')
  const asZoned = Date.UTC(pick('year'), pick('month') - 1, pick('day'), pick('hour'), pick('minute'), pick('second'))
  return new Date(guess.getTime() - (asZoned - guess.getTime()))
}

export function shiftBounds(shiftDate: string, shiftCode: ShiftCode): { start: Date; end: Date } {
  const date = assertIsoDate(shiftDate)
  if (shiftCode === 'M') return { start: lisbonWallToUtc(date, '07:00'), end: lisbonWallToUtc(date, '15:00') }
  if (shiftCode === 'T') return { start: lisbonWallToUtc(date, '15:00'), end: lisbonWallToUtc(date, '23:00') }
  return { start: lisbonWallToUtc(date, '23:00'), end: lisbonWallToUtc(addIsoDays(date, 1), '07:00') }
}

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

export function currentShift(now: Date): { shiftDate: string; shiftCode: ShiftCode } {
  const clock = lisbonClock(now)
  const minutes = clock.hour * 60 + clock.minute
  if (minutes >= 7 * 60 && minutes < 15 * 60) return { shiftDate: clock.date, shiftCode: 'M' }
  if (minutes >= 15 * 60 && minutes < 23 * 60) return { shiftDate: clock.date, shiftCode: 'T' }
  if (minutes >= 23 * 60) return { shiftDate: clock.date, shiftCode: 'N' }
  return { shiftDate: addIsoDays(clock.date, -1), shiftCode: 'N' }
}

export function todayLisbon(now = new Date()): string {
  return lisbonClock(now).date
}

const KIND_LABEL: Record<string, string> = {
  higiene: 'Higiene',
  refeicao: 'Refeição',
  decubito: 'Decúbito',
  vitais: 'Sinais vitais',
  medicacao: 'Medicação',
  ocorrencia: 'Ocorrência',
  nota: 'Nota',
}

export function formatLisbonClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Europe/Lisbon',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('hour')}:${pick('minute')}`
}

export function handoverDraft(input: {
  shiftDate: string
  shiftCode: ShiftCode
  events: Array<{ occurredAt: string; kind: string; summary: string; residentName: string }>
}): string {
  const label = input.shiftCode === 'M' ? 'manhã' : input.shiftCode === 'T' ? 'tarde' : 'noite'
  const [year, month, day] = assertIsoDate(input.shiftDate).split('-')
  const heading = `Passagem de turno da ${label} em ${day}/${month}/${year}`
  if (input.events.length === 0) return `${heading}\nSem ocorrências neste turno.`
  const lines = input.events.map((event) => {
    const kind = KIND_LABEL[event.kind] ?? 'Registo'
    return `${formatLisbonClock(event.occurredAt)} · ${event.residentName} · ${kind} · ${event.summary}`
  })
  return [heading, ...lines].join('\n')
}
