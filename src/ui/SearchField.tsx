import { Search, X } from 'lucide-react'

export type SearchFieldProps = {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  label?: string
  ariaLabel?: string
  className?: string
}

export function SearchField({ value, onChange, placeholder, label, ariaLabel, className = '' }: SearchFieldProps) {
  const visibleLabel = label ?? ariaLabel ?? 'Pesquisar'
  return (
    <label className={`block text-sm text-ink ${className}`}>
      <span className="mb-1.5 block font-medium">{visibleLabel}</span>
      <span className="flex min-h-12 items-center gap-2 rounded-lg border border-line bg-sand px-3 sm:min-h-10">
      <Search className="size-4 shrink-0 text-mist" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? label}
        className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-mist sm:text-sm"
      />
      {value.length > 0 ? (
        <button type="button" aria-label="Limpar pesquisa" onClick={() => onChange('')} className="inline-flex size-11 shrink-0 items-center justify-center text-mist sm:size-9">
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      </span>
    </label>
  )
}
