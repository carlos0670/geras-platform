const MAX_CENTS = 10_000_000_000

function stripSymbol(input: string, symbol: string): string {
  const text = input.replace(/[\u00A0\u202F]/g, ' ').trim()
  if (text.startsWith(symbol)) return text.slice(symbol.length).trim()
  if (text.endsWith(symbol)) return text.slice(0, -symbol.length).trim()
  return text
}

function wholeDigits(whole: string): string | null {
  const text = whole.trim()
  if (/^\d+$/.test(text)) return text
  if (/^\d{1,3}(?: \d{3})+$/.test(text) || /^\d{1,3}(?:\.\d{3})+$/.test(text)) return text.replace(/[ .]/g, '')
  return null
}

function scaledInteger(input: string, scale: number, max: number): number | null {
  const text = input.trim()
  if (!text) return null
  const comma = text.indexOf(',')
  if (comma !== text.lastIndexOf(',')) return null
  const whole = comma === -1 ? text : text.slice(0, comma)
  const fraction = comma === -1 ? '' : text.slice(comma + 1)
  if (fraction.length > scale || (comma !== -1 && fraction.length === 0)) return null
  if (fraction !== '' && !/^\d+$/.test(fraction)) return null
  const digits = wholeDigits(whole)
  if (digits === null) return null
  const scaled = `${digits}${fraction.padEnd(scale, '0')}`.replace(/^0+(?=\d)/, '')
  if (scaled.length > 15) return null
  const value = Number(scaled)
  if (!Number.isSafeInteger(value) || value < 0 || value > max) return null
  return value
}

function grouped(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

function splitScaled(value: number, scale: number): { whole: string; fraction: string } | null {
  if (!Number.isSafeInteger(value) || value < 0) return null
  const digits = String(value).padStart(scale + 1, '0')
  return { whole: digits.slice(0, -scale), fraction: digits.slice(-scale) }
}

export function eurosToCents(input: string): number | null {
  return scaledInteger(stripSymbol(input, '€'), 2, MAX_CENTS)
}

export function formatEuros(cents: number): string {
  const parts = splitScaled(cents, 2)
  if (!parts) return ''
  return `${grouped(parts.whole)},${parts.fraction} €`
}

export function parseWhole(input: string, min: number, max: number): number | null {
  const text = input.trim()
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min || value > max) return null
  return value
}

export function formatIsoDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return ''
  return `${match[3]}/${match[2]}/${match[1]}`
}

export function formatPtDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Europe/Lisbon',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('day')}/${pick('month')}/${pick('year')} ${pick('hour')}:${pick('minute')}`
}

export function formatPtTime(iso: string): string {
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

export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(minutes))
  const h = Math.floor(abs / 60)
  const m = abs % 60
  return `${sign}${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}`
}
