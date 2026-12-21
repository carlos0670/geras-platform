import { useEffect, useState } from 'react'
import { Users } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { AttendancePanel } from './AttendancePanel.tsx'
import { ScalePanel } from './ScalePanel.tsx'
import { StaffPanel } from './StaffPanel.tsx'
import { VacationPanel } from './VacationPanel.tsx'

const TABS = [
  { id: 'colaboradores', title: 'Colaboradores', permissions: ['rh.staff.view'] },
  { id: 'escala', title: 'Escala', permissions: ['rh.scale.view'] },
  { id: 'ferias', title: 'Férias', permissions: ['rh.scale.view', 'rh.vacation.approve'] },
  { id: 'ponto', title: 'Ponto', permissions: ['rh.attendance.manage', 'rh.timesheet.close', 'rh.overtime.approve'] },
] as const

export function RhPage({
  permissions,
  staffId,
  tab,
  onTabChange,
}: {
  permissions: readonly Permission[]
  staffId: string
  tab?: 'colaboradores' | 'escala' | 'ferias' | 'ponto'
  onTabChange?: (tab: 'colaboradores' | 'escala' | 'ferias' | 'ponto') => void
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
    <div className="flex flex-col gap-6 print:gap-0">
      <div className="flex items-center gap-2 print:hidden">
        <Users className="size-5 text-pine" aria-hidden="true" />
        <h1 className="text-2xl">Equipa e RH</h1>
      </div>
      <div role="tablist" aria-label="Equipa e RH" className="flex flex-wrap gap-2 print:hidden">
        {tabs.map((tab) => {
          const active = tab.id === current.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`rh-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`rh-panel-${tab.id}`}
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
      <section role="tabpanel" id={`rh-panel-${current.id}`} aria-labelledby={`rh-tab-${current.id}`} className="rounded-xl border border-line bg-sand p-6 print:border-0 print:bg-transparent print:p-0">
        <h2 className="text-xl print:hidden">{current.title}</h2>
        {current.id === 'colaboradores' ? (
          <StaffPanel staffId={staffId} manage={can('rh.staff.manage')} salary={can('rh.staff.salary_view')} />
        ) : null}
        {current.id === 'escala' ? (
          <ScalePanel manage={can('rh.scale.manage')} confirmSwap={can('rh.swap.confirm')} editPast={can('rh.scale.edit_past')} />
        ) : null}
        {current.id === 'ferias' ? <VacationPanel approve={can('rh.vacation.approve')} /> : null}
        {current.id === 'ponto' ? (
          <AttendancePanel
            manage={can('rh.attendance.manage')}
            approveOvertime={can('rh.overtime.approve')}
            closeSheet={can('rh.timesheet.close')}
            salary={can('rh.staff.salary_view')}
          />
        ) : null}
      </section>
    </div>
  )
}
