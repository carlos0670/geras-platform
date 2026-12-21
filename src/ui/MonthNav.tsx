import { ChevronLeft, ChevronRight } from 'lucide-react'

export type MonthNavProps = {
  year: number
  month: number
  onChange: (year: number, month: number) => void
  onReset?: () => void
  label?: string
  disabled?: boolean
}

export function MonthNav({ year, month, onChange, onReset, label, disabled = false }: MonthNavProps) {
  const date = new Date(year, month - 1, 1)
  const formatted = label ?? new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(date)

  function move(delta: number) {
    if (disabled) return
    const next = new Date(year, month - 1 + delta, 1)
    onChange(next.getFullYear(), next.getMonth() + 1)
  }

  return (
    <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-sand p-1">
      <button type="button" aria-label="Mês anterior" disabled={disabled} onClick={() => move(-1)} className="inline-flex size-10 items-center justify-center rounded-md text-ink disabled:opacity-50">
        <ChevronLeft className="size-4" aria-hidden="true" />
      </button>
      <button type="button" title="Voltar ao mês atual" aria-live="polite" disabled={disabled} onClick={onReset} className="h-10 min-w-32 px-2 text-sm font-medium tabular-nums text-ink disabled:opacity-50">
        {formatted}
      </button>
      <button type="button" aria-label="Mês seguinte" disabled={disabled} onClick={() => move(1)} className="inline-flex size-10 items-center justify-center rounded-md text-ink disabled:opacity-50">
        <ChevronRight className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}
