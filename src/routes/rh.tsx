import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { loadRhRouteFn } from '../modules/rh/routes/rh-fns.ts'
import { RhPage } from '../modules/rh/routes/RhPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/rh')({
  validateSearch: z.object({
    tab: z.enum(['colaboradores', 'escala', 'ferias', 'ponto']).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: 'Equipa e RH · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadRhRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: RhRoute,
})

function RhRoute() {
  const gate = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/rh' })
  return (
    <AppShell wide facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <RhPage
          permissions={gate.context.permissions}
          staffId={gate.context.staff.id}
          initialPendingRequests={gate.pendingRequests}
          tab={search.tab}
          onTabChange={(tab) => void navigate({ search: (previous) => ({ ...previous, tab }), replace: true })}
        />
      )}
    </AppShell>
  )
}
