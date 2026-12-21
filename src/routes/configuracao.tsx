import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { loadConfigRoute } from '../core/auth/login.ts'
import { ConfiguracaoPage } from '../modules/gestao/routes/ConfiguracaoPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/configuracao')({
  validateSearch: z.object({
    tab: z.enum(['identidade', 'espacos', 'precario', 'clinica-rh', 'acessos']).optional().catch(undefined),
  }),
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
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/configuracao' })
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <ConfiguracaoPage
          permissions={gate.context.permissions}
          tab={search.tab}
          onTabChange={(tab) => void navigate({ search: (previous) => ({ ...previous, tab }), replace: true })}
        />
      )}
    </AppShell>
  )
}
