import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadRececaoRouteFn } from '../modules/rececao/routes/rececao-fns.ts'
import { RececaoPage } from '../modules/rececao/routes/RececaoPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/rececao')({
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
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <RececaoPage permissions={gate.context.permissions} />}
    </AppShell>
  )
}
