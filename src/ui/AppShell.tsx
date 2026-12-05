import { useEffect, useState, type ReactNode } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { Menu } from 'lucide-react'
import { DEFAULT_THEME_CONFIG, applyFacilityTheme, type FacilityThemeConfig } from '../config/theme.config.ts'
import { DataTable } from './DataTable.tsx'
import { PineLogo } from './PineLogo.tsx'
import { Sheet } from './Sheet.tsx'
import { StatusBadge } from './StatusBadge.tsx'
import { APP_NAV } from './nav.ts'

function NavList() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return (
    <ul className="flex flex-col gap-1 px-3">
      {APP_NAV.map((item) => {
        const Icon = item.icon
        const className = `flex h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-sand hover:bg-pine-deep ${pathname === item.to ? 'bg-pine-deep' : ''}`
        if (item.to === '/configuracao') {
          return (
            <li key={item.to}>
              <Link to="/configuracao" className={className} aria-current={pathname === item.to ? 'page' : undefined}>
                <Icon className="size-4" />
                {item.label}
              </Link>
            </li>
          )
        }
        return (
          <li key={item.to}>
            <button type="button" className={className}>
              <Icon className="size-4" />
              {item.label}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function BrandMark({ brand }: { brand: FacilityThemeConfig }) {
  return (
    <>
      {brand.logoUrl ? (
        <img src={brand.logoUrl} alt="" className="size-8 object-contain" />
      ) : (
        <PineLogo />
      )}
      <span className="min-w-0 truncate font-semibold">{brand.facilityName}</span>
    </>
  )
}

export function AppShell({ brand = DEFAULT_THEME_CONFIG, children }: { brand?: FacilityThemeConfig; children?: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {
    applyFacilityTheme(brand.colors)
  }, [brand.colors.pine, brand.colors.pineDeep, brand.colors.pineSubtle, brand.colors.paper])
  if (typeof document !== 'undefined') applyFacilityTheme(brand.colors)

  return (
    <div className="min-h-screen bg-paper text-ink">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col bg-pine text-sand md:flex">
        <div className="flex h-14 items-center gap-2 px-4">
          <BrandMark brand={brand} />
        </div>
        <NavList />
      </aside>
      <Sheet open={menuOpen} title="Menu" onClose={() => setMenuOpen(false)}>
        <NavList />
      </Sheet>
      <div className="md:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-sand px-4">
          <button type="button" className="rounded-lg p-2 md:hidden" aria-label="Abrir menu" onClick={() => setMenuOpen(true)}>
            <Menu className="size-5" />
          </button>
          <span className="min-w-0 truncate font-medium">{brand.facilityName}</span>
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
