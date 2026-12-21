import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadFieldRouteFn } from '../modules/pda/routes/pda-fns.ts'
import { PdaPage } from '../modules/pda/routes/PdaPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/pda')({
  head: () => ({ meta: [{ title: 'Modo PDA · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadFieldRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/pda-kiosk' })
    return { gate }
  },
  loader: ({ context }) => context.gate,
  component: PdaRoute,
})

function PdaRoute() {
  const gate = Route.useLoaderData()
  return (
    <AppShell
      facility={gate.context.facility}
      staff={gate.context.staff}
      permissions={gate.context.permissions}
      mode={gate.area === 'pda' ? 'pda' : 'work'}
    >
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : (
        <PdaPage canReturnToPanel={gate.area !== 'pda'} />
      )}
    </AppShell>
  )
}
