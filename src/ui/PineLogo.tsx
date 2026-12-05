export function PineLogo({ className = 'size-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M16 3l5 8h-3l4 6h-3l4 7H9l4-7H10l4-6H11l5-8z"
      />
    </svg>
  )
}
