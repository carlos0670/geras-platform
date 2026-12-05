import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { UserRound } from 'lucide-react'
import type { OwnDesk, VacationStatus } from '../../rh/schemas.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { formatIsoDate, formatMonth, formatPtDateTime } from './display-units.ts'
import { FormStack } from './fields.tsx'
import { shiftLabel, vacationLabel, vacationTone } from './labels.ts'
import { askVacationFn, loadPersonalFn, savePersonalPinFn } from './pda-fns.ts'

export function PessoalPage() {
  const load = useServerFn(loadPersonalFn)
  const savePin = useServerFn(savePersonalPinFn)
  const askVacation = useServerFn(askVacationFn)
  const [desk, setDesk] = useState<OwnDesk | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [noticeTone, setNoticeTone] = useState<'success' | 'danger'>('success')
  const [pinOpen, setPinOpen] = useState(false)
  const [vacationOpen, setVacationOpen] = useState(false)
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [startsOn, setStartsOn] = useState('')
  const [endsOn, setEndsOn] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) {
        setNoticeTone('danger')
        setNotice(result.message)
        return
      }
      setDesk(result.desk)
    })
    return () => {
      active = false
    }
  }, [load])

  async function submitPin() {
    setPending(true)
    setNotice(null)
    const result = await savePin({ data: { pin, confirm } })
    setPending(false)
    if (!result.ok) {
      setNoticeTone('danger')
      setNotice(result.message)
      return
    }
    setDesk(result.desk)
    setPin('')
    setConfirm('')
    setPinOpen(false)
    setNoticeTone('success')
    setNotice('PIN do quiosque definido.')
  }

  async function submitVacation() {
    setPending(true)
    setNotice(null)
    const result = await askVacation({ data: { startsOn, endsOn } })
    setPending(false)
    if (!result.ok) {
      setNoticeTone('danger')
      setNotice(result.message)
      return
    }
    setDesk(result.desk)
    setStartsOn('')
    setEndsOn('')
    setVacationOpen(false)
    setNoticeTone('success')
    setNotice('Pedido de férias registado.')
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div className="flex items-center gap-2">
        <UserRound className="size-5 text-pine" aria-hidden="true" />
        <h1 className="text-2xl">Página pessoal</h1>
      </div>
      {notice ? <Notice tone={noticeTone}>{notice}</Notice> : null}
      {desk ? (
        <p className="text-sm text-mist">
          {formatMonth(desk.year, desk.month)} · Férias por gozar {desk.vacationLeft} · Ano anterior {desk.vacationPrevious} ·{' '}
          {desk.pinDefined ? 'PIN do quiosque definido' : 'PIN do quiosque por definir'}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Btn onClick={() => setPinOpen(true)}>Definir PIN</Btn>
        <Btn tone="neutral" onClick={() => setVacationOpen(true)}>
          Pedir férias
        </Btn>
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl">Escala</h2>
        <DataTable
          columns={[
            { key: 'date', header: 'Data', cell: (row) => formatIsoDate(row.workDate) },
            { key: 'shift', header: 'Turno', cell: (row) => shiftLabel(row.cellCode) },
          ]}
          rows={desk?.shifts ?? []}
        />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl">Férias</h2>
        <DataTable
          columns={[
            { key: 'start', header: 'Início', cell: (row) => formatIsoDate(row.startsOn) },
            { key: 'end', header: 'Fim', cell: (row) => formatIsoDate(row.endsOn) },
            {
              key: 'days',
              header: 'Dias úteis',
              align: 'right',
              numeric: true,
              cell: (row) => row.businessDays,
            },
            {
              key: 'status',
              header: 'Estado',
              cell: (row) => <StatusBadge tone={vacationTone(row.status as VacationStatus)}>{vacationLabel(row.status as VacationStatus)}</StatusBadge>,
            },
          ]}
          rows={desk?.vacations ?? []}
        />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl">Ponto</h2>
        <DataTable
          columns={[
            { key: 'date', header: 'Data', cell: (row) => formatIsoDate(row.workDate) },
            { key: 'in', header: 'Entrada', numeric: true, cell: (row) => formatPtDateTime(row.clockIn) },
            { key: 'out', header: 'Saída', numeric: true, cell: (row) => (row.clockOut ? formatPtDateTime(row.clockOut) : '—') },
          ]}
          rows={desk?.attendance ?? []}
        />
      </section>
      <Sheet open={pinOpen} title="Definir PIN" side="right" onClose={() => setPinOpen(false)}>
        <div className="px-4 pb-6">
        <FormStack>
          <Field label="PIN" inputMode="numeric" maxLength={4} autoComplete="off" value={pin} onChange={(event) => setPin(event.target.value)} />
          <Field
            label="Confirmar PIN"
            inputMode="numeric"
            maxLength={4}
            autoComplete="off"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
          <Btn disabled={pending || pin.length !== 4 || confirm.length !== 4} onClick={() => void submitPin()}>
            Guardar PIN
          </Btn>
        </FormStack>
        </div>
      </Sheet>
      <Sheet open={vacationOpen} title="Pedir férias" side="right" onClose={() => setVacationOpen(false)}>
        <div className="px-4 pb-6">
        <FormStack>
          <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
          <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
          <Btn disabled={pending || !startsOn || !endsOn} onClick={() => void submitVacation()}>
            Registar pedido
          </Btn>
        </FormStack>
        </div>
      </Sheet>
    </div>
  )
}
