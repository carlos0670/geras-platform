import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { loadClinicaRouteFn } from '../modules/clinica/routes/clinica-fns.ts'
import { ClinicaPage } from '../modules/clinica/routes/ClinicaPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/clinica')({
  validateSearch: z.object({
    tab: z.enum(['utentes', 'enfermaria', 'alertas', 'passagem']).optional().catch(undefined),
    status: z.enum(['aberto', 'visto', 'resolvido']).optional().catch(undefined),
  }),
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
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/clinica' })
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <ClinicaPage
          permissions={gate.context.permissions}
          staffId={gate.context.staff.id}
          tab={search.tab}
          alertStatus={search.status}
          onTabChange={(tab) => void navigate({ search: (previous) => ({ ...previous, tab }), replace: true })}
        />
      )}
    </AppShell>
  )
}
