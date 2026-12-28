import { useEffect, useMemo, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { FlaskConical, LogIn } from 'lucide-react'
import { getWorkContext } from '../auth/login.ts'
import { Btn } from '../../ui/Btn.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { PineLogo } from '../../ui/PineLogo.tsx'
import { StatusBadge } from '../../ui/StatusBadge.tsx'
import { firstAccessiblePath } from '../../ui/nav.ts'
import { loadQaLoginListFn, qaLoginAsStaffFn } from './qa-fns.ts'
import type { QaLoginUser } from './service.ts'

export default function QaLoginPage() {
  const router = useRouter()
  const loadList = useServerFn(loadQaLoginListFn)
  const loginAs = useServerFn(qaLoginAsStaffFn)
  const loadContext = useServerFn(getWorkContext)
  const [users, setUsers] = useState<QaLoginUser[]>([])
  const [loading, setLoading] = useState(true)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void loadList()
      .then((result) => {
        if (!active) return
        if (!result.ok) {
          setNotice(result.message)
          return
        }
        setUsers(result.users)
      })
      .catch(() => {
        if (active) setNotice('Não foi possível carregar os utilizadores de QA.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [loadList])

  const grouped = useMemo(() => {
    const map = new Map<string, QaLoginUser[]>()
    for (const user of users) {
      const key = user.roleName
      const bucket = map.get(key)
      if (bucket) bucket.push(user)
      else map.set(key, [user])
    }
    return [...map.entries()]
  }, [users])

  async function enterAs(user: QaLoginUser) {
    setPendingId(user.id)
    setNotice(null)
    try {
      const result = await loginAs({ data: { staffId: user.id } })
      if (!result.ok) {
        setNotice(result.message)
        return
      }
      const context = await loadContext()
      const destination = context.authenticated ? firstAccessiblePath(context.permissions) : null
      if (destination) {
        await router.navigate({ to: destination })
        return
      }
      await router.navigate({ to: '/pessoal' })
    } catch {
      setNotice('Não foi possível iniciar sessão neste utilizador.')
    } finally {
      setPendingId(null)
    }
  }

  return (
    <div className="min-h-screen bg-paper px-6 py-10">
      <div className="mx-auto flex max-w-4xl flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
          <div className="flex items-center gap-3">
            <PineLogo className="size-9" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-semibold text-ink">Acesso rápido QA</h1>
                <StatusBadge tone="warn">
                  <span className="inline-flex items-center gap-1">
                    <FlaskConical className="size-3.5" aria-hidden="true" />
                    Dev / Teste
                  </span>
                </StatusBadge>
              </div>
              <p className="text-sm text-mist">
                Entre diretamente com qualquer perfil sem palavra-passe. Esta página é desativada em produção.
              </p>
            </div>
          </div>
          <Link to="/login" className="text-sm font-medium text-pine hover:underline">
            Ir para o login normal
          </Link>
        </header>

        {notice ? <Notice tone="danger">{notice}</Notice> : null}

        {loading ? (
          <p className="text-sm text-mist">A carregar utilizadores...</p>
        ) : grouped.length === 0 ? (
          <Notice>Nenhum colaborador ativo encontrado.</Notice>
        ) : (
          <div className="flex flex-col gap-6">
            {grouped.map(([roleName, roleUsers]) => (
              <section key={roleName} className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">{roleName}</h2>
                  <span className="text-xs text-mist tabular-nums">
                    {roleUsers.length} {roleUsers.length === 1 ? 'utilizador' : 'utilizadores'}
                  </span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {roleUsers.map((user) => (
                    <div
                      key={user.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{user.fullName}</p>
                        <p className="truncate text-xs text-mist tabular-nums">
                          {user.badgeCode} · {user.groupLabel}
                        </p>
                      </div>
                      <Btn
                        size="sm"
                        disabled={pendingId !== null}
                        onClick={() => void enterAs(user)}
                      >
                        <LogIn className="size-3.5" aria-hidden="true" />
                        <span>{pendingId === user.id ? 'A entrar' : 'Entrar'}</span>
                      </Btn>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
