import { useEffect, useState } from 'react'
import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { getWorkContext, loginWork } from '../core/auth/login.ts'
import { AppShell, EmptyWorkspace } from '../ui/AppShell.tsx'
import { firstAccessiblePath } from '../ui/nav.ts'
import { Btn } from '../ui/Btn.tsx'
import { Field } from '../ui/Field.tsx'
import { Notice } from '../ui/Notice.tsx'
import { PineLogo } from '../ui/PineLogo.tsx'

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
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_0.9fr]">
      <section className="hidden flex-col justify-between bg-pine p-10 text-sand lg:flex">
        <div className="flex items-center gap-3">
          <PineLogo className="size-10" />
          <span className="text-xl font-semibold">G.E.R.A.S.</span>
        </div>
        <p className="max-w-md text-lg">Gestão de residência sénior.</p>
      </section>
      <section className="flex items-center justify-center bg-paper px-6 py-12">
        <form
          method="post"
          action="/login"
          className="flex w-full max-w-md flex-col gap-4 rounded-2xl bg-sand p-8"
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
          <h1 className="text-2xl">Entrar</h1>
          {notice ? <Notice>{notice}</Notice> : null}
          <Field
            label="Utilizador"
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
          <Btn type="submit" disabled={pending || !ready}>
            {pending ? 'A entrar' : 'Entrar'}
          </Btn>
          <Link to="/pda-kiosk" className="text-center text-sm font-medium text-pine">
            Modo quiosque PDA
          </Link>
        </form>
      </section>
    </div>
  )
}
