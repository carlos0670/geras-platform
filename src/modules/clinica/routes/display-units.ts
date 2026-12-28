export { celsiusToTenths, formatCelsius, formatIsoDate, formatPtDateTime } from '../../../ui/display-units.ts'

export function optionalWhole(input: string, min: number, max: number): number | null | 'invalid' {
  const text = input.trim()
  if (!text) return null
  if (!/^\d+$/.test(text)) return 'invalid'
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min || value > max) return 'invalid'
  return value
}
