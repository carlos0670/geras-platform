import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadPersonalRouteFn } from '../modules/pda/routes/pda-fns.ts'
import { PessoalPage } from '../modules/pda/routes/PessoalPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'

export const Route = createFileRoute('/pessoal')({
  head: () => ({ meta: [{ title: 'Página Pessoal · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadPersonalRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: PessoalRoute,
})

function PessoalRoute() {
  const gate = Route.useLoaderData()
  return (
    <AppShell
      facility={gate.context.facility}
      staff={gate.context.staff}
      permissions={gate.context.permissions}
      mode={gate.area === 'pda' ? 'pda' : 'work'}
    >
      <PessoalPage />
    </AppShell>
  )
}
