import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Sheet({
  open,
  title,
  onClose,
  children,
  side = 'left',
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  side?: 'left' | 'right'
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  const panel =
    side === 'right'
      ? 'absolute inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col rounded-l-2xl bg-sand text-ink'
      : 'absolute inset-y-0 left-0 z-50 flex w-64 flex-col rounded-r-2xl bg-pine text-sand'
  const heading = side === 'right' ? 'text-base text-ink' : 'text-base text-sand'
  return (
    <div className="fixed inset-0 z-40 bg-ink/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={panel}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-4">
          <h2 className={heading}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-2">
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  )
}
