import { createFileRoute, redirect } from '@tanstack/react-router'
import { loadPersonalRouteFn } from '../modules/pda/routes/pda-fns.ts'
import { PessoalPage } from '../modules/pda/routes/PessoalPage.tsx'
import { AppShell } from '../ui/AppShell.tsx'
import { SwitchAreaForm } from '../ui/SwitchAreaForm.tsx'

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
  if (gate.access === 'switch') {
    // Sessão de trabalho: a página pessoal só abre depois de trocar de área
    // com confirmação da palavra-passe.
    return (
      <AppShell
        facility={gate.context.facility}
        staff={gate.context.staff}
        permissions={gate.context.permissions}
        mode="work"
      >
        <div className="mx-auto w-full max-w-md rounded-2xl border border-line bg-sand p-6">
          <SwitchAreaForm targetArea="personal" staffName={gate.context.staff.fullName} />
        </div>
      </AppShell>
    )
  }
  return (
    <AppShell
      facility={gate.context.facility}
      staff={gate.context.staff}
      permissions={gate.context.permissions}
      mode={gate.area === 'pda' ? 'pda' : 'personal'}
    >
      <PessoalPage />
    </AppShell>
  )
}
