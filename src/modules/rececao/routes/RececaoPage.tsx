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
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <DoorOpen className="size-5 text-pine" aria-hidden="true" />
        <h1 className="text-2xl">Receção e Famílias</h1>
      </div>
      <div role="tablist" aria-label="Receção e famílias" className="flex flex-wrap gap-2">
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
              className={`h-10 rounded-lg px-3 text-sm font-medium ${active ? 'bg-pine text-sand' : 'border border-line bg-sand text-ink'}`}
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
      <section role="tabpanel" id={`rececao-panel-${current.id}`} aria-labelledby={`rececao-tab-${current.id}`} className="rounded-xl border border-line bg-sand p-6">
        <h2 className="text-xl">{current.title}</h2>
        {current.id === 'portaria' ? <PortariaPanel /> : null}
        {current.id === 'visitas' ? <VisitasPanel manage={manageVisits} /> : null}
        {current.id === 'familias' ? <FamiliasPanel /> : null}
      </section>
    </div>
  )
}
