import { useEffect, useState, type ReactNode } from 'react'
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { ArrowRightLeft, ClipboardList, LayoutDashboard, LogOut, Menu, Smartphone, Stethoscope, UserRound, Users } from 'lucide-react'
import { logoutWork } from '../core/auth/login.ts'
import type { WorkFacility, WorkStaff } from '../core/auth/work-context.ts'
import type { Permission } from '../core/rbac/permissions.ts'
import { applyFacilityTheme } from '../config/theme.config.ts'
import { loadOpenTicketsCountFn } from '../modules/tickets/routes/tickets-fns.ts'
import { DataTable } from './DataTable.tsx'
import { Btn } from './Btn.tsx'
import { PineLogo } from './PineLogo.tsx'
import { Sheet } from './Sheet.tsx'
import { StatusBadge } from './StatusBadge.tsx'
import { APP_NAV, navItemVisible } from './nav.ts'

function NavList({
  permissions,
  pathname,
  openTicketsCount,
  onNavigate,
}: {
  permissions: readonly Permission[]
  pathname: string
  openTicketsCount: number
  onNavigate?: () => void
}) {
  const items = APP_NAV.filter((item) => navItemVisible(item, permissions))
  return (
    <ul className="flex flex-col gap-1 px-3">
      {items.map((item) => {
        const Icon = item.icon
        const current = pathname === item.to
        const showBadge = item.to === '/tickets' && openTicketsCount > 0
        return (
          <li key={item.to}>
            <Link
              to={item.to}
              aria-current={current ? 'page' : undefined}
              onClick={onNavigate}
              className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-sand ${current ? 'bg-pine-deep' : 'hover:bg-pine-deep'}`}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {showBadge ? (
                <span className="ml-auto rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-pine tabular-nums">
                  {openTicketsCount}
                </span>
              ) : null}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function PdaShortcut({
  permissions,
  pathname,
  onNavigate,
}: {
  permissions: readonly Permission[]
  pathname: string
  onNavigate?: () => void
}) {
  if (!permissions.includes('pda.record.create')) return null
  const current = pathname === '/pda'
  return (
    <div className="p-3">
      <Link
        to="/pda"
        aria-current={current ? 'page' : undefined}
        onClick={onNavigate}
        className={`flex min-h-16 items-center gap-2 rounded-lg px-3 text-sm text-sand ${current ? 'bg-pine-deep' : 'hover:bg-pine-deep'}`}
      >
        <Smartphone className="size-8" />
        Abrir modo PDA
      </Link>
    </div>
  )
}

function MobileNav({ permissions, pathname, openTicketsCount, mode }: {
  permissions: readonly Permission[]; pathname: string; openTicketsCount: number; mode: 'work' | 'personal' | 'pda'
}) {
  const item = (current: boolean) => `relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium ${current ? 'text-sand' : 'text-sand/70'}`
  if (mode === 'personal') return (
    <nav aria-label="Navegação móvel" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-pine-deep bg-pine pb-[env(safe-area-inset-bottom)] text-sand md:hidden print:hidden">
      <Link to="/pessoal" aria-current={pathname === '/pessoal' ? 'page' : undefined} className={item(pathname === '/pessoal')}><UserRound className="size-5" />Pessoal</Link>
      <Link to="/login" className={item(false)}><ArrowRightLeft className="size-5" />Trabalho</Link>
    </nav>
  )
  if (mode === 'pda') return (
    <nav aria-label="Navegação móvel" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-pine-deep bg-pine pb-[env(safe-area-inset-bottom)] text-sand md:hidden print:hidden">
      <Link to="/pda" aria-current={pathname === '/pda' ? 'page' : undefined} className={item(pathname === '/pda')}><Smartphone className="size-5" />PDA</Link>
      <Link to="/pessoal" aria-current={pathname === '/pessoal' ? 'page' : undefined} className={item(pathname === '/pessoal')}><Users className="size-5" />Pessoal</Link>
    </nav>
  )
  const has = (prefix: string) => permissions.some((permission) => permission.startsWith(prefix))
  return (
    <nav aria-label="Navegação móvel" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-pine-deep bg-pine pb-[env(safe-area-inset-bottom)] text-sand md:hidden print:hidden">
      {has('dashboard.') ? <Link to="/visao-geral" aria-current={pathname === '/visao-geral' ? 'page' : undefined} className={item(pathname === '/visao-geral')}><LayoutDashboard className="size-5" />Início</Link> : null}
      {has('clinica.') ? <Link to="/clinica" search={{ tab: 'enfermaria' }} aria-current={pathname === '/clinica' ? 'page' : undefined} className={item(pathname === '/clinica')}><Stethoscope className="size-5" />Enfermaria</Link> : null}
      {has('rh.') ? <Link to="/rh" search={{ tab: 'ponto' }} aria-current={pathname === '/rh' ? 'page' : undefined} className={item(pathname === '/rh')}><Users className="size-5" />Presenças</Link> : null}
      {has('tickets.') ? <Link to="/tickets" aria-current={pathname === '/tickets' ? 'page' : undefined} className={item(pathname === '/tickets')}><ClipboardList className="size-5" />Tickets{openTicketsCount > 0 ? <span className="absolute top-1 right-[calc(50%-1.4rem)] rounded-full bg-sand px-1.5 text-[10px] font-bold text-pine tabular-nums">{openTicketsCount}</span> : null}</Link> : null}
      {permissions.includes('pda.record.create') ? <Link to="/pda" aria-current={pathname === '/pda' ? 'page' : undefined} className={item(pathname === '/pda')}><Smartphone className="size-5" />PDA</Link> : null}
    </nav>
  )
}

export function AppShell({
  facility,
  staff,
  permissions,
  mode = 'work',
  wide = false,
  children,
}: {
  facility: WorkFacility
  staff: WorkStaff
  permissions: readonly Permission[]
  mode?: 'work' | 'personal' | 'pda'
  wide?: boolean
  children?: ReactNode
}) {
  const router = useRouter()
  const logout = useServerFn(logoutWork)
  const loadOpenTicketsCount = useServerFn(loadOpenTicketsCountFn)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [menuOpen, setMenuOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [openTicketsCount, setOpenTicketsCount] = useState(0)
  const { pine, pineDeep, pineSubtle, paper } = facility.colors
  const canViewTickets =
    mode === 'work' && (permissions.includes('tickets.own_sector.view') || permissions.includes('tickets.all.view'))

  useEffect(() => {
    applyFacilityTheme({ pine, pineDeep, pineSubtle, paper })
  }, [pine, pineDeep, pineSubtle, paper])

  useEffect(() => {
    if (!canViewTickets) {
      setOpenTicketsCount(0)
      return
    }
    let active = true
    setOpenTicketsCount(0)
    void loadOpenTicketsCount()
      .then((res) => {
        if (active) setOpenTicketsCount(res.count)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [canViewTickets, loadOpenTicketsCount, pathname, staff.id])

  return (
    <div className="min-h-screen bg-paper text-ink">
      <a
        href="#conteudo-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-pine focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-sand"
      >
        Saltar para o conteúdo principal
      </a>
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col bg-pine text-sand md:flex">
        <div className="flex h-14 items-center gap-2 px-4">
          {facility.logoUrl ? (
            <img src={facility.logoUrl} alt="" className="size-8 rounded-lg object-contain" />
          ) : (
            <PineLogo />
          )}
          <span className="truncate font-semibold">{facility.name}</span>
        </div>
        <nav aria-label="Navegação principal" className="min-h-0 flex-1 overflow-y-auto">
          {mode === 'work' ? (
            <NavList permissions={permissions} pathname={pathname} openTicketsCount={openTicketsCount} />
          ) : null}
          {mode === 'personal' ? (
            <ul className="flex flex-col gap-1 px-3">
              <li>
                <Link
                  to="/pessoal"
                  aria-current={pathname === '/pessoal' ? 'page' : undefined}
                  className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-sand ${pathname === '/pessoal' ? 'bg-pine-deep' : 'hover:bg-pine-deep'}`}
                >
                  <UserRound className="size-4 shrink-0" />
                  <span className="truncate">Página Pessoal</span>
                </Link>
              </li>
            </ul>
          ) : null}
        </nav>
        {mode === 'work' ? (
          <div className="flex flex-col gap-1 p-3">
            <Link to="/pessoal" className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-sand hover:bg-pine-deep">
              <ArrowRightLeft className="size-4" />
              Página pessoal
            </Link>
          </div>
        ) : null}
        {mode === 'personal' ? (
          <div className="flex flex-col gap-1 p-3">
            <Link to="/login" className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-sand hover:bg-pine-deep">
              <ArrowRightLeft className="size-4" />
              Área de trabalho
            </Link>
          </div>
        ) : null}
        {mode === 'work' ? <PdaShortcut permissions={permissions} pathname={pathname} /> : null}
        {mode === 'pda' ? (
          <div className="flex flex-col gap-1 p-3">
            <Link to="/pda" className="flex min-h-16 items-center gap-2 rounded-lg px-3 text-sm text-sand hover:bg-pine-deep">
              <Smartphone className="size-8" />
              Modo PDA
            </Link>
            <Link to="/pessoal" className="flex h-10 items-center rounded-lg px-3 text-sm text-sand hover:bg-pine-deep">
              Página pessoal
            </Link>
          </div>
        ) : null}
      </aside>
      <Sheet open={menuOpen} title="Menu" onClose={() => setMenuOpen(false)}>
        {mode === 'work' ? (
          <nav aria-label="Navegação principal">
            <NavList
              permissions={permissions}
              pathname={pathname}
              openTicketsCount={openTicketsCount}
              onNavigate={() => setMenuOpen(false)}
            />
            <PdaShortcut permissions={permissions} pathname={pathname} onNavigate={() => setMenuOpen(false)} />
            <div className="px-3 pb-3">
              <Link to="/pessoal" onClick={() => setMenuOpen(false)} className="flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-sand hover:bg-pine-deep">
                <ArrowRightLeft className="size-4" />
                Página pessoal
              </Link>
            </div>
          </nav>
        ) : mode === 'personal' ? (
          <div className="flex flex-col gap-1 px-3">
            <Link to="/pessoal" onClick={() => setMenuOpen(false)} className="flex h-10 items-center gap-2 text-sm text-sand">
              <UserRound className="size-4" />
              Página Pessoal
            </Link>
            <Link to="/login" onClick={() => setMenuOpen(false)} className="flex h-10 items-center gap-2 text-sm text-sand">
              <ArrowRightLeft className="size-4" />
              Área de trabalho
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-1 px-3">
            <Link to="/pda" onClick={() => setMenuOpen(false)} className="flex min-h-16 items-center text-sm text-sand">
              Modo PDA
            </Link>
            <Link to="/pessoal" onClick={() => setMenuOpen(false)} className="flex h-10 items-center text-sm text-sand">
              Página pessoal
            </Link>
          </div>
        )}
      </Sheet>
      <div className="md:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-sand px-4">
          <button type="button" className="flex size-11 cursor-pointer items-center justify-center rounded-lg md:hidden" aria-label="Abrir menu" onClick={() => setMenuOpen(true)}>
            <Menu className="size-5" />
          </button>
          <span className="truncate font-medium">{facility.name}</span>
          <div className="ml-auto flex items-center gap-3">
            <Link to="/pessoal" className="hidden text-right sm:block">
              <span className="block text-sm font-medium text-ink">{staff.fullName}</span>
              <span className="block text-xs text-mist tabular-nums">{staff.badgeCode}</span>
            </Link>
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
                  await router.navigate({ to: mode === 'pda' ? '/pda-kiosk' : '/login' })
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
        <main key={staff.id} id="conteudo-principal" tabIndex={-1} className={`${wide ? 'w-full max-w-none' : 'mx-auto max-w-7xl'} px-3 pt-4 pb-24 outline-none sm:px-4 md:px-8 md:py-6`}>
          {children}
        </main>
      </div>
      <MobileNav permissions={permissions} pathname={pathname} openTicketsCount={openTicketsCount} mode={mode} />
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
