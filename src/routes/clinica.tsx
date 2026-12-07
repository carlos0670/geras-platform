import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadClinicaRouteFn } from '../modules/clinica/routes/clinica-fns.ts'
import { ClinicaPage } from '../modules/clinica/routes/ClinicaPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/clinica')({
  head: () => ({ meta: [{ title: 'Utentes e Clínica · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadClinicaRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: ClinicaRoute,
})

function ClinicaRoute() {
  const gate = Route.useLoaderData()
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <ClinicaPage permissions={gate.context.permissions} staffId={gate.context.staff.id} />}
    </AppShell>
  )
}
