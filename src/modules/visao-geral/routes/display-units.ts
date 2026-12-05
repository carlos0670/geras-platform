function grouped(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

function splitScaled(value: number, scale: number): { whole: string; fraction: string } | null {
  if (!Number.isSafeInteger(value) || value < 0) return null
  const digits = String(value).padStart(scale + 1, '0')
  return { whole: digits.slice(0, -scale), fraction: digits.slice(-scale) }
}

export function formatEuros(cents: number): string {
  const parts = splitScaled(cents, 2)
  if (!parts) return ''
  return `${grouped(parts.whole)},${parts.fraction} €`
}

export function formatPercent(bps: number): string {
  const parts = splitScaled(bps, 2)
  if (!parts) return ''
  const fraction = parts.fraction.replace(/0+$/, '')
  return fraction ? `${grouped(parts.whole)},${fraction}%` : `${grouped(parts.whole)}%`
}

export function formatCelsius(tenths: number): string {
  const parts = splitScaled(tenths, 1)
  if (!parts) return ''
  return `${parts.whole},${parts.fraction}`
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
