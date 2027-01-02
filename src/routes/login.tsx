import { useEffect, useState } from 'react'
import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { ArrowRight, Briefcase, KeyRound, UserRound } from 'lucide-react'
import {
  changeTemporaryPasswordWork,
  getSessionContext,
  getWorkContext,
  loginWork,
  logoutWork,
} from '../core/auth/login.ts'
import { AppShell, EmptyWorkspace } from '../ui/AppShell.tsx'
import { firstAccessiblePath } from '../ui/nav.ts'
import { Btn } from '../ui/Btn.tsx'
import { Field } from '../ui/Field.tsx'
import { Notice } from '../ui/Notice.tsx'
import { SwitchAreaForm } from '../ui/SwitchAreaForm.tsx'

type LoginArea = 'work' | 'personal'
const AREA_STORAGE_KEY = 'geras-login-area'

export const Route = createFileRoute('/login')({
  head: () => ({ meta: [{ title: 'Entrar · G.E.R.A.S.' }] }),
  beforeLoad: async () => {
    const context = await getSessionContext()
    if (context.authenticated && context.area === 'work') {
      const destination = firstAccessiblePath(context.permissions)
      if (destination) throw redirect({ to: destination })
    }
    return { session: context }
  },
  loader: ({ context }) => context.session,
  component: LoginPage,
})

function LoginPage() {
  const context = Route.useLoaderData()
  if (context.authenticated && context.area === 'work') {
    return (
      <AppShell facility={context.facility} staff={context.staff} permissions={context.permissions}>
        <EmptyWorkspace />
      </AppShell>
    )
  }
  return <LoginForm personalSession={context.authenticated ? context : null} />
}

function LoginForm({
  personalSession,
}: {
  personalSession: { staff: { fullName: string } } | null
}) {
  const router = useRouter()
  const login = useServerFn(loginWork)
  const changeTemporary = useServerFn(changeTemporaryPasswordWork)
  const loadContext = useServerFn(getWorkContext)
  const logout = useServerFn(logoutWork)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [area, setArea] = useState<LoginArea>('work')
  const [changing, setChanging] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    // Lembra a última área escolhida neste aparelho.
    try {
      const saved = window.localStorage.getItem(AREA_STORAGE_KEY)
      if (saved === 'personal' || saved === 'work') setArea(saved)
    } catch {
      // Sem armazenamento, fica a área de trabalho por defeito.
    }
    setReady(true)
  }, [])

  function remember(next: LoginArea) {
    setArea(next)
    try {
      window.localStorage.setItem(AREA_STORAGE_KEY, next)
    } catch {
      // A escolha vale para esta entrada na mesma.
    }
  }

  async function goAfterLogin(chosen: LoginArea) {
    if (chosen === 'personal') {
      await router.navigate({ to: '/pessoal' })
      return
    }
    const context = await loadContext()
    const destination = context.authenticated ? firstAccessiblePath(context.permissions) : null
    if (destination) {
      await router.navigate({ to: destination })
      return
    }
    setNotice(
      'Entrou na área de trabalho, mas esta conta não tem módulos atribuídos. Entre na página pessoal ou fale com quem gere os acessos.',
    )
    await router.invalidate()
  }

  async function enter(chosen: LoginArea) {
    remember(chosen)
    setPending(true)
    setNotice(null)
    try {
      const result = await login({ data: { username, password, area: chosen } })
      if (!result.ok) {
        if (result.mustChangePassword) {
          setChanging(true)
          setNotice(result.message)
          return
        }
        setNotice(result.message)
        return
      }
      await goAfterLogin(chosen)
    } catch {
      setNotice('Sem ligação ao servidor. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  async function submitChange() {
    setPending(true)
    setNotice(null)
    try {
      const result = await changeTemporary({
        data: { username, currentPassword: password, newPassword, confirmPassword, area },
      })
      if (!result.ok) {
        setNotice(result.message)
        return
      }
      await goAfterLogin(area)
    } catch {
      setNotice('Sem ligação ao servidor. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  const areaButton = (value: LoginArea, label: string, hint: string, Icon: typeof Briefcase) => (
    <button
      type="button"
      aria-pressed={area === value}
      disabled={pending || !ready}
      onClick={() => void enter(value)}
      className={`flex min-h-20 flex-1 flex-col items-start justify-center gap-1 rounded-2xl border px-4 py-3 text-left transition disabled:opacity-60 ${
        area === value
          ? 'border-pine bg-pine text-cream'
          : 'border-line bg-sand text-ink hover:border-pine'
      }`}
    >
      <span className="flex items-center gap-2 text-base font-semibold">
        <Icon className="size-5" aria-hidden="true" />
        {label}
      </span>
      <span className={`text-xs ${area === value ? 'text-cream/80' : 'text-mist'}`}>{hint}</span>
    </button>
  )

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
          <p className="mb-7 text-mist">
            Mesmas credenciais, sessões separadas: escolha onde quer entrar.
          </p>

          {personalSession && !changing ? (
            <div className="mb-6 grid gap-4 rounded-2xl border border-line bg-sand p-5">
              <Notice tone="success">
                Sessão pessoal ativa de {personalSession.staff.fullName}.
              </Notice>
              <Btn
                type="button"
                className="h-12 w-full rounded-xl text-base"
                onClick={() => void router.navigate({ to: '/pessoal' })}
              >
                Continuar na página pessoal
                <ArrowRight className="size-4" aria-hidden="true" />
              </Btn>
              <SwitchAreaForm targetArea="work" staffName={personalSession.staff.fullName} />
              <Btn
                type="button"
                tone="neutral"
                disabled={pending}
                onClick={async () => {
                  setPending(true)
                  try {
                    await logout()
                    await router.invalidate()
                  } finally {
                    setPending(false)
                  }
                }}
              >
                Terminar sessão e entrar com outra conta
              </Btn>
            </div>
          ) : null}

          {changing ? (
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                void submitChange()
              }}
            >
              {notice ? <Notice>{notice}</Notice> : null}
              <p className="text-sm text-mist">
                A palavra-passe temporária só serve para este primeiro acesso. Escolha a sua,
                com pelo menos 8 caracteres, maiúscula, minúscula, dígito e símbolo. Depois
                entra diretamente na {area === 'personal' ? 'página pessoal' : 'área de trabalho'}.
              </p>
              <Field
                label="Nova palavra-passe"
                name="new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
              <Field
                label="Confirmar nova palavra-passe"
                name="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
              <Btn
                type="submit"
                disabled={pending || !newPassword || !confirmPassword}
                className="mt-1 h-12 w-full rounded-xl text-base"
              >
                <span>{pending ? 'A guardar' : 'Guardar e entrar'}</span>
                {!pending ? <ArrowRight className="size-4" aria-hidden="true" /> : null}
              </Btn>
              <Btn
                type="button"
                tone="neutral"
                disabled={pending}
                onClick={() => {
                  setChanging(false)
                  setNewPassword('')
                  setConfirmPassword('')
                  setNotice(null)
                }}
              >
                Voltar
              </Btn>
            </form>
          ) : (
            <form
              method="post"
              action="/login"
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                void enter(area)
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
              <div className="mt-1 flex gap-3" role="group" aria-label="Escolher área">
                {areaButton('work', 'Área de trabalho', 'Módulos do lar · sessão curta', Briefcase)}
                {areaButton('personal', 'Página pessoal', 'Escala, férias e PIN · sessão longa', UserRound)}
              </div>
              <p className="text-xs text-mist">
                {pending
                  ? 'A entrar...'
                  : 'Toque numa área para entrar. A última escolha fica lembrada neste aparelho.'}
              </p>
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
          )}
        </div>
      </section>
    </div>
  )
}
