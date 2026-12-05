import type { ReactNode } from 'react'

const tones = {
  success: 'bg-success-subtle text-success',
  warn: 'bg-warn-subtle text-warn',
  danger: 'bg-danger-subtle text-danger',
  brand: 'bg-pine-subtle text-pine',
  neutral: 'bg-sand-muted text-mist',
} as const

export type StatusTone = keyof typeof tones

export function StatusBadge({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-lg px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {children}
    </span>
  )
}
