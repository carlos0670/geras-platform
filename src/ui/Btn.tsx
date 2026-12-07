import type { ButtonHTMLAttributes } from 'react'

const sizes = {
  sm: 'h-8 px-3 text-sm',
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-5 text-base',
} as const

const tones = {
  primary: 'bg-pine text-sand hover:bg-pine-deep',
  danger: 'bg-clay text-sand hover:bg-clay-deep',
  neutral: 'border border-line bg-sand text-ink hover:bg-sand-muted',
} as const

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: keyof typeof sizes
  tone?: keyof typeof tones
}

export function Btn({ size = 'md', tone = 'primary', className = '', type = 'button', ...props }: BtnProps) {
  return (
    <button
      type={type}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${sizes[size]} ${tones[tone]} ${className}`}
      {...props}
    />
  )
}
