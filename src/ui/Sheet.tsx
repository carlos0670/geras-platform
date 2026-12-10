import { useEffect, useId, useRef, type ReactNode } from 'react'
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
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || typeof HTMLDialogElement === 'undefined') return
    if ('closedBy' in HTMLDialogElement.prototype) return

    // Progressive fallback for browsers without native closedby="any" (e.g. Safari)
    const outside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect()
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
    }

    let pressedOutside = false
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = outside(event)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event) && dialog.open) {
        dialog.close()
      }
      pressedOutside = false
    }

    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  const panel =
    side === 'right'
      ? 'fixed inset-y-0 right-0 left-auto h-dvh w-full max-w-lg rounded-l-2xl bg-sand text-ink'
      : 'fixed inset-y-0 left-0 right-auto h-dvh w-64 max-w-none rounded-r-2xl bg-pine text-sand'
  const heading = side === 'right' ? 'text-base text-ink' : 'text-base text-sand'

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (open) onClose()
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={`m-0 max-h-none flex-col border-0 p-0 open:flex ${panel}`}
    >
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <h2 id={titleId} className={heading}>
          {title}
        </h2>
        <button type="button" onClick={onClose} aria-label="Fechar" className="cursor-pointer rounded-lg p-2">
          <X className="size-5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{open ? children : null}</div>
    </dialog>
  )
}
