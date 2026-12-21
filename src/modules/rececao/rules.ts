import { HttpError } from '../../core/auth/http-error.ts'
import type { VisitStatus } from './schemas.ts'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CLOCK = /^\d{2}:\d{2}$/

const NEXT: Record<VisitStatus, readonly VisitStatus[]> = {
  pedido: ['aprovado', 'recusado', 'cancelado'],
  aprovado: ['entrou', 'cancelado'],
  recusado: [],
  entrou: ['saiu'],
  saiu: [],
  cancelado: [],
}

export function assertVisitTransition(from: VisitStatus, to: VisitStatus): VisitStatus {
  if (!NEXT[from].includes(to)) throw new HttpError(400, 'transição inválida')
  return to
}

export function assertIsoDate(value: string): string {
  if (!ISO_DATE.test(value)) throw new HttpError(400, 'data inválida')
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year!, month! - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month! - 1 || date.getUTCDate() !== day) {
    throw new HttpError(400, 'data inválida')
  }
  return value
}

export function todayLisbon(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

export function currentLisbonTime(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('hour')}:${pick('minute')}`
}

export function lisbonWallToUtc(date: string, time: string): Date {
  assertIsoDate(date)
  if (!CLOCK.test(time)) throw new HttpError(400, 'hora inválida')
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

export function parseLisbonLocal(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/.exec(value)
  if (!match?.[1] || !match[2]) throw new HttpError(400, 'data inválida')
  return lisbonWallToUtc(match[1], match[2]).toISOString()
}

export function blankToNull(value: string): string | null {
  const text = value.trim()
  return text ? text : null
}
