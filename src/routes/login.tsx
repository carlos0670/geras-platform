import { useEffect, useState } from 'react'
import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { ArrowRight, KeyRound } from 'lucide-react'
import { getWorkContext, loginWork } from '../core/auth/login.ts'
import { AppShell, EmptyWorkspace } from '../ui/AppShell.tsx'
import { firstAccessiblePath } from '../ui/nav.ts'
import { Btn } from '../ui/Btn.tsx'
import { Field } from '../ui/Field.tsx'
import { Notice } from '../ui/Notice.tsx'

export const Route = createFileRoute('/login')({
  head: () => ({ meta: [{ title: 'Entrar · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const context = await getWorkContext()
    const destination = context.authenticated ? firstAccessiblePath(context.permissions) : null
    if (destination) throw redirect({ to: destination })
    return { work: context }
  },
  loader: ({ context }) => context.work,
  component: LoginPage,
})

function LoginPage() {
  const context = Route.useLoaderData()
  if (context.authenticated) {
    return (
      <AppShell facility={context.facility} staff={context.staff} permissions={context.permissions}>
        <EmptyWorkspace />
      </AppShell>
    )
  }
  return <LoginForm />
}

function LoginForm() {
  const router = useRouter()
  const login = useServerFn(loginWork)
  const loadContext = useServerFn(getWorkContext)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setReady(true)
  }, [])

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1.1fr_0.9fr]">
      <section className="relative flex flex-col justify-between gap-9 overflow-hidden bg-[linear-gradient(160deg,var(--color-pine-deep),var(--color-pine)_58%,var(--color-pine-light))] p-[clamp(28px,5vw,56px)] text-cream max-lg:min-h-[48vh]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -left-20 size-96 rounded-full bg-pine-accent/25 blur-[64px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -bottom-20 size-96 rounded-full bg-glow/20 blur-[64px]"
        />

        <header className="relative z-10 flex items-center gap-3">
          <div className="flex h-[78px] w-[176px] shrink-0 items-center justify-center rounded-xl border border-sand/20 bg-sand/10 p-1.5">
            <img
              src="/pinheiro-manso-logo.png"
              alt="Pinheiro Manso Residência Sénior"
              className="size-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <strong className="text-xl tracking-[0.12em]">G.E.R.A.S.</strong>
              <span className="rounded-md border border-sand/20 bg-sand/10 px-1.5 py-0.5 text-[10px] font-bold tracking-[0.12em]">
                PRO
              </span>
            </div>
            <small className="mt-0.5 block text-cream/80">
              Gestão da Estrutura Residencial e Apoio Sénior
            </small>
          </div>
        </header>

        <div className="relative z-10 text-center">
          <img
            src="/pinheiro-manso-logo.png"
            alt="Pinheiro Manso Residência Sénior"
            className="mx-auto aspect-[3104/1376] w-[min(640px,92%)] object-contain drop-shadow-[0_24px_38px_rgba(0,0,0,0.33)] max-lg:w-[min(520px,92vw)]"
          />
          <p className="mx-auto mt-4 max-w-[480px] leading-relaxed text-cream/75">
            Residência sénior · sistema integrado de cuidados, equipas e operação diária.
          </p>
        </div>

        <footer className="relative z-10 text-xs text-cream/60">
          © 2026 G.E.R.A.S. · Sistema Integrado
        </footer>
      </section>

      <section className="flex items-center justify-center bg-paper px-[clamp(24px,5vw,64px)] py-12 max-lg:pt-9">
        <div className="w-full max-w-[448px]">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.12em] text-pine-light uppercase">
            <KeyRound className="size-3.5" aria-hidden="true" />
            <span>Autenticação de Colaborador</span>
          </div>
          <h1 className="mt-2 mb-1.5 text-[32px] font-semibold tracking-[-0.02em] text-ink">
            Iniciar sessão
          </h1>
          <p className="mb-7 text-mist">Introduza o nome de utilizador e a palavra-passe.</p>

          <form
            method="post"
            action="/login"
            className="grid gap-4"
            onSubmit={async (event) => {
              event.preventDefault()
              setPending(true)
              setNotice(null)
              const result = await login({ data: { username, password } })
              if (!result.ok) {
                setPending(false)
                setNotice(result.message)
                return
              }
              const context = await loadContext()
              const destination = context.authenticated ? firstAccessiblePath(context.permissions) : null
              if (destination) {
                await router.navigate({ to: destination })
                return
              }
              await router.invalidate()
              setPending(false)
            }}
          >
            {notice ? <Notice>{notice}</Notice> : null}
            <Field
              label="Nome de utilizador"
              name="username"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <Field
              label="Palavra-passe"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <Btn type="submit" disabled={pending || !ready} className="mt-1 h-12 w-full rounded-xl text-base">
              <span>{pending ? 'A entrar' : 'Entrar no sistema'}</span>
              {!pending ? <ArrowRight className="size-4" aria-hidden="true" /> : null}
            </Btn>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-sm">
              <Link to="/pda-kiosk" className="font-medium text-pine-light hover:underline">
                Modo quiosque PDA
              </Link>
              {__BUILD_QA_LAYER__ ? (
                <Link to="/qa" className="font-medium text-warn hover:underline">
                  Acesso rápido QA (dev)
                </Link>
              ) : null}
            </div>
          </form>
        </div>
      </section>
    </div>
  )
}
