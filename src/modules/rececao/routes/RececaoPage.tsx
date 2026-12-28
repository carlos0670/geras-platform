import { useEffect, useState } from 'react'
import { DoorOpen } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { FamiliasPanel } from './FamiliasPanel.tsx'
import { PortariaPanel } from './PortariaPanel.tsx'
import { VisitasPanel } from './VisitasPanel.tsx'

const TABS = [
  { id: 'portaria', title: 'Portaria', permissions: ['rececao.portaria.manage'] },
  { id: 'visitas', title: 'Visitas', permissions: ['rececao.visit.view', 'rececao.visit.manage'] },
  { id: 'familias', title: 'Famílias e canal', permissions: ['rececao.family.communicate'] },
] as const

export function RececaoPage({
  permissions,
  tab,
  onTabChange,
}: {
  permissions: readonly Permission[]
  tab?: 'portaria' | 'visitas' | 'familias'
  onTabChange?: (tab: 'portaria' | 'visitas' | 'familias') => void
}) {
  const tabs = TABS.filter((tab) => tab.permissions.some((permission) => permissions.includes(permission)))
  const [selected, setSelected] = useState<(typeof TABS)[number]['id'] | null>(null)
  useEffect(() => {
    if (tab && tabs.some((item) => item.id === tab)) setSelected(tab)
  }, [tab, permissions])
  const current = tabs.find((tab) => tab.id === selected) ?? tabs[0]
  if (!current) return null
  const manageVisits = permissions.includes('rececao.visit.manage')

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <div className="flex items-center gap-2">
        <DoorOpen className="size-5 text-pine" aria-hidden="true" />
        <div><p className="text-xs font-semibold tracking-wider text-mist uppercase">Receção e Famílias</p><h1 className="text-2xl sm:text-3xl">{current.title}</h1></div>
      </div>
      <div role="tablist" aria-label="Receção e famílias" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((tab) => {
          const active = tab.id === current.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`rececao-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`rececao-panel-${tab.id}`}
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
      <section role="tabpanel" id={`rececao-panel-${current.id}`} aria-labelledby={`rececao-tab-${current.id}`} className="rounded-xl border border-line bg-sand p-4 sm:p-6">
        {current.id === 'portaria' ? <PortariaPanel /> : null}
        {current.id === 'visitas' ? <VisitasPanel manage={manageVisits} /> : null}
        {current.id === 'familias' ? <FamiliasPanel /> : null}
      </section>
    </div>
  )
}
