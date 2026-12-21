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
  return (
    <label className={`flex min-h-10 items-center gap-2 rounded-lg border border-line bg-sand px-3 text-ink ${className}`}>
      {label ? <span className="sr-only">{label}</span> : null}
      <Search className="size-4 shrink-0 text-mist" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? label}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-mist"
      />
      {value.length > 0 ? (
        <button type="button" aria-label="Limpar pesquisa" onClick={() => onChange('')} className="inline-flex size-8 shrink-0 items-center justify-center text-mist">
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </label>
  )
}
