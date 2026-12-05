import { useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { loginWork } from '../core/auth/login.ts'
import { loadConfiguracao } from '../modules/gestao/routes/identity.ts'
import { facilityBrand } from '../modules/gestao/types.ts'
import { AppShell, EmptyWorkspace } from '../ui/AppShell.tsx'
import { Btn } from '../ui/Btn.tsx'
import { Field } from '../ui/Field.tsx'
import { Notice } from '../ui/Notice.tsx'
import { PineLogo } from '../ui/PineLogo.tsx'

export const Route = createFileRoute('/login')({
  loader: () => loadConfiguracao(),
  component: LoginPage,
})

function LoginPage() {
  const session = Route.useLoaderData()
  if (session.authenticated) {
    return (
      <AppShell brand={facilityBrand(session.identity)}>
        <EmptyWorkspace />
      </AppShell>
    )
  }
  return <LoginForm />
}

function LoginForm() {
  const router = useRouter()
  const login = useServerFn(loginWork)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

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
          className="flex w-full max-w-md flex-col gap-4 rounded-2xl bg-sand p-8"
          onSubmit={async (event) => {
            event.preventDefault()
            setPending(true)
            setNotice(null)
            const result = await login({ data: { username, password } })
            setPending(false)
            if (!result.ok) {
              setNotice(result.message)
              return
            }
            await router.invalidate()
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
            label="Senha"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <Btn type="submit" disabled={pending}>
            {pending ? 'A entrar' : 'Entrar'}
          </Btn>
        </form>
      </section>
    </div>
  )
}
