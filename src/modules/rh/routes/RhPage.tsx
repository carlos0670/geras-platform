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
  { id: 'ferias', title: 'Férias e Pedidos', permissions: ['rh.scale.view', 'rh.vacation.approve', 'rh.swap.view_all', 'rh.swap.confirm'] },
  { id: 'ponto', title: 'Presenças', permissions: ['rh.attendance.manage', 'rh.timesheet.close', 'rh.overtime.approve'] },
] as const

export function RhPage({
  permissions,
  staffId,
  initialPendingRequests = 0,
  tab,
  onTabChange,
}: {
  permissions: readonly Permission[]
  staffId: string
  initialPendingRequests?: number
  tab?: 'colaboradores' | 'escala' | 'ferias' | 'ponto'
  onTabChange?: (tab: 'colaboradores' | 'escala' | 'ferias' | 'ponto') => void
}) {
  const tabs = TABS.filter((tab) => tab.permissions.some((permission) => permissions.includes(permission)))
  const [selected, setSelected] = useState<(typeof TABS)[number]['id'] | null>(null)
  const [pendingRequests, setPendingRequests] = useState(initialPendingRequests)
  useEffect(() => {
    setPendingRequests(initialPendingRequests)
  }, [initialPendingRequests])
  useEffect(() => {
    if (tab && tabs.some((item) => item.id === tab)) setSelected(tab)
  }, [tab, permissions])
  const current = tabs.find((tab) => tab.id === selected) ?? tabs[0]
  if (!current) return null
  const can = (permission: Permission) => permissions.includes(permission)

  return (
    <div className="flex flex-col gap-4 print:gap-0 sm:gap-6">
      <div className="flex items-center gap-2 print:hidden">
        <Users className="size-5 text-pine" aria-hidden="true" />
        <div><p className="text-xs font-semibold tracking-wider text-mist uppercase">Equipa e RH</p><h1 className="text-2xl sm:text-3xl">{current.title}</h1></div>
      </div>
      <div role="tablist" aria-label="Equipa e RH" className="flex gap-1 overflow-x-auto border-b border-line print:hidden">
        {tabs.map((tab) => {
          const active = tab.id === current.id
          const badge = tab.id === 'ferias' && pendingRequests > 0 ? pendingRequests : 0
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`rh-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`rh-panel-${tab.id}`}
              className={`-mb-px inline-flex min-h-12 shrink-0 items-center gap-2 border-b-[3px] px-3 text-sm font-medium whitespace-nowrap ${active ? 'border-pine text-pine' : 'border-transparent text-mist hover:text-ink'}`}
              onClick={() => {
                setSelected(tab.id)
                onTabChange?.(tab.id)
              }}
            >
              <span>{tab.title}</span>
              {badge > 0 ? (
                <span
                  aria-label={`${badge} pedidos pendentes`}
                  className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                    active ? 'bg-pine-subtle text-pine' : 'bg-warn text-sand'
                  }`}
                >
                  {badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
      <section role="tabpanel" id={`rh-panel-${current.id}`} aria-labelledby={`rh-tab-${current.id}`} className="rounded-xl border border-line bg-sand p-4 sm:p-6 print:border-0 print:bg-transparent print:p-0">
        {current.id === 'colaboradores' ? (
          <StaffPanel staffId={staffId} manage={can('rh.staff.manage')} salary={can('rh.staff.salary_view')} />
        ) : null}
        {current.id === 'escala' ? (
          <ScalePanel manage={can('rh.scale.manage')} editPast={can('rh.scale.edit_past')} />
        ) : null}
        {current.id === 'ferias' ? (
          <VacationPanel
            approve={can('rh.vacation.approve')}
            manageSwaps={can('rh.scale.manage')}
            confirmSwap={can('rh.swap.confirm')}
            onPendingChange={setPendingRequests}
          />
        ) : null}
        {current.id === 'ponto' ? (
          <AttendancePanel
            staffId={staffId}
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
