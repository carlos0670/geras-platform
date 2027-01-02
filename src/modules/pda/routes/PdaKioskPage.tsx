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
  const [defaultPin, setDefaultPin] = useState('')
  const [choosingPin, setChoosingPin] = useState(false)
  const [newPin, setNewPin] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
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

  async function refreshCaregivers() {
    const refreshed = await load()
    if (refreshed.ok && refreshed.paired && refreshed.board) setCaregivers(refreshed.board.caregivers)
  }

  function resetSelection() {
    setSelected(null)
    setPin('')
    setDefaultPin('')
    setChoosingPin(false)
    setNewPin('')
    setPinConfirm('')
    setNotice(null)
  }

  async function confirmPin() {
    if (!selected) return
    const entered = selected.pinMustChange ? defaultPin.trim().toUpperCase() : pin
    if (selected.pinMustChange ? !/^[A-Z]{2}\d{4}$/.test(entered) : entered.length !== 4) return
    setPending(true)
    setNotice(null)
    try {
      const result = await enter({ data: { staffId: selected.id, pin: entered } })
      if (!result.ok) {
        if (result.mustChangePin) {
          // Primeira entrada aceite: escolher já o PIN próprio.
          setChoosingPin(true)
          setNotice(result.message)
          return
        }
        setNotice(result.message)
        setPin('')
        setDefaultPin('')
        await refreshCaregivers()
        return
      }
      await router.navigate({ to: '/pda' })
    } catch {
      setNotice('Sem ligação ao servidor. Tente novamente.')
    } finally {
      setPending(false)
    }
  }

  async function confirmNewPin() {
    if (!selected || newPin.length !== 4 || pinConfirm.length !== 4) return
    if (newPin !== pinConfirm) {
      setNotice('Os PIN não coincidem.')
      return
    }
    setPending(true)
    setNotice(null)
    try {
      const result = await enter({
        data: {
          staffId: selected.id,
          pin: defaultPin.trim().toUpperCase(),
          newPin,
          confirm: pinConfirm,
        },
      })
      if (!result.ok) {
        setNotice(result.message)
        setNewPin('')
        setPinConfirm('')
        await refreshCaregivers()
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
            {!selected.pinDefined ? (
              <Notice tone="warn">
                PIN ainda por definir. Peça a quem gere os acessos para completar a ficha com a
                data de nascimento; depois o PIN por defeito fica pronto.
              </Notice>
            ) : choosingPin ? (
              <>
                <Notice tone="warn">
                  Primeira entrada: escolha o seu PIN de 4 dígitos. O PIN por defeito deixa de
                  servir.
                </Notice>
                <Field
                  label="Novo PIN"
                  name="new-pin"
                  inputMode="numeric"
                  autoComplete="off"
                  value={newPin}
                  onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
                />
                <Field
                  label="Confirmar novo PIN"
                  name="confirm-pin"
                  inputMode="numeric"
                  autoComplete="off"
                  value={pinConfirm}
                  onChange={(event) => setPinConfirm(event.target.value.replace(/\D/g, '').slice(0, 4))}
                />
                <Btn disabled={pending || newPin.length !== 4 || pinConfirm.length !== 4} onClick={() => void confirmNewPin()}>
                  Guardar PIN e entrar
                </Btn>
              </>
            ) : selected.pinMustChange ? (
              <>
                <p className="text-sm text-mist">
                  Primeira entrada: introduza o PIN por defeito (iniciais do nome + ano de
                  nascimento, ex.: MS1985). A seguir escolhe o seu PIN.
                </p>
                <Field
                  label="PIN por defeito"
                  name="default-pin"
                  autoComplete="off"
                  value={defaultPin}
                  onChange={(event) =>
                    setDefaultPin(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))
                  }
                />
                <Btn
                  disabled={pending || !/^[A-Z]{2}\d{4}$/.test(defaultPin)}
                  onClick={() => void confirmPin()}
                >
                  Confirmar PIN
                </Btn>
              </>
            ) : (
              <>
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
              </>
            )}
            <Btn tone="neutral" onClick={resetSelection}>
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
                    setDefaultPin('')
                    setChoosingPin(false)
                    setNewPin('')
                    setPinConfirm('')
                    setNotice(null)
                  }}
                >
                  <span>
                    <span className="block font-medium">{caregiver.fullName}</span>
                    <span className="block text-sm text-mist tabular-nums">Crachá {caregiver.badgeCode}</span>
                  </span>
                  {locked && caregiver.lockedUntil ? (
                    <span className="text-sm text-warn">Bloqueado até {formatPtDateTime(caregiver.lockedUntil)}</span>
                  ) : !caregiver.pinDefined ? (
                    <span className="text-sm text-warn">PIN por definir</span>
                  ) : caregiver.pinMustChange ? (
                    <span className="text-sm text-mist">Primeira entrada</span>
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
