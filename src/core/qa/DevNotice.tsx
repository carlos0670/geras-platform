import { AlertTriangle } from 'lucide-react'

const WATERMARK_ITEMS = Array.from({ length: 18 }, (_, index) => index)

export default function DevNotice() {
  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-warn px-4 py-1.5 text-center text-xs font-semibold tracking-wide text-sand shadow-sm print:hidden"
      >
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          AMBIENTE DE DESENVOLVIMENTO / QA — Dados de teste. Não utilizar em produção.
        </span>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40 overflow-hidden select-none print:hidden"
      >
        <div className="-inset-[30%] grid -rotate-24 grid-cols-3 place-items-center gap-16 opacity-[0.06] absolute">
          {WATERMARK_ITEMS.map((item) => (
            <span
              key={item}
              className="whitespace-nowrap text-2xl font-bold tracking-[0.2em] text-warn uppercase"
            >
              Desenvolvimento · QA
            </span>
          ))}
        </div>
      </div>
    </>
  )
}
