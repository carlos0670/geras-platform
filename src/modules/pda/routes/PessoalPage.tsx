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
import { dayAttendanceState } from '../../rh/rules.ts'
import { formatIsoDate, formatMonth, formatPtDateTime } from './display-units.ts'
import { FormStack } from './fields.tsx'
import { shiftLabel, vacationLabel, vacationTone } from './labels.ts'
import { askVacationFn, loadPersonalFn, savePersonalPinFn, submitPersonalAbsenceFn } from './pda-fns.ts'

export function PessoalPage() {
  const load = useServerFn(loadPersonalFn)
  const savePin = useServerFn(savePersonalPinFn)
  const askVacation = useServerFn(askVacationFn)
  const submitAbsence = useServerFn(submitPersonalAbsenceFn)
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth() + 1)
  const [desk, setDesk] = useState<OwnDesk | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [absenceOpen, setAbsenceOpen] = useState(false)
  const [absenceKind, setAbsenceKind] = useState<'baixa_medica' | 'falta_justificada' | 'licenca'>('baixa_medica')
  const [absenceNotes, setAbsenceNotes] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileMime, setFileMime] = useState<'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | ''>('')
  const [fileBody, setFileBody] = useState('')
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
    void load({ data: { year, month } }).then((result) => {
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
  }, [load, year, month])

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
      <CalendarMonth
        year={year}
        month={month}
        desk={desk}
        onPrev={() => shift(year, month, -1, setYear, setMonth)}
        onNext={() => shift(year, month, 1, setYear, setMonth)}
        onPick={setSelected}
      />
      {selected && desk ? (
        <DayDetail
          iso={selected}
          desk={desk}
          onJustify={() => {
            setStartsOn(selected)
            setEndsOn(selected)
            setAbsenceOpen(true)
          }}
        />
      ) : null}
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
      <Sheet open={absenceOpen} title="Submeter baixa / justificação" side="right" onClose={() => setAbsenceOpen(false)}>
        <div className="px-4 pb-6">
          <FormStack>
            <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
            <label className="block text-sm text-ink">
              <span className="mb-1.5 block font-medium">Tipo</span>
              <select className="h-10 w-full rounded-lg border border-line bg-sand px-3" value={absenceKind} onChange={(event) => setAbsenceKind(event.target.value as typeof absenceKind)}>
                <option value="baixa_medica">Baixa médica</option>
                <option value="falta_justificada">Falta justificada</option>
                <option value="licenca">Licença</option>
              </select>
            </label>
            <Field label="Notas" value={absenceNotes} onChange={(event) => setAbsenceNotes(event.target.value)} />
            <Field label="Comprovativo" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              const mime = file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp' || file.type === 'application/pdf' ? file.type : ''
              setFileMime(mime)
              setFileName(file.name)
              const reader = new FileReader()
              reader.onload = () => {
                const text = String(reader.result ?? '')
                setFileBody(text.includes(',') ? text.slice(text.indexOf(',') + 1) : text)
              }
              reader.readAsDataURL(file)
            }} />
            <Btn disabled={pending || !startsOn || !endsOn} onClick={() => {
              setPending(true)
              void submitAbsence({
                data: {
                  startsOn,
                  endsOn,
                  kind: absenceKind,
                  notes: absenceNotes,
                  ...(fileBody && fileMime && fileName ? { attachmentName: fileName, attachmentMime: fileMime, attachmentBase64: fileBody } : {}),
                },
              }).then((result) => {
                setPending(false)
                if (!result.ok) {
                  setNoticeTone('danger')
                  setNotice(result.message)
                  return
                }
                setDesk(result.desk)
                setAbsenceOpen(false)
                setNoticeTone('success')
                setNotice('Baixa submetida.')
              })
            }}>Submeter</Btn>
          </FormStack>
        </div>
      </Sheet>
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

const WEEK = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

function shift(year: number, month: number, delta: number, setYear: (value: number) => void, setMonth: (value: number) => void) {
  const next = new Date(Date.UTC(year, month - 1 + delta, 1))
  setYear(next.getUTCFullYear())
  setMonth(next.getUTCMonth() + 1)
}

function isoOf(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function dayState(desk: OwnDesk, iso: string): string {
  const shiftCell = desk.shifts.find((row) => row.workDate === iso)
  const punch = desk.attendance.find((row) => row.workDate === iso)
  const absence = desk.absences.find((row) => row.startsOn <= iso && row.endsOn >= iso) ?? null
  return dayAttendanceState({
    cellCode: shiftCell?.cellCode ?? null,
    hasClosedPunch: Boolean(punch?.clockOut),
    absence,
    extraPending: desk.extraDates.includes(iso),
  })
}

function CalendarMonth({
  year,
  month,
  desk,
  onPrev,
  onNext,
  onPick,
}: {
  year: number
  month: number
  desk: OwnDesk | null
  onPrev: () => void
  onNext: () => void
  onPick: (iso: string) => void
}) {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const cells = [...Array.from({ length: lead }, () => ''), ...Array.from({ length: count }, (_, index) => String(index + 1))]
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <Btn tone="neutral" onClick={onPrev}>Mês anterior</Btn>
        <h2 className="text-xl">{desk ? formatMonth(desk.year, desk.month) : formatMonth(year, month)}</h2>
        <Btn tone="neutral" onClick={onNext}>Mês seguinte</Btn>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {WEEK.map((label) => <span key={label} className="font-medium text-mist">{label}</span>)}
        {cells.map((day, index) => {
          const iso = day ? isoOf(year, month, Number(day)) : ''
          const state = desk && iso ? dayState(desk, iso) : ''
          return (
            <button key={`${index}-${day}`} type="button" disabled={!day} className="min-h-14 rounded-lg border border-line bg-sand p-1 text-left" onClick={() => iso && onPick(iso)}>
              <span className="block text-sm">{day}</span>
              {state ? <span className="block text-[10px] leading-tight text-mist">{state}</span> : null}
            </button>
          )
        })}
      </div>
    </section>
  )
}

function DayDetail({ iso, desk, onJustify }: { iso: string; desk: OwnDesk; onJustify: () => void }) {
  const shiftCell = desk.shifts.find((row) => row.workDate === iso)
  const punch = desk.attendance.find((row) => row.workDate === iso)
  const source = punch?.source === 'portaria' ? 'Portaria' : punch?.source === 'enfermaria' ? 'Enfermaria' : punch?.source === 'manual' ? 'Manual' : punch?.source === 'ponto_kiosk' ? 'Quiosque' : '—'
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-line bg-sand p-4">
      <h2 className="text-xl">Detalhe do dia {formatIsoDate(iso)}</h2>
      <p className="text-sm">Turno previsto: {shiftCell ? shiftLabel(shiftCell.cellCode) : 'Sem turno'}</p>
      <p className="text-sm">Entrada: {punch?.clockIn ? formatPtDateTime(punch.clockIn) : '—'} · Saída: {punch?.clockOut ? formatPtDateTime(punch.clockOut) : '—'}</p>
      <p className="text-sm">Origem: {source}</p>
      <p className="text-sm">Estado: {dayState(desk, iso) || 'Sem registo'}</p>
      <Btn onClick={onJustify}>Submeter baixa / justificação</Btn>
    </section>
  )
}
