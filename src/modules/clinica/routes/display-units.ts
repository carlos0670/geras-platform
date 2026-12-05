// A fronteira da UI converte texto decimal para inteiro exato, por concatenação de dígitos, antes da Server Function.

const MAX_TENTHS = 999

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

function splitScaled(value: number, scale: number): { whole: string; fraction: string } | null {
  if (!Number.isSafeInteger(value) || value < 0) return null
  const digits = String(value).padStart(scale + 1, '0')
  return { whole: digits.slice(0, -scale), fraction: digits.slice(-scale) }
}

export function celsiusToTenths(input: string): number | null {
  const text = input.replace(/[\u00A0\u202F]/g, ' ').trim().replace(/\s*(?:°|º)?\s*C$/i, '').trim()
  return scaledInteger(text, 1, MAX_TENTHS)
}

export function formatCelsius(tenths: number): string {
  const parts = splitScaled(tenths, 1)
  if (!parts) return ''
  return `${parts.whole},${parts.fraction}`
}

export function optionalWhole(input: string, min: number, max: number): number | null | 'invalid' {
  const text = input.trim()
  if (!text) return null
  if (!/^\d+$/.test(text)) return 'invalid'
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min || value > max) return 'invalid'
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
