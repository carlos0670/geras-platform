import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadConfigRoute } from '../core/auth/login.ts'
import { ConfiguracaoPage } from '../modules/gestao/routes/ConfiguracaoPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/configuracao')({
  head: () => ({ meta: [{ title: 'Configuração do Lar · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadConfigRoute()
    if (gate.access === 'anonymous') {
      throw redirect({ to: '/login' })
    }
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: ConfiguracaoRoute,
})

function ConfiguracaoRoute() {
  const gate = Route.useLoaderData()
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : <ConfiguracaoPage permissions={gate.context.permissions} />}
    </AppShell>
  )
}
