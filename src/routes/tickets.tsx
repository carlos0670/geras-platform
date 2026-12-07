import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadTicketsRouteFn } from '../modules/tickets/routes/tickets-fns.ts'
import { TicketsPage } from '../modules/tickets/routes/TicketsPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/tickets')({
  head: () => ({ meta: [{ title: 'Tickets · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadTicketsRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: TicketsRoute,
})

function TicketsRoute() {
  const gate = Route.useLoaderData()
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <TicketsPage permissions={gate.context.permissions} />}
    </AppShell>
  )
}
