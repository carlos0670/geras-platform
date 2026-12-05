import { HttpError } from '../../core/auth/http-error.ts'
import type { InvoiceStatus, MidMonthRule, PurchaseStatus } from './schemas.ts'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
export const MAX_CENTS = 10_000_000_000
export const MAX_MILLI = 1_000_000_000_000

const INVOICE_NEXT: Record<InvoiceStatus, readonly InvoiceStatus[]> = {
  rascunho: ['emitida'],
  emitida: ['paga_parcial', 'paga', 'em_atraso', 'anulada'],
  paga_parcial: ['paga', 'anulada'],
  em_atraso: ['paga_parcial', 'paga', 'anulada'],
  paga: [],
  anulada: [],
}

const PURCHASE_NEXT: Record<PurchaseStatus, readonly PurchaseStatus[]> = {
  rascunho: ['pendente_aprovacao', 'cancelado'],
  pendente_aprovacao: ['aprovado', 'rejeitado', 'cancelado'],
  aprovado: ['faturado'],
  rejeitado: [],
  faturado: [],
  cancelado: [],
}

export function assertCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CENTS) throw new HttpError(400, 'valor inválido')
  return value
}

export function assertTaxRateBps(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) throw new HttpError(400, 'taxa inválida')
  return value
}

export function centsFromDb(value: string | number | null): number {
  if (value === null) return 0
  if (typeof value === 'number') return assertCents(value)
  if (/^\d+$/.test(value)) return assertCents(Number(value))
  throw new HttpError(400, 'valor inválido')
}

// ADR-0005: o IVA é base × pontos / 10 000, com meio cêntimo para cima, sem float.
export function taxCents(baseCents: number, rateBps: number): number {
  const base = assertCents(baseCents)
  const rate = assertTaxRateBps(rateBps)
  const product = base * rate
  if (!Number.isSafeInteger(product)) throw new HttpError(400, 'valor inválido')
  return Math.floor((product + 5_000) / 10_000)
}

export function assertMilli(value: number, allowZero = false): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_MILLI) throw new HttpError(400, 'quantidade inválida')
  if (!allowZero && value === 0) throw new HttpError(400, 'quantidade inválida')
  return value
}

// ADR-0005: quantidade em milésimos × preço em cêntimos, arredondada ao cêntimo.
export function lineNetCents(quantityMilli: number, unitCents: number): number {
  const milli = assertMilli(quantityMilli)
  const unit = assertCents(unitCents)
  const product = milli * unit
  if (!Number.isSafeInteger(product)) throw new HttpError(400, 'valor inválido')
  return assertCents(Math.floor((product + 500) / 1_000))
}

export function stockValueCents(quantityMilli: number, unitCents: number): number {
  const milli = assertMilli(quantityMilli, true)
  const unit = assertCents(unitCents)
  if (milli === 0 || unit === 0) return 0
  const product = milli * unit
  if (!Number.isSafeInteger(product)) throw new HttpError(400, 'valor inválido')
  return assertCents(Math.floor((product + 500) / 1_000))
}

export function weightedAverageCents(oldMilli: number, oldUnit: number, inMilli: number, inUnit: number): number {
  const previous = assertMilli(oldMilli, true)
  const incoming = assertMilli(inMilli, true)
  const unitOld = assertCents(oldUnit)
  const unitIn = assertCents(inUnit)
  const next = previous + incoming
  if (!Number.isSafeInteger(next) || next > MAX_MILLI) throw new HttpError(400, 'quantidade inválida')
  if (next === 0) return 0
  const total = previous * unitOld + incoming * unitIn
  if (!Number.isSafeInteger(total)) throw new HttpError(400, 'valor inválido')
  return assertCents(Math.floor((total + Math.floor(next / 2)) / next))
}

export function milliToQty(milli: number): string {
  const value = assertMilli(Math.abs(milli), true)
  const sign = milli < 0 ? '-' : ''
  const whole = Math.floor(value / 1_000)
  const fraction = String(value % 1_000).padStart(3, '0')
  return `${sign}${whole}.${fraction}`
}

export function qtyFromDb(value: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(value)
  if (!match?.[2]) throw new HttpError(400, 'quantidade inválida')
  const whole = Number(match[2])
  const fraction = Number((match[3] ?? '').padEnd(3, '0'))
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(fraction)) throw new HttpError(400, 'quantidade inválida')
  const milli = whole * 1_000 + fraction
  const signed = match[1] === '-' ? -milli : milli
  if (signed < 0) return signed
  return assertMilli(signed, true)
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

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isoDay(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function roundDiv(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new HttpError(400, 'valor inválido')
  }
  return Math.floor((numerator + Math.floor(denominator / 2)) / denominator)
}

export function monthChargeCents(
  monthlyCents: number,
  year: number,
  month: number,
  startsOn: string,
  endsOn: string | null,
  rule: MidMonthRule,
): number {
  const monthly = assertCents(monthlyCents)
  const dim = daysInMonth(year, month)
  const monthStart = isoDay(year, month, 1)
  const monthEnd = isoDay(year, month, dim)
  const from = startsOn > monthStart ? startsOn : monthStart
  const to = endsOn && endsOn < monthEnd ? endsOn : monthEnd
  if (from > to) return 0
  const startDay = Number(from.slice(8, 10))
  const endDay = Number(to.slice(8, 10))
  const occupied = endDay - startDay + 1
  if (rule === 'mes_inteiro') return monthly
  if (rule === 'quinzenal') {
    const firstHalf = startDay <= 15
    const secondHalf = endDay > 15
    if (firstHalf && secondHalf) return monthly
    return roundDiv(monthly, 2)
  }
  return assertCents(roundDiv(monthly * occupied, dim))
}

export function dueOnFor(year: number, month: number, dueDay: number, timing: 'antecipada' | 'vencida'): string {
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) throw new HttpError(400, 'dia de vencimento inválido')
  const shift = timing === 'vencida' ? 1 : 0
  const date = new Date(Date.UTC(year, month - 1 + shift, dueDay))
  return isoDay(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

export function assertInvoiceTransition(from: InvoiceStatus, to: InvoiceStatus): InvoiceStatus {
  if (!INVOICE_NEXT[from].includes(to)) throw new HttpError(400, 'transição inválida')
  return to
}

export function assertPurchaseTransition(from: PurchaseStatus, to: PurchaseStatus): PurchaseStatus {
  if (!PURCHASE_NEXT[from].includes(to)) throw new HttpError(400, 'transição inválida')
  return to
}

export function statusAfterPayment(totalCents: number, paidCents: number): 'paga_parcial' | 'paga' {
  if (paidCents <= 0 || paidCents > totalCents) throw new HttpError(400, 'valor inválido')
  return paidCents === totalCents ? 'paga' : 'paga_parcial'
}

export function blankToNull(value: string): string | null {
  const text = value.trim()
  return text ? text : null
}
