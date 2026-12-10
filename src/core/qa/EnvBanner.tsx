import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../ui/Btn.tsx'
import type { WorkStaff } from '../auth/work-context.ts'
import {
  impersonateStaffFn,
  loadQaStateFn,
  restoreOriginalStaffFn,
  type QaState,
} from './impersonation.ts'

export default function EnvBanner({ staff }: { staff: WorkStaff }) {
  const router = useRouter()
  const loadQa = useServerFn(loadQaStateFn)
  const impersonate = useServerFn(impersonateStaffFn)
  const restore = useServerFn(restoreOriginalStaffFn)
  const [qa, setQa] = useState<QaState | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void loadQa()
      .then((state) => {
        if (active) setQa(state)
      })
      .catch(() => {
        if (active) setQa(null)
      })
    return () => {
      active = false
    }
  }, [loadQa, staff.id])

  if (!qa?.enabled) return null

  return (
    <div
      data-print-hide
      role="region"
      aria-label="Aviso de ambiente de teste"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-warn-subtle px-4 py-1.5 text-xs text-warn print:hidden"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold tracking-wider uppercase">AMBIENTE DE TESTE — DADOS FICTÍCIOS</span>
        <span className="text-ink">
          Ativo: <strong className="font-semibold">{staff.fullName}</strong> ({staff.badgeCode})
        </span>
        {error ? (
          <span
            role="alert"
            className="rounded border border-danger/30 bg-danger-subtle px-2 py-0.5 font-medium text-danger"
          >
            {error}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-ink">
          <span className="font-medium">Ver como:</span>
          <select
            aria-label="Ver como colaborador"
            disabled={pending}
            value={staff.id}
            className="h-8 max-w-64 rounded-lg border border-line bg-sand px-2 text-xs text-ink"
            onChange={(event) => {
              const targetId = event.target.value
              if (!targetId || targetId === staff.id) return
              setPending(true)
              setError(null)
              void impersonate({ data: { staffId: targetId } })
                .then(async (res) => {
                  if (!res || !res.ok) {
                    setError(res?.message || 'Falha ao alternar utilizador.')
                    return
                  }
                  await router.invalidate()
                })
                .catch(() => setError('Falha ao alternar utilizador.'))
                .finally(() => setPending(false))
            }}
          >
            {qa.staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.fullName} ({person.badgeCode}) · {person.groupLabel}
              </option>
            ))}
          </select>
        </label>
        {qa.impersonating && qa.originalStaff ? (
          <Btn
            size="sm"
            tone="neutral"
            disabled={pending}
            onClick={() => {
              setPending(true)
              setError(null)
              void restore()
                .then(async (res) => {
                  if (!res || !res.ok) {
                    setError(res?.message || 'Falha ao restaurar conta.')
                    return
                  }
                  await router.invalidate()
                })
                .catch(() => setError('Falha ao restaurar conta.'))
                .finally(() => setPending(false))
            }}
          >
            Voltar à minha conta ({qa.originalStaff.badgeCode})
          </Btn>
        ) : null}
      </div>
    </div>
  )
}
