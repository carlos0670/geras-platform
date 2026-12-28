import { lisbonToday } from '../../../ui/display-units.ts'

export { eurosToCents, formatEuros, formatIsoDate, formatPercent, formatQty, lisbonToday, percentToBps, qtyToMilli } from '../../../ui/display-units.ts'

export function lisbonYear(now = new Date()): number {
  return Number(lisbonToday(now).slice(0, 4))
}

export function lisbonMonth(now = new Date()): number {
  return Number(lisbonToday(now).slice(5, 7))
}
