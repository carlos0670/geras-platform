import type { ButtonHTMLAttributes } from 'react'

const sizes = {
  sm: 'min-h-11 px-3 text-sm sm:min-h-9',
  md: 'min-h-12 px-4 text-sm sm:min-h-10',
  lg: 'min-h-12 px-5 text-base',
} as const

const tones = {
  primary: 'bg-pine text-sand hover:bg-pine-deep',
  danger: 'bg-clay text-sand hover:bg-clay-deep',
  neutral: 'border border-line bg-sand text-ink hover:bg-sand-muted',
  ghost: 'text-pine hover:bg-pine-subtle',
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
