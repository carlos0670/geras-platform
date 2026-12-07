import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadRhRouteFn } from '../modules/rh/routes/rh-fns.ts'
import { RhPage } from '../modules/rh/routes/RhPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/rh')({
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
  return (
    <AppShell wide facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <RhPage permissions={gate.context.permissions} staffId={gate.context.staff.id} />}
    </AppShell>
  )
}
