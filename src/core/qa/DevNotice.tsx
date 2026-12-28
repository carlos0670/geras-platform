import { FlaskConical } from 'lucide-react'

const WATERMARK_ITEMS = Array.from({ length: 12 }, (_, index) => index)

// Só existe com BUILD_QA_LAYER=true (dev/QA); o build de produção remove-o.
// Aviso discreto no canto, sem cobrir conteúdo nem bloquear cliques, e
// marca de água grande e muito transparente atrás da leitura.
export default function DevNotice() {
  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed bottom-20 left-3 z-50 flex items-center gap-1.5 rounded-full bg-warn/90 px-3 py-1 text-xs font-semibold text-sand shadow-sm select-none print:hidden sm:bottom-3"
      >
        <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Ambiente de teste · dados fictícios</span>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40 overflow-hidden select-none print:hidden"
      >
        <div className="absolute -inset-[35%] grid -rotate-24 grid-cols-2 place-items-center gap-24 opacity-[0.045]">
          {WATERMARK_ITEMS.map((item) => (
            <span
              key={item}
              className="text-6xl font-bold tracking-[0.18em] whitespace-nowrap text-warn uppercase sm:text-7xl"
            >
              Dados fictícios
            </span>
          ))}
        </div>
      </div>
    </>
  )
}
