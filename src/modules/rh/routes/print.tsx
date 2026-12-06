import { PineLogo } from '../../../ui/PineLogo.tsx'
import type { HomeHeading } from '../schemas.ts'

const HIDE = `
  aside, header, button, [role="tablist"], [data-print-hide] { display: none !important; }
  .md\\:pl-64 { padding-left: 0 !important; }
  .max-w-7xl { max-width: none !important; }
  body { background: var(--color-sand) !important; }
`

export function ScalePrintStyle() {
  return (
    <style>{`@media print { @page { size: A4 landscape; margin: 8mm; } ${HIDE}
      table { width: 100% !important; min-width: 0 !important; font-size: 8px !important; }
      th, td { min-width: 0 !important; width: auto !important; }
      .sticky { position: static !important; }
      .scale-print-block { break-inside: avoid; page-break-inside: avoid; }
      .scale-print-signatures { break-inside: avoid; page-break-inside: avoid; }
    }`}</style>
  )
}

export function SheetPrintStyle() {
  return <style>{`@media print { @page { size: A4; margin: 12mm; } ${HIDE} }`}</style>
}

export function PrintMasthead({ home }: { home: HomeHeading | null }) {
  const name = home?.name.trim() || 'Lar'
  const nif = home?.taxId?.trim()
  return (
    <div className="mb-4 hidden items-center gap-3 print:flex">
      {home?.logoUrl ? (
        <img src={home.logoUrl} alt="" className="h-12 w-12 object-contain" />
      ) : (
        <PineLogo className="size-12 text-pine" />
      )}
      <div>
        <p className="text-lg font-semibold text-pine">{name}</p>
        <p className="text-sm text-ink">{nif ? `NIF ${nif}` : 'NIF por indicar'}</p>
      </div>
    </div>
  )
}

const SIGNATURES = ['Coordenação', 'Direção técnica', 'Conferido']

export function PrintSignatures() {
  return (
    <div className="scale-print-signatures mt-10 hidden grid-cols-3 gap-8 print:grid">
      {SIGNATURES.map((role) => (
        <div key={role} className="border-t border-ink pt-2 text-sm text-ink">
          {role}
        </div>
      ))}
    </div>
  )
}
