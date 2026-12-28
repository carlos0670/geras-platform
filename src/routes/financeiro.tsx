import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { loadFinanceiroRouteFn } from '../modules/financeiro/routes/financeiro-fns.ts'
import { FinanceiroPage } from '../modules/financeiro/routes/FinanceiroPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/financeiro')({
  validateSearch: z.object({
    tab: z.enum(['contratos', 'faturacao', 'stock', 'compras', 'caixa']).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: 'Financeiro · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadFinanceiroRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: FinanceiroRoute,
})

function FinanceiroRoute() {
  const gate = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/financeiro' })
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <FinanceiroPage
          staffId={gate.context.staff.id}
          permissions={gate.context.permissions}
          tab={search.tab}
          onTabChange={(tab) => void navigate({ search: (previous) => ({ ...previous, tab }), replace: true })}
        />
      )}
    </AppShell>
  )
}
