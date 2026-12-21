import { PineLogo } from '../../../ui/PineLogo.tsx'
import type { HomeHeading } from '../schemas.ts'

const HIDE = `
  aside, header, button, [role="tablist"], [data-print-hide] { display: none !important; }
  .md\\:pl-64 { padding-left: 0 !important; }
  .max-w-7xl { max-width: none !important; }
  main { padding: 0 !important; margin: 0 !important; max-width: none !important; }
  html, body { background: var(--color-sand) !important; margin: 0 !important; padding: 0 !important; }
`

export function ScalePrintStyle() {
  return (
    <style>{`@media print { @page { size: A4 landscape; margin: 5mm; } ${HIDE}
      * { print-color-adjust: exact !important; -webkit-print-color-adjust: exact !important; }
      .scale-a4-sheet { width: 100% !important; max-width: none !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
      .scale-a4-sheet table { width: 100% !important; min-width: 0 !important; table-layout: fixed !important; font-size: 7.5px !important; line-height: 1.1 !important; }
      .scale-a4-sheet th, .scale-a4-sheet td { min-width: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; }
      .scale-a4-sheet thead th { padding-top: 2px !important; padding-bottom: 2px !important; font-size: 6.5px !important; }
      .scale-a4-sheet tbody tr, .scale-a4-sheet tbody th, .scale-a4-sheet tbody td, .scale-a4-sheet tfoot tr, .scale-a4-sheet tfoot th, .scale-a4-sheet tfoot td { height: 17px !important; font-size: 7.5px !important; }
      .scale-a4-sheet .scale-col-name { width: 34mm !important; padding-left: 4px !important; padding-right: 4px !important; }
      .sticky { position: static !important; }
      .scale-print-block { break-inside: avoid; page-break-inside: avoid; }
      .scale-print-signatures { break-inside: avoid; page-break-inside: avoid; }
    }`}</style>
  )
}

export function SheetPrintStyle() {
  return <style>{`@media print { @page { size: A4; margin: 12mm; } ${HIDE} }`}</style>
}

export function PortraitSheetPrintStyle() {
  return (
    <style>{`@media print { @page { size: A4 portrait; margin: 10mm; } ${HIDE}
      * { print-color-adjust: exact !important; -webkit-print-color-adjust: exact !important; }
      .attendance-a4-sheet { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
      .attendance-a4-sheet table { width: 100% !important; border-collapse: collapse !important; font-size: 9px !important; line-height: 1.25 !important; }
      .attendance-a4-sheet th, .attendance-a4-sheet td { padding: 3px 5px !important; }
      .attendance-a4-sheet thead { display: table-header-group; }
      .attendance-a4-sheet tr { break-inside: avoid; page-break-inside: avoid; }
      .attendance-print-signatures { break-inside: avoid; page-break-inside: avoid; }
    }`}</style>
  )
}

export function PrintMasthead({
  home,
  compact = false,
  alwaysShow = false,
}: {
  home: HomeHeading | null
  compact?: boolean
  alwaysShow?: boolean
}) {
  const name = home?.name.trim() || 'Lar'
  const nif = home?.taxId?.trim()
  const display = alwaysShow ? 'flex' : 'hidden print:flex'
  if (compact) {
    return (
      <div className={`mb-1 ${display} items-center gap-2`}>
        {home?.logoUrl ? (
          <img src={home.logoUrl} alt="" className="h-7 w-7 object-contain" />
        ) : (
          <PineLogo className="size-7 text-pine" />
        )}
        <div className="flex items-baseline gap-2">
          <p className="text-xs font-semibold text-pine">{name}</p>
          <p className="text-[10px] text-mist">{nif ? `NIF ${nif}` : 'NIF por indicar'}</p>
        </div>
      </div>
    )
  }
  return (
    <div className={`mb-4 ${display} items-center gap-3`}>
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
const PORTRAIT_SIGNATURES = ['Colaborador', 'Direção / RH']

export function PrintSignatures({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="scale-print-signatures mt-3 hidden grid-cols-3 gap-6 print:grid">
        {SIGNATURES.map((role) => (
          <div key={role} className="border-t border-ink pt-1 text-[9px] text-ink">
            {role}
          </div>
        ))}
      </div>
    )
  }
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

export function PortraitSignatures() {
  return (
    <div className="attendance-print-signatures mt-10 grid grid-cols-2 gap-12 pt-4">
      {PORTRAIT_SIGNATURES.map((role) => (
        <div key={role} className="border-t border-ink pt-2 text-center text-xs text-ink">
          {role}
        </div>
      ))}
    </div>
  )
}
