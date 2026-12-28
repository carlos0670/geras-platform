import { useEffect, useState } from 'react'
import { Building2 } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { EquipamentosPanel } from './EquipamentosPanel.tsx'
import { MapaPanel } from './MapaPanel.tsx'
import { OrdensPanel } from './OrdensPanel.tsx'

const TABS = [
  { id: 'mapa', title: 'Mapa', permissions: ['estrutura.floors.view'] },
  { id: 'ordens', title: 'Ordens', permissions: ['maintenance.order.create', 'maintenance.order.manage'] },
  { id: 'equipamentos', title: 'Equipamentos', permissions: ['estrutura.equipment.manage'] },
] as const

export function EstruturaPage({
  permissions,
  tab,
  floor,
  status,
  onTabChange,
}: {
  permissions: readonly Permission[]
  tab?: 'mapa' | 'ordens' | 'equipamentos'
  floor?: string
  status?: 'aberta' | 'em_curso' | 'concluida' | 'cancelada'
  onTabChange?: (tab: 'mapa' | 'ordens' | 'equipamentos') => void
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
        <Building2 className="size-5 text-pine" aria-hidden="true" />
        <div><p className="text-xs font-semibold tracking-wider text-mist uppercase">Instalações</p><h1 className="text-2xl sm:text-3xl">{current.title}</h1></div>
      </div>
      <div role="tablist" aria-label="Instalações" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((tab) => {
          const active = tab.id === current.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`estrutura-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`estrutura-panel-${tab.id}`}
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
      <section
        role="tabpanel"
        id={`estrutura-panel-${current.id}`}
        aria-labelledby={`estrutura-tab-${current.id}`}
        className="rounded-xl border border-line bg-sand p-4 sm:p-6"
      >
        {current.id === 'mapa' ? (
          <MapaPanel canViewOrders={can('maintenance.order.create') || can('maintenance.order.manage')} />
        ) : null}
        {current.id === 'ordens' ? (
          <OrdensPanel
            create={can('maintenance.order.create')}
            manage={can('maintenance.order.manage')}
            viewValues={can('financeiro.cashflow.view')}
            initialFloorId={floor}
            initialStatus={status}
          />
        ) : null}
        {current.id === 'equipamentos' ? <EquipamentosPanel /> : null}
      </section>
    </div>
  )
}
