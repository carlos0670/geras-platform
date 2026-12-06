import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'

export function SelectField({
  label,
  children,
  className = '',
  ...props
}: { label: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="block text-sm text-ink">
      <span className="mb-1.5 block font-medium">{label}</span>
      <select className={`h-10 w-full rounded-lg border border-line bg-sand px-3 text-ink ${className}`} {...props}>
        {children}
      </select>
    </label>
  )
}

export function AreaField({
  label,
  ...props
}: { label: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="block text-sm text-ink">
      <span className="mb-1.5 block font-medium">{label}</span>
      <textarea className="min-h-24 w-full rounded-lg border border-line bg-sand px-3 py-2 text-ink" rows={3} {...props} />
    </label>
  )
}

export function FormStack({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6">{children}</div>
}
