import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'

export type SearchableSelectOption = {
  value: string
  label: string
  keywords?: string
  disabled?: boolean
}

export type SearchableSelectProps = {
  label: string
  value: string
  onChange: (value: string) => void
  options: SearchableSelectOption[]
  placeholder?: string
  emptyLabel?: string
  clearable?: boolean
  disabled?: boolean
  size?: 'md' | 'lg'
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

export function SearchableSelect({ label, value, onChange, options, placeholder = 'Selecionar', emptyLabel = 'Sem opções', clearable = false, disabled = false, size = 'md' }: SearchableSelectProps) {
  const id = useId()
  const listboxId = `${id}-listbox`
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const selected = options.find((option) => option.value === value)

  const filtered = useMemo(() => {
    const needle = normalize(query)
    return options.filter((option) => !needle || normalize(`${option.label} ${option.keywords ?? ''}`).includes(needle))
  }, [options, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query, open])

  useEffect(() => {
    function closeOutside(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', closeOutside)
    return () => document.removeEventListener('mousedown', closeOutside)
  }, [])

  function choose(option: SearchableSelectOption) {
    if (option.disabled) return
    onChange(option.value)
    setOpen(false)
    setQuery('')
  }

  const height = size === 'lg' ? 'min-h-12' : 'min-h-10'

  return (
    <div ref={containerRef} className="flex flex-col gap-1">
      <label id={`${id}-label`} className="text-sm font-medium text-ink">{label}</label>
      <div className={`relative flex ${height} items-center rounded-lg border border-line bg-sand text-ink`}>
        <button
          type="button"
          disabled={disabled}
          aria-labelledby={`${id}-label`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          onClick={() => setOpen((current) => !current)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setOpen(true)
              setActiveIndex((current) => {
                if (filtered.length === 0) return 0
                return event.key === 'ArrowDown' ? Math.min(current + 1, filtered.length - 1) : Math.max(current - 1, 0)
              })
            }
          }}
          className="flex min-h-10 flex-1 items-center justify-between px-3 text-left text-sm disabled:opacity-50"
        >
          <span className={selected ? '' : 'text-mist'}>{selected?.label ?? placeholder}</span>
          <ChevronDown className="size-4 text-mist" aria-hidden="true" />
        </button>
        {clearable && value ? (
          <button type="button" aria-label="Limpar seleção" disabled={disabled} onClick={() => onChange('')} className="mr-1 inline-flex size-8 items-center justify-center text-mist">
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="relative z-20">
          <div className="absolute left-0 right-0 top-1 rounded-lg border border-line bg-sand p-2 shadow-lg">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Pesquisar"
              aria-label={`Pesquisar ${label}`}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setOpen(false)
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setActiveIndex((current) => Math.min(current + 1, filtered.length - 1))
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setActiveIndex((current) => Math.max(current - 1, 0))
                } else if (event.key === 'Enter' && filtered[activeIndex]) {
                  event.preventDefault()
                  choose(filtered[activeIndex])
                }
              }}
              autoFocus
              className="h-10 w-full rounded-md border border-line bg-sand px-3 text-sm outline-none"
            />
            <div id={listboxId} role="listbox" aria-label={label} className="mt-1 max-h-56 overflow-y-auto">
              {filtered.length === 0 ? <p className="px-3 py-2 text-sm text-mist">{emptyLabel}</p> : null}
              {filtered.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  disabled={option.disabled}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option)}
                  className={`flex min-h-10 w-full items-center rounded-md px-3 text-left text-sm disabled:opacity-50 ${index === activeIndex ? 'bg-sand-muted text-ink' : 'text-ink'}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
