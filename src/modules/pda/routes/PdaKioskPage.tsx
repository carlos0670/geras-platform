import { useEffect, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Delete, Smartphone } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { PineLogo } from '../../../ui/PineLogo.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import { formatPtDateTime } from './display-units.ts'
import { enterKioskFn, loadKioskFn, pairKioskFn } from './pda-fns.ts'
import type { KioskCaregiver } from '../schemas.ts'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const

export function PdaKioskPage() {
  const router = useRouter()
  const load = useServerFn(loadKioskFn)
  const pair = useServerFn(pairKioskFn)
  const enter = useServerFn(enterKioskFn)
  const [deviceCode, setDeviceCode] = useState('')
  const [paired, setPaired] = useState(false)
  const [deviceLabel, setDeviceLabel] = useState('')
  const [caregivers, setCaregivers] = useState<KioskCaregiver[]>([])
  const [selected, setSelected] = useState<KioskCaregiver | null>(null)
  const [pin, setPin] = useState('')
  const [caregiverSearch, setCaregiverSearch] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active || !result.ok) return
      if (result.paired && result.board) {
        setPaired(true)
        setDeviceLabel(result.board.deviceLabel)
        setCaregivers(result.board.caregivers)
      }
    })
    return () => {
      active = false
    }
  }, [load])

  async function linkDevice() {
    setPending(true)
    setNotice(null)
    try {
      const result = await pair({ data: { deviceCode } })
      if (!result.ok) {
        setNotice(result.message)
        return
      }
      setPaired(true)
      setDeviceLabel(result.board.deviceLabel)
      setCaregivers(result.board.caregivers)
      setDeviceCode('')
    } catch {
      setNotice('Sem ligação ao servidor. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  async function confirmPin() {
    if (!selected || pin.length !== 4) return
    setPending(true)
    setNotice(null)
    try {
      const result = await enter({ data: { staffId: selected.id, pin } })
      if (!result.ok) {
        setNotice(result.message)
        setPin('')
        const refreshed = await load()
        if (refreshed.ok && refreshed.paired && refreshed.board) setCaregivers(refreshed.board.caregivers)
        return
      }
      await router.navigate({ to: '/pda' })
    } catch {
      setNotice('Sem ligação ao servidor. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const caregiverNeedle = normalize(caregiverSearch)
  const filteredCaregivers = caregivers.filter((caregiver) =>
    !caregiverNeedle ||
    normalize(`${caregiver.fullName} ${caregiver.badgeCode}`).includes(caregiverNeedle),
  )

  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-8">
      <div className="flex w-full max-w-lg flex-col gap-6 rounded-2xl bg-sand p-6">
        <div className="flex items-center gap-3">
          <PineLogo className="size-10" />
          <div>
            <h1 className="text-2xl">Quiosque PDA</h1>
            {paired ? <p className="text-sm text-mist">{deviceLabel}</p> : null}
          </div>
          <Link to="/login" className="text-sm text-pine underline-offset-2 hover:underline">
            Entrar no painel web
          </Link>
        </div>
        {notice ? <Notice>{notice}</Notice> : null}
        {!paired ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              void linkDevice()
            }}
          >
            <Field
              label="Código do aparelho"
              name="deviceCode"
              autoComplete="off"
              value={deviceCode}
              onChange={(event) => setDeviceCode(event.target.value)}
            />
            <Btn type="submit" disabled={pending || deviceCode.trim().length < 20}>
              <Smartphone className="size-8" />
              Ligar aparelho
            </Btn>
          </form>
        ) : selected ? (
          <div className="flex flex-col gap-4">
            <h2 className="text-xl">PIN de {selected.fullName}</h2>
            <p className="text-sm text-mist">Crachá {selected.badgeCode}</p>
            <p className="text-center text-3xl tracking-[0.4em] tabular-nums" aria-live="polite">
              {pin.length === 0 ? '····' : '•'.repeat(pin.length)}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {KEYS.map((key) => (
                <Btn
                  key={key}
                  className="min-h-16 text-xl tabular-nums"
                  disabled={pending || pin.length >= 4}
                  onClick={() => setPin((current) => (current.length >= 4 ? current : `${current}${key}`))}
                >
                  {key}
                </Btn>
              ))}
              <Btn tone="neutral" className="min-h-16" aria-label="Apagar" disabled={pending} onClick={() => setPin((current) => current.slice(0, -1))}>
                <Delete className="size-8" />
              </Btn>
            </div>
            <Btn disabled={pending || pin.length !== 4} onClick={() => void confirmPin()}>
              Confirmar PIN
            </Btn>
            <Btn
              tone="neutral"
              onClick={() => {
                setSelected(null)
                setPin('')
                setNotice(null)
              }}
            >
              Escolher outro cuidador
            </Btn>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <h2 className="text-xl">Escolha o cuidador</h2>
            {caregivers.length === 0 ? <Notice tone="warn">Não há cuidadores ativos.</Notice> : null}
            {caregivers.length > 0 ? (
              <SearchField
                value={caregiverSearch}
                onChange={setCaregiverSearch}
                placeholder="Pesquisar cuidador"
                ariaLabel="Pesquisar cuidadores"
                className="min-h-12"
              />
            ) : null}
            {caregivers.length > 0 && filteredCaregivers.length === 0 ? <p className="text-sm text-mist">Nenhum cuidador encontrado.</p> : null}
            {filteredCaregivers.map((caregiver) => {
              const locked = caregiver.lockedUntil !== null
              return (
                <button
                  key={caregiver.badgeCode}
                  type="button"
                  disabled={locked}
                  className="flex min-h-16 items-center justify-between rounded-lg border border-line bg-paper px-4 text-left disabled:opacity-60"
                  onClick={() => {
                    setSelected(caregiver)
                    setPin('')
                    setNotice(null)
                  }}
                >
                  <span>
                    <span className="block font-medium">{caregiver.fullName}</span>
                    <span className="block text-sm text-mist tabular-nums">Crachá {caregiver.badgeCode}</span>
                  </span>
                  {locked && caregiver.lockedUntil ? (
                    <span className="text-sm text-warn">Bloqueado até {formatPtDateTime(caregiver.lockedUntil)}</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
