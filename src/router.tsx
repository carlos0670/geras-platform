import { createRouter, Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { Btn } from './ui/Btn.tsx'

function DefaultNotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-paper px-6 py-12 text-ink">
      <section className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-line bg-sand p-8 text-center">
        <h1 className="text-2xl font-semibold">Página não encontrada</h1>
        <p className="text-sm text-mist">O endereço solicitado não existe ou foi movido.</p>
        <Link
          to="/"
          className="inline-flex h-10 items-center justify-center rounded-lg bg-pine px-4 text-sm font-medium text-sand transition-colors hover:bg-pine-deep"
        >
          Voltar ao início
        </Link>
      </section>
    </main>
  )
}

function DefaultError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <main className="flex min-h-screen items-center justify-center bg-paper px-6 py-12 text-ink">
      <section className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-line bg-sand p-8 text-center">
        <h1 className="text-2xl font-semibold">Ocorreu um erro inesperado</h1>
        <p className="text-sm text-mist">Não foi possível concluir a operação. Tente novamente ou regresse ao início.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Btn
            type="button"
            onClick={() => {
              reset()
              void router.invalidate()
            }}
          >
            Tentar novamente
          </Btn>
          <Link
            to="/"
            className="inline-flex h-10 items-center justify-center rounded-lg border border-line bg-sand px-4 text-sm font-medium text-ink transition-colors hover:bg-sand-muted"
          >
            Voltar ao início
          </Link>
        </div>
      </section>
    </main>
  )
}

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    defaultNotFoundComponent: DefaultNotFound,
    defaultErrorComponent: DefaultError,
  })

  return router
}
