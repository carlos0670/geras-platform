import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { loadEstruturaRouteFn } from '../modules/estrutura/routes/estrutura-fns.ts'
import { EstruturaPage } from '../modules/estrutura/routes/EstruturaPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/estrutura')({
  validateSearch: z.object({
    tab: z.enum(['mapa', 'ordens', 'equipamentos']).optional().catch(undefined),
    floor: z.string().optional().catch(undefined),
    status: z.enum(['aberta', 'em_curso', 'concluida', 'cancelada']).optional().catch(undefined),
  }),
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
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/estrutura' })
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <EstruturaPage
          permissions={gate.context.permissions}
          tab={search.tab}
          floor={search.floor}
          status={search.status}
          onTabChange={(tab) => void navigate({ search: (previous) => ({ ...previous, tab }), replace: true })}
        />
      )}
    </AppShell>
  )
}
