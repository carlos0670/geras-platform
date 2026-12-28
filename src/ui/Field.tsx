import { useId, type InputHTMLAttributes, type ReactNode } from 'react'

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & {
  label: string
  hint?: ReactNode
  size?: 'sm' | 'md' | 'lg'
}

const heights = {
  sm: 'min-h-11 sm:min-h-9',
  md: 'min-h-12 sm:min-h-10',
  lg: 'min-h-12',
} as const

export function Field({ label, hint, size = 'md', id, className = '', ...props }: FieldProps) {
  const generated = useId()
  const fieldId = id ?? generated
  return (
    <label htmlFor={fieldId} className="block text-sm text-ink">
      <span className="mb-1.5 block font-medium">{label}</span>
      <input
        id={fieldId}
        className={`w-full rounded-lg border border-line bg-sand px-3 text-base text-ink sm:text-sm disabled:cursor-not-allowed disabled:bg-sand-muted disabled:opacity-70 ${heights[size]} ${className}`}
        {...props}
      />
      {hint ? <span className="mt-1.5 block text-mist">{hint}</span> : null}
    </label>
  )
}
