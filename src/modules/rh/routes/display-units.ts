export { eurosToCents, formatEuros, formatIsoDate, formatPtDateTime, formatPtTime } from '../../../ui/display-units.ts'

export function parseWhole(input: string, min: number, max: number): number | null {
  const text = input.trim()
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min || value > max) return null
  return value
}

export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(minutes))
  const h = Math.floor(abs / 60)
  const m = abs % 60
  return `${sign}${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}`
}
