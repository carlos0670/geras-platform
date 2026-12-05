import { HttpError } from '../../core/auth/http-error.ts'

// ADR-0007: o corte é o dia configurado no lar (padrão 20, faixa 1..31), não o calendário fixo.
export function assertPayrollCutoffDay(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 31) throw new HttpError(400, 'dia de corte inválido')
  return value
}

function monthLength(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// ADR-0007: o período fecha no dia de corte do mês e abre no dia seguinte ao corte do mês anterior.
export function payrollWindow(
  cutoffDay: number,
  year: number,
  month: number,
): { periodStart: string; periodEnd: string } {
  const cutoff = assertPayrollCutoffDay(cutoffDay)
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new HttpError(400, 'período inválido')
  }
  const endDay = Math.min(cutoff, monthLength(year, month))
  const previousMonth = month === 1 ? 12 : month - 1
  const previousYear = month === 1 ? year - 1 : year
  const previousCutoff = Math.min(cutoff, monthLength(previousYear, previousMonth))
  const start = new Date(Date.UTC(previousYear, previousMonth - 1, previousCutoff))
  start.setUTCDate(start.getUTCDate() + 1)
  return {
    periodStart: isoDate(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate()),
    periodEnd: isoDate(year, month, endDay),
  }
}
