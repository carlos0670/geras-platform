export default function EnvWatermark() {
  return (
    <div
      data-print-hide
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center overflow-hidden select-none print:hidden"
    >
      <span className="-rotate-24 text-5xl font-bold tracking-widest text-ink/5 uppercase md:text-7xl">
        AMBIENTE DE TESTE
      </span>
    </div>
  )
}
