import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadFinanceiroRouteFn } from '../modules/financeiro/routes/financeiro-fns.ts'
import { FinanceiroPage } from '../modules/financeiro/routes/FinanceiroPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/financeiro')({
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
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <FinanceiroPage permissions={gate.context.permissions} />}
    </AppShell>
  )
}
