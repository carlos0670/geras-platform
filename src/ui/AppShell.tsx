import { useEffect, useState, type ReactNode } from 'react'
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { LogOut, Menu } from 'lucide-react'
import { logoutWork } from '../core/auth/login.ts'
import type { WorkFacility, WorkStaff } from '../core/auth/work-context.ts'
import type { Permission } from '../core/rbac/permissions.ts'
import { applyFacilityTheme } from '../config/theme.config.ts'
import { DataTable } from './DataTable.tsx'
import { Btn } from './Btn.tsx'
import { PineLogo } from './PineLogo.tsx'
import { Sheet } from './Sheet.tsx'
import { StatusBadge } from './StatusBadge.tsx'
import { APP_NAV, navItemVisible } from './nav.ts'

function NavList({
  permissions,
  pathname,
  onNavigate,
}: {
  permissions: readonly Permission[]
  pathname: string
  onNavigate?: () => void
}) {
  const items = APP_NAV.filter((item) => navItemVisible(item, permissions))
  return (
    <ul className="flex flex-col gap-1 px-3">
      {items.map((item) => {
        const Icon = item.icon
        if (item.routed) {
          const current = pathname === item.to
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                aria-current={current ? 'page' : undefined}
                onClick={onNavigate}
                className={`flex h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-sand ${current ? 'bg-pine-deep' : 'hover:bg-pine-deep'}`}
              >
                <Icon className="size-4" />
                {item.label}
              </Link>
            </li>
          )
        }
        return (
          <li key={item.to}>
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="flex h-10 w-full cursor-not-allowed items-center gap-2 rounded-lg px-3 text-left text-sm text-sand opacity-60"
            >
              <Icon className="size-4" />
              {item.label}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function AppShell({
  facility,
  staff,
  permissions,
  children,
}: {
  facility: WorkFacility
  staff: WorkStaff
  permissions: readonly Permission[]
  children?: ReactNode
}) {
  const router = useRouter()
  const logout = useServerFn(logoutWork)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [menuOpen, setMenuOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const { pine, pineDeep, pineSubtle, paper } = facility.colors

  useEffect(() => {
    applyFacilityTheme({ pine, pineDeep, pineSubtle, paper })
  }, [pine, pineDeep, pineSubtle, paper])

  return (
    <div className="min-h-screen bg-paper text-ink">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col bg-pine text-sand md:flex">
        <div className="flex h-14 items-center gap-2 px-4">
          {facility.logoUrl ? (
            <img src={facility.logoUrl} alt="" className="size-8 rounded-lg object-contain" />
          ) : (
            <PineLogo />
          )}
          <span className="truncate font-semibold">{facility.name}</span>
        </div>
        <NavList permissions={permissions} pathname={pathname} />
      </aside>
      <Sheet open={menuOpen} title="Menu" onClose={() => setMenuOpen(false)}>
        <NavList permissions={permissions} pathname={pathname} onNavigate={() => setMenuOpen(false)} />
      </Sheet>
      <div className="md:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-sand px-4">
          <button type="button" className="rounded-lg p-2 md:hidden" aria-label="Abrir menu" onClick={() => setMenuOpen(true)}>
            <Menu className="size-5" />
          </button>
          <span className="truncate font-medium">{facility.name}</span>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-right sm:block">
              <span className="block text-sm font-medium text-ink">{staff.fullName}</span>
              <span className="block text-xs text-mist tabular-nums">{staff.badgeCode}</span>
            </span>
            <Btn
              tone="neutral"
              size="sm"
              aria-label="Terminar sessão"
              disabled={leaving}
              onClick={async () => {
                setLeaving(true)
                try {
                  await logout()
                  await router.invalidate()
                  await router.navigate({ to: '/login' })
                } finally {
                  setLeaving(false)
                }
              }}
            >
              <LogOut className="size-4" />
              <span className="hidden sm:inline">Terminar sessão</span>
              <span className="sm:hidden">Sair</span>
            </Btn>
          </div>
        </header>
        <div className="mx-auto max-w-7xl px-4 py-6 md:px-8">{children}</div>
      </div>
    </div>
  )
}

export function EmptyWorkspace() {
  return (
    <div className="flex flex-col gap-6">
      <DataTable<{ id: string }>
        columns={[
          { key: 'estado', header: 'Estado', cell: () => null },
          { key: 'valor', header: 'Valor', align: 'right', numeric: true, cell: () => null },
        ]}
        rows={[]}
      />
      <div className="flex flex-wrap gap-2">
        <StatusBadge tone="success">sucesso</StatusBadge>
        <StatusBadge tone="warn">aviso</StatusBadge>
        <StatusBadge tone="danger">perigo</StatusBadge>
        <StatusBadge tone="brand">marca</StatusBadge>
        <StatusBadge tone="neutral">neutro</StatusBadge>
      </div>
    </div>
  )
}
