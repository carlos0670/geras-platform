import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { loadRececaoRouteFn } from '../modules/rececao/routes/rececao-fns.ts'
import { RececaoPage } from '../modules/rececao/routes/RececaoPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/rececao')({
  validateSearch: z.object({
    tab: z.enum(['portaria', 'visitas', 'familias']).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: 'Receção e Famílias · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadRececaoRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: RececaoRoute,
})

function RececaoRoute() {
  const gate = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/rececao' })
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <RececaoPage
          permissions={gate.context.permissions}
          tab={search.tab}
          onTabChange={(tab) => void navigate({ search: (previous) => ({ ...previous, tab }), replace: true })}
        />
      )}
    </AppShell>
  )
}
