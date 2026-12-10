import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadShiftPanelFn, loadVisaoGeralRouteFn } from '../modules/visao-geral/routes/visao-fns.ts'
import { VisaoGeralPage } from '../modules/visao-geral/routes/VisaoGeralPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/visao-geral')({
  head: () => ({ meta: [{ title: 'Visão Geral · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const gate = await loadVisaoGeralRouteFn()
    if (gate.access === 'anonymous') throw redirect({ to: '/login' })
    return { gate }
  },
  loader: async ({ context }) => {
    if (context.gate.access !== 'allowed') return { gate: context.gate, panel: null }
    const panel = await loadShiftPanelFn()
    return { gate: context.gate, panel }
  },
  component: VisaoGeralRoute,
})

function VisaoGeralRoute() {
  const { gate, panel } = Route.useLoaderData()
  return (
    <AppShell facility={gate.context.facility} staff={gate.context.staff} permissions={gate.context.permissions}>
      {gate.access === 'forbidden' ? <Notice>Acesso recusado.</Notice> : null}
      {gate.access === 'allowed' && panel && !panel.ok ? <Notice>{panel.message}</Notice> : null}
      {gate.access === 'allowed' && panel && panel.ok ? <VisaoGeralPage initial={panel.board} /> : null}
    </AppShell>
  )
}
