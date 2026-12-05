import { createFileRoute, redirect } from '@tanstack/react-router'
import { ConfiguracaoPage } from '../modules/gestao/components/ConfiguracaoPage.tsx'
import { loadConfiguracao } from '../modules/gestao/routes/identity.ts'

export const Route = createFileRoute('/configuracao')({
  loader: async () => {
    const data = await loadConfiguracao()
    if (!data.authenticated) throw redirect({ to: '/login' })
    return data
  },
  component: ConfiguracaoRoute,
})

function ConfiguracaoRoute() {
  const data = Route.useLoaderData()
  return <ConfiguracaoPage identity={data.identity} canManage={data.canManage} />
}
