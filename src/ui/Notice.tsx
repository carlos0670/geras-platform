import type { ReactNode } from 'react'

const tones = {
  danger: 'bg-danger-subtle text-danger',
  warn: 'bg-warn-subtle text-warn',
  success: 'bg-success-subtle text-success',
} as const

export function Notice({ tone = 'danger', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <div role="alert" className={`rounded-xl px-4 py-3 text-sm ${tones[tone]}`}>
      {children}
    </div>
  )
}
