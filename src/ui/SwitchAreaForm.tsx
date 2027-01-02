import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { ArrowRightLeft } from 'lucide-react'
import { switchAreaWork } from '../core/auth/login.ts'
import { Btn } from './Btn.tsx'
import { Field } from './Field.tsx'
import { Notice } from './Notice.tsx'
import { firstAccessiblePath } from './nav.ts'

/**
 * Troca entre área de trabalho e página pessoal: sessões separadas, por isso
 * pede a palavra-passe outra vez. A sessão atual é revogada na troca.
 */
export function SwitchAreaForm({
  targetArea,
  staffName,
}: {
  targetArea: 'work' | 'personal'
  staffName?: string
}) {
  const router = useRouter()
  const switchArea = useServerFn(switchAreaWork)
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const targetLabel = targetArea === 'personal' ? 'página pessoal' : 'área de trabalho'

  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault()
        setPending(true)
        setNotice(null)
        try {
          const result = await switchArea({ data: { password, targetArea } })
          if (!result.ok) {
            setNotice(result.message)
            return
          }
          if (targetArea === 'personal') {
            await router.navigate({ to: '/pessoal' })
            return
          }
          const destination =
            result.context?.authenticated === true
              ? firstAccessiblePath(result.context.permissions)
              : null
          if (destination) {
            await router.navigate({ to: destination })
            return
          }
          setNotice(
            'Entrou na área de trabalho, mas esta conta não tem módulos atribuídos. Fale com quem gere os acessos.',
          )
          await router.invalidate()
        } catch {
          setNotice('Sem ligação ao servidor. Tente novamente.')
        } finally {
          setPending(false)
        }
      }}
    >
      <div>
        <h2 className="text-xl font-semibold text-ink">
          Trocar para a {targetLabel}
        </h2>
        <p className="mt-1 text-sm text-mist">
          {staffName ? `${staffName}, as sessões são separadas. ` : 'As sessões são separadas. '}
          Confirme a palavra-passe para trocar; a sessão atual termina.
        </p>
      </div>
      {notice ? <Notice>{notice}</Notice> : null}
      <Field
        label="Palavra-passe"
        name="switch-password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <Btn type="submit" disabled={pending || !password} className="h-12 w-full rounded-xl text-base">
        <ArrowRightLeft className="size-4" aria-hidden="true" />
        <span>{pending ? 'A trocar' : `Entrar na ${targetLabel}`}</span>
      </Btn>
    </form>
  )
}
