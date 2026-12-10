import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadEstruturaRouteFn } from '../modules/estrutura/routes/estrutura-fns.ts'
import { EstruturaPage } from '../modules/estrutura/routes/EstruturaPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/estrutura')({
  head: () => ({ meta: [{ title: 'Instalações e Manutenção · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadEstruturaRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: EstruturaRoute,
})

function EstruturaRoute() {
  const gate = Route.useLoaderData()
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <EstruturaPage permissions={gate.context.permissions} />}
    </AppShell>
  )
}
