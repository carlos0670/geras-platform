import { formatCelsius as formatCelsiusBase } from '../../../ui/display-units.ts'

export { celsiusToTenths, formatIsoDate, formatPtDateTime } from '../../../ui/display-units.ts'

export function formatCelsius(tenths: number): string {
  return formatCelsiusBase(tenths, true)
}

export function formatMonth(year: number, month: number): string {
  const date = new Date(Date.UTC(year, month - 1, 1))
  return new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)
}
