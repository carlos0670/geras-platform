import { useEffect, useState } from 'react'
import { Stethoscope } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { AlertsPanel } from './AlertsPanel.tsx'
import { HandoverPanel } from './HandoverPanel.tsx'
import { NursingPanel } from './NursingPanel.tsx'
import { ResidentsPanel } from './ResidentsPanel.tsx'

const TABS = [
  { id: 'utentes', title: 'Utentes', permissions: ['clinica.resident.view'] },
  { id: 'enfermaria', title: 'Enfermaria', permissions: ['clinica.nursing.view'] },
  { id: 'alertas', title: 'Alertas', permissions: ['clinica.alert.view'] },
  { id: 'passagem', title: 'Passagem de turno', permissions: ['clinica.handover.write'] },
] as const

export function ClinicaPage({
  permissions,
  staffId,
  tab,
  alertStatus,
  onTabChange,
}: {
  permissions: readonly Permission[]
  staffId: string
  tab?: 'utentes' | 'enfermaria' | 'alertas' | 'passagem'
  alertStatus?: 'aberto' | 'visto' | 'resolvido'
  onTabChange?: (tab: 'utentes' | 'enfermaria' | 'alertas' | 'passagem') => void
}) {
  const tabs = TABS.filter((tab) => tab.permissions.some((permission) => permissions.includes(permission)))
  const [selected, setSelected] = useState<(typeof TABS)[number]['id'] | null>(null)
  useEffect(() => {
    if (tab && tabs.some((item) => item.id === tab)) setSelected(tab)
  }, [tab, permissions])
  const current = tabs.find((tab) => tab.id === selected) ?? tabs[0]
  if (!current) return null
  const can = (permission: Permission) => permissions.includes(permission)

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div className="flex items-center gap-2">
        <Stethoscope className="size-5 text-pine" aria-hidden="true" />
        <div><p className="text-xs font-semibold tracking-wider text-mist uppercase">Utentes e Clínica</p><h1 className="text-2xl sm:text-3xl">{current.title}</h1></div>
      </div>
      <div role="tablist" aria-label="Utentes e clínica" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((tab) => {
          const active = tab.id === current.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`clinica-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`clinica-panel-${tab.id}`}
              className={`-mb-px min-h-12 shrink-0 border-b-[3px] px-3 text-sm font-medium whitespace-nowrap ${active ? 'border-pine text-pine' : 'border-transparent text-mist hover:text-ink'}`}
              onClick={() => {
                setSelected(tab.id)
                onTabChange?.(tab.id)
              }}
            >
              {tab.title}
            </button>
          )
        })}
      </div>
      <section role="tabpanel" id={`clinica-panel-${current.id}`} aria-labelledby={`clinica-tab-${current.id}`} className="rounded-xl border border-line bg-sand p-4 sm:p-6">
        {current.id === 'utentes' ? (
          <ResidentsPanel staffId={staffId} writeResident={can('clinica.resident.write')} watchResident={can('clinica.resident.watch')} />
        ) : null}
        {current.id === 'enfermaria' ? (
          <NursingPanel
            staffId={staffId}
            writeMeds={can('clinica.meds.write')}
            writeVitals={can('clinica.vitals.write')}
            writeNote={can('clinica.note.write')}
            signNote={can('clinica.note.sign')}
            validateNote={can('clinica.note.validate')}
          />
        ) : null}
        {current.id === 'alertas' ? <AlertsPanel resolve={can('clinica.alert.resolve')} initialStatus={alertStatus} /> : null}
        {current.id === 'passagem' ? <HandoverPanel staffId={staffId} /> : null}
      </section>
    </div>
  )
}
