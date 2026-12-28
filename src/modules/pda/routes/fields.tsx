import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'

export function SelectField({
  label,
  children,
  ...props
}: { label: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="block text-sm text-ink">
      <span className="mb-1.5 block font-medium">{label}</span>
      <select className="min-h-12 w-full text-base rounded-lg border border-line bg-sand px-3 text-ink" {...props}>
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
      <textarea className="min-h-28 w-full rounded-lg border border-line bg-sand px-3 py-2 text-base text-ink sm:text-sm" {...props} />
    </label>
  )
}

export function FormStack({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-4">{children}</div>
}
