import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { ChevronLeft, ChevronRight, UserRound } from 'lucide-react'
import type { OwnAbsence, OwnDesk, OwnHoliday, VacationStatus } from '../../rh/schemas.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { SearchableSelect } from '../../../ui/SearchableSelect.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge, type StatusTone } from '../../../ui/StatusBadge.tsx'
import { dayAttendanceState, todayLisbon } from '../../rh/rules.ts'
import { formatIsoDate, formatMonth, formatPtDateTime } from './display-units.ts'
import { FormStack } from './fields.tsx'
import { shiftLabel, swapLabel, swapTone, vacationLabel, vacationTone } from './labels.ts'
import {
  acceptPersonalSwapFn,
  askVacationFn,
  loadPersonalFn,
  proposePersonalSwapFn,
  refusePersonalSwapFn,
  savePersonalPinFn,
  submitPersonalAbsenceFn,
} from './pda-fns.ts'

type VisualKind = 'morning' | 'afternoon' | 'night' | 'off' | 'vacation' | 'justified' | 'absence' | 'none'

type DayVisual = {
  kind: VisualKind
  label: string
  short: string
  code: string | null
  state: string
  displayState: string
  dot: 'success' | 'warn' | 'danger' | null
  badgeTone: StatusTone
}

const SHIFT_CLASSES: Record<Exclude<VisualKind, 'none'>, { bg: string; fg: string; bd: string; pastBg: string }> = {
  morning: {
    bg: 'bg-shift-morning-bg',
    fg: 'text-shift-morning-fg',
    bd: 'border-shift-morning-bd',
    pastBg: 'bg-shift-morning-bg/35',
  },
  afternoon: {
    bg: 'bg-shift-afternoon-bg',
    fg: 'text-shift-afternoon-fg',
    bd: 'border-shift-afternoon-bd',
    pastBg: 'bg-shift-afternoon-bg/35',
  },
  night: {
    bg: 'bg-shift-night-bg',
    fg: 'text-shift-night-fg',
    bd: 'border-shift-night-bd',
    pastBg: 'bg-shift-night-bg/35',
  },
  off: {
    bg: 'bg-shift-off-bg',
    fg: 'text-shift-off-fg',
    bd: 'border-shift-off-bd',
    pastBg: 'bg-shift-off-bg/45',
  },
  vacation: {
    bg: 'bg-shift-vacation-bg',
    fg: 'text-shift-vacation-fg',
    bd: 'border-shift-vacation-bd',
    pastBg: 'bg-shift-vacation-bg/35',
  },
  justified: {
    bg: 'bg-shift-justified-bg',
    fg: 'text-shift-justified-fg',
    bd: 'border-shift-justified-bd',
    pastBg: 'bg-shift-justified-bg/65',
  },
  absence: {
    bg: 'bg-shift-absence-bg',
    fg: 'text-shift-absence-fg',
    bd: 'border-shift-absence-bd',
    pastBg: 'bg-shift-absence-bg',
  },
}

const DOT_CLASS: Record<'success' | 'warn' | 'danger', string> = {
  success: 'bg-success',
  warn: 'bg-warn',
  danger: 'bg-danger',
}

const WORK_SHIFT_CODES = new Set(['M', 'T', 'N', 'D', 'G'])
const WEEK = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const next = new Date(Date.UTC(year, month - 1 + delta, 1))
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 }
}

function isoOf(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function absenceOf(desk: OwnDesk, iso: string): OwnAbsence | null {
  return desk.absences.find((row) => row.startsOn <= iso && row.endsOn >= iso && row.status !== 'recusada') ?? null
}

function resolveDayVisual(desk: OwnDesk, iso: string, today: string): DayVisual {
  const shiftCell = desk.shifts.find((row) => row.workDate === iso)
  const punch = desk.attendance.find((row) => row.workDate === iso)
  const absence = absenceOf(desk, iso)
  const code = shiftCell?.cellCode ?? null
  const rawState = dayAttendanceState({
    cellCode: code,
    hasClosedPunch: Boolean(punch?.clockOut),
    absence,
    extraPending: desk.extraDates.includes(iso),
    workDate: iso,
    today,
  })
  const displayState = rawState === 'Sem pica (divergência)' ? 'Presença em falta' : rawState

  let dot: DayVisual['dot'] = null
  let badgeTone: StatusTone = 'neutral'
  if (rawState === 'Validado' || rawState === 'Baixa médica' || rawState === 'Falta justificada' || rawState === 'Licença') {
    dot = 'success'
    badgeTone = 'success'
  } else if (rawState === 'Extra pendente' || rawState === 'Baixa pendente') {
    dot = 'warn'
    badgeTone = 'warn'
  } else if (rawState === 'Sem pica (divergência)' || rawState === 'Falta confirmada') {
    dot = 'danger'
    badgeTone = 'danger'
  } else if (rawState === 'Turno de hoje' || rawState === 'Férias') {
    badgeTone = 'brand'
  }

  if (absence && absence.status !== 'recusada') {
    if (absence.kind === 'falta_injustificada') {
      return { kind: 'absence', label: 'Falta', short: 'FI', code, state: rawState, displayState, dot: 'danger', badgeTone: 'danger' }
    }
    if (absence.kind === 'baixa_medica') {
      return { kind: 'justified', label: 'Baixa', short: 'BX', code, state: rawState, displayState, dot, badgeTone }
    }
    if (absence.kind === 'licenca') {
      return { kind: 'justified', label: 'Licença', short: 'LIC', code, state: rawState, displayState, dot, badgeTone }
    }
    return { kind: 'justified', label: 'Justificada', short: 'FJ', code, state: rawState, displayState, dot, badgeTone }
  }

  if (code === 'M') return { kind: 'morning', label: 'Manhã', short: 'M', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'D') return { kind: 'morning', label: 'Dia', short: 'D', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'G') return { kind: 'morning', label: 'Geral', short: 'G', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'T') return { kind: 'afternoon', label: 'Tarde', short: 'T', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'N') return { kind: 'night', label: 'Noite', short: 'N', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'DSR') return { kind: 'off', label: 'Folga', short: 'DSR', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'DSC') return { kind: 'off', label: 'Folga', short: 'DSC', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'FER') return { kind: 'vacation', label: 'Férias', short: 'FER', code, state: rawState, displayState, dot, badgeTone }
  if (code === 'AUS') return { kind: 'absence', label: 'Falta', short: 'AUS', code, state: rawState, displayState, dot: dot ?? 'danger', badgeTone: 'danger' }

  return { kind: 'none', label: '', short: '', code: null, state: rawState, displayState: rawState === 'Sem registo' ? 'Sem escala' : displayState, dot, badgeTone }
}

function countRangeBusinessDays(start: string, end: string, holidayDates: ReadonlySet<string>): number {
  if (!start) return 0
  const last = end || start
  if (last < start) return 0
  let total = 0
  const cur = new Date(`${start}T00:00:00Z`)
  const stop = new Date(`${last}T00:00:00Z`)
  while (cur <= stop) {
    const dow = cur.getUTCDay()
    const key = cur.toISOString().slice(0, 10)
    if (dow !== 0 && dow !== 6 && !holidayDates.has(key)) total += 1
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return total
}

export function PessoalPage() {
  const load = useServerFn(loadPersonalFn)
  const savePin = useServerFn(savePersonalPinFn)
  const askVacation = useServerFn(askVacationFn)
  const submitAbsence = useServerFn(submitPersonalAbsenceFn)
  const proposeSwap = useServerFn(proposePersonalSwapFn)
  const acceptSwap = useServerFn(acceptPersonalSwapFn)
  const refuseSwap = useServerFn(refusePersonalSwapFn)
  const today = todayLisbon()
  const [year, setYear] = useState(Number(today.slice(0, 4)))
  const [month, setMonth] = useState(Number(today.slice(5, 7)))
  const [desk, setDesk] = useState<OwnDesk | null>(null)
  const [selected, setSelected] = useState<string>(today)
  const [activeTab, setActiveTab] = useState<'ponto' | 'ferias' | 'trocas'>('ponto')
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
  const [swapOpen, setSwapOpen] = useState(false)
  const [swapColleagueId, setSwapColleagueId] = useState('')
  const [swapDate, setSwapDate] = useState(today)
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [startsOn, setStartsOn] = useState('')
  const [endsOn, setEndsOn] = useState('')
  const [vacYear, setVacYear] = useState(Number(today.slice(0, 4)))
  const [vacMonth, setVacMonth] = useState(Number(today.slice(5, 7)))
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
    const end = endsOn || startsOn
    if (!startsOn || !end) return
    setPending(true)
    setNotice(null)
    const result = await askVacation({ data: { startsOn, endsOn: end } })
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

  async function submitSwap() {
    if (!swapColleagueId || !swapDate) return
    setPending(true)
    setNotice(null)
    const result = await proposeSwap({ data: { colleagueId: swapColleagueId, workDate: swapDate } })
    setPending(false)
    if (!result.ok) {
      setNoticeTone('danger')
      setNotice(result.message)
      return
    }
    setDesk(result.desk)
    setSwapColleagueId('')
    setSwapOpen(false)
    setActiveTab('trocas')
    setNoticeTone('success')
    setNotice('Proposta de troca enviada ao colega.')
  }

  async function respondSwap(action: 'aceitar' | 'recusar', swapId: string) {
    setPending(true)
    setNotice(null)
    const result = action === 'aceitar' ? await acceptSwap({ data: { swapId } }) : await refuseSwap({ data: { swapId } })
    setPending(false)
    if (!result.ok) {
      setNoticeTone('danger')
      setNotice(result.message)
      return
    }
    setDesk(result.desk)
    setNoticeTone('success')
    setNotice(action === 'aceitar' ? 'Troca aceite. A aguardar confirmação de RH.' : 'Troca recusada.')
  }

  const holidayMap = new Map<string, OwnHoliday>((desk?.holidays ?? []).map((item) => [item.date, item]))
  const holidayDates = new Set(holidayMap.keys())

  const totalVacationBalance = (desk?.vacationLeft ?? 0) + (desk?.vacationPrevious ?? 0)
  const workShifts = (desk?.shifts ?? []).filter((row) => WORK_SHIFT_CODES.has(row.cellCode))
  const monthDaysCount = new Date(Date.UTC(year, month, 0)).getUTCDate()
  let pendingRhCount = 0
  let missingPunchCount = 0
  if (desk) {
    for (let day = 1; day <= monthDaysCount; day += 1) {
      const iso = isoOf(year, month, day)
      const vis = resolveDayVisual(desk, iso, today)
      if (vis.state === 'Extra pendente' || vis.state === 'Baixa pendente') pendingRhCount += 1
      if (vis.state === 'Sem pica (divergência)') missingPunchCount += 1
    }
  }

  function changeMonth(delta: number) {
    const next = shiftMonth(year, month, delta)
    setYear(next.year)
    setMonth(next.month)
    const isCurrentMonth = next.year === Number(today.slice(0, 4)) && next.month === Number(today.slice(5, 7))
    setSelected(isCurrentMonth ? today : isoOf(next.year, next.month, 1))
  }

  function openAbsenceFor(iso: string) {
    setStartsOn(iso)
    setEndsOn(iso)
    setAbsenceOpen(true)
  }

  function openVacationPicker() {
    setStartsOn('')
    setEndsOn('')
    setVacYear(year)
    setVacMonth(month)
    setVacationOpen(true)
  }

  const selectedBusinessDays = countRangeBusinessDays(startsOn, endsOn || startsOn, holidayDates)
  const incomingSwapCount = (desk?.swaps ?? []).filter((row) => row.colleagueId === desk?.staffId && row.status === 'proposta').length
  const nextShift = [...(desk?.shifts ?? [])].filter((row) => row.workDate >= today && WORK_SHIFT_CODES.has(row.cellCode)).sort((a, b) => a.workDate.localeCompare(b.workDate))[0] ?? null
  const vacationPending = (desk?.vacations ?? []).filter((row) => row.status === 'pedido').length
  const vacationApproved = (desk?.vacations ?? []).filter((row) => row.status === 'aprovado').length
  const swapPending = (desk?.swaps ?? []).filter((row) => row.status === 'proposta').length
  const absencePending = (desk?.absences ?? []).filter((row) => row.status === 'pendente').length
  const deskLooksEmpty = Boolean(desk && desk.shifts.length === 0 && desk.attendance.length === 0 && desk.vacations.length === 0 && desk.swaps.length === 0)

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <UserRound className="size-5 text-pine" aria-hidden="true" />
            <h1 className="text-2xl">Página pessoal</h1>
          </div>
          {desk ? (
            <p className="mt-1 text-sm text-mist">
              {formatMonth(desk.year, desk.month)} · Férias por gozar <strong className="tabular-nums text-ink">{desk.vacationLeft}</strong> · Ano anterior <strong className="tabular-nums text-ink">{desk.vacationPrevious}</strong> ·{' '}
              {desk.pinMustChange ? 'PIN do quiosque por defeito — escolha o seu' : desk.pinDefined ? 'PIN do quiosque definido' : 'PIN do quiosque por definir'}
            </p>
          ) : null}
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <Btn tone="neutral" onClick={() => setPinOpen(true)}>Definir PIN</Btn>
          <Btn tone="neutral" onClick={openVacationPicker}>Pedir férias</Btn>
          <Btn
            tone="neutral"
            onClick={() => {
              setSwapDate(selected >= today ? selected : today)
              setSwapColleagueId('')
              setSwapOpen(true)
            }}
          >
            Propor troca
          </Btn>
          <div className="col-span-2 sm:col-span-1">
            <Btn className="w-full sm:w-auto" onClick={() => openAbsenceFor(selected <= today ? selected : today)}>
              Submeter baixa / justificação
            </Btn>
          </div>
        </div>
      </div>

      {notice ? <Notice tone={noticeTone}>{notice}</Notice> : null}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Próximo turno e pedidos">
        <div className="rounded-xl border border-pine/40 bg-pine/5 p-4">
          <p className="text-xs font-medium text-mist">Próximo turno</p>
          <p className="mt-1 text-xl font-semibold">{nextShift ? `${formatIsoDate(nextShift.workDate)} · ${shiftLabel(nextShift.cellCode)}` : 'Sem turno neste mês'}</p>
          <p className="text-xs text-mist">{nextShift?.workDate === today ? 'É hoje' : 'Escala publicada para si'}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand p-4"><p className="text-xs font-medium text-mist">Férias</p><p className="mt-1 text-xl font-semibold tabular-nums">{vacationPending} por decidir</p><p className="text-xs text-mist tabular-nums">{vacationApproved} aprovadas</p></div>
        <div className="rounded-xl border border-line bg-sand p-4"><p className="text-xs font-medium text-mist">Trocas</p><p className="mt-1 text-xl font-semibold tabular-nums">{swapPending} propostas</p><p className="text-xs text-mist tabular-nums">{incomingSwapCount} à espera da sua resposta</p></div>
        <div className="rounded-xl border border-line bg-sand p-4"><p className="text-xs font-medium text-mist">Baixas / justificações</p><p className="mt-1 text-xl font-semibold tabular-nums">{absencePending} pendentes</p><p className="text-xs text-mist">Estado dos seus pedidos</p></div>
      </section>
      {deskLooksEmpty ? <Notice>Esta página está vazia porque não tem escala, presenças nem pedidos neste mês. É normal em perfis de direção/administração sem turno; os pedidos que criar aparecem aqui com o estado.</Notice> : null}

      <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3" aria-label="Resumo mensal">
        <div className="rounded-xl border border-line bg-sand p-3.5">
          <p className="text-xs font-medium text-mist">Férias disponíveis</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{totalVacationBalance} dias</p>
          <p className="mt-0.5 text-xs text-mist tabular-nums">
            {desk ? `${desk.vacationLeft} atual + ${desk.vacationPrevious} anterior` : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-sand p-3.5">
          <p className="text-xs font-medium text-mist">Turnos no mês</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{workShifts.length} turnos</p>
          <p className="mt-0.5 text-xs text-mist">Escala planeada</p>
        </div>
        <div className="rounded-xl border border-line bg-sand p-3.5">
          <p className="text-xs font-medium text-mist">Pendentes RH</p>
          <p className={`mt-1 text-xl font-semibold tabular-nums ${pendingRhCount > 0 ? 'text-warn' : 'text-ink'}`}>{pendingRhCount} dias</p>
          <p className="mt-0.5 text-xs text-mist">Extras / baixas</p>
        </div>
        <div className="rounded-xl border border-line bg-sand p-3.5">
          <p className="text-xs font-medium text-mist">Presença em falta</p>
          <p className={`mt-1 text-xl font-semibold tabular-nums ${missingPunchCount > 0 ? 'text-danger' : 'text-ink'}`}>{missingPunchCount} dias</p>
          <p className="mt-0.5 text-xs text-mist">Apenas dias anteriores a hoje</p>
        </div>
      </section>

      <section className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.35fr_0.65fr]">
        <CalendarMonth
          year={year}
          month={month}
          today={today}
          selected={selected}
          desk={desk}
          holidays={holidayMap}
          onPrev={() => changeMonth(-1)}
          onNext={() => changeMonth(1)}
          onPick={setSelected}
        />
        {desk ? (
          <DayDetail
            iso={selected}
            today={today}
            desk={desk}
            holiday={holidayMap.get(selected) ?? null}
            onJustify={() => openAbsenceFor(selected)}
          />
        ) : (
          <section className="rounded-xl border border-line bg-sand p-4">
            <p className="text-sm text-mist">A carregar o detalhe do dia…</p>
          </section>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-4">
        <div role="tablist" aria-label="Registos pessoais" className="flex gap-1 overflow-x-auto rounded-full bg-sand-muted p-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ponto'}
            onClick={() => setActiveTab('ponto')}
            className={`min-h-11 shrink-0 cursor-pointer rounded-full px-4 text-sm font-medium whitespace-nowrap ${activeTab === 'ponto' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
          >
            Presença ({desk?.attendance.length ?? 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ferias'}
            onClick={() => setActiveTab('ferias')}
            className={`min-h-11 shrink-0 cursor-pointer rounded-full px-4 text-sm font-medium whitespace-nowrap ${activeTab === 'ferias' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
          >
            Férias ({desk?.vacations.length ?? 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trocas'}
            onClick={() => setActiveTab('trocas')}
            className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-medium whitespace-nowrap ${activeTab === 'trocas' ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
          >
            <span>Trocas ({desk?.swaps.length ?? 0})</span>
            {incomingSwapCount > 0 ? (
              <span
                className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                  activeTab === 'trocas' ? 'bg-sand text-pine' : 'bg-warn text-sand'
                }`}
              >
                {incomingSwapCount}
              </span>
            ) : null}
          </button>
        </div>
        {activeTab === 'ponto' ? (
          <DataTable
            columns={[
              { key: 'date', header: 'Data', cell: (row) => formatIsoDate(row.workDate) },
              { key: 'in', header: 'Entrada', numeric: true, cell: (row) => formatPtDateTime(row.clockIn) },
              { key: 'out', header: 'Saída', numeric: true, cell: (row) => (row.clockOut ? formatPtDateTime(row.clockOut) : '—') },
            ]}
            rows={desk?.attendance ?? []}
            loading={desk === null}
            emptyMessage="Sem presenças registadas neste mês."
          />
        ) : activeTab === 'ferias' ? (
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
            loading={desk === null}
            emptyMessage="Sem pedidos de férias."
          />
        ) : (
          <DataTable
            columns={[
              { key: 'date', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
              { key: 'troca', header: 'Troca (quem fica com o quê)', cell: (row) => row.summary },
              {
                key: 'status',
                header: 'Estado',
                cell: (row) => <StatusBadge tone={swapTone(row.status)}>{swapLabel(row.status)}</StatusBadge>,
              },
              {
                key: 'actions',
                header: '',
                cell: (row) =>
                  row.status === 'proposta' && row.colleagueId === desk?.staffId ? (
                    <span className="flex justify-end gap-2">
                      <Btn size="sm" disabled={pending} onClick={() => void respondSwap('aceitar', row.id)}>
                        Aceitar
                      </Btn>
                      <Btn size="sm" tone="danger" disabled={pending} onClick={() => void respondSwap('recusar', row.id)}>
                        Recusar
                      </Btn>
                    </span>
                  ) : null,
              },
            ]}
            rows={desk?.swaps ?? []}
            loading={desk === null}
            emptyMessage="Sem propostas de troca."
          />
        )}
      </section>

      <Sheet open={swapOpen} title="Propor troca de turno" side="right" onClose={() => setSwapOpen(false)}>
        <div className="px-4 pb-6">
          <FormStack>
            <p className="text-sm text-mist">
              Escolha o colega e o dia que pretende trocar. O pedido fica visível apenas para os envolvidos e perfis autorizados.
            </p>
            <SearchableSelect
              label="Colega"
              value={swapColleagueId}
              onChange={setSwapColleagueId}
              placeholder="Escolha o colega"
              options={(desk?.colleagues ?? []).map((person) => ({ value: person.id, label: person.fullName }))}
            />
            <Field label="Data" type="date" min={today} value={swapDate} onChange={(event) => setSwapDate(event.target.value)} />
            <Btn disabled={pending || !swapColleagueId || !swapDate} onClick={() => void submitSwap()}>
              Enviar proposta
            </Btn>
          </FormStack>
        </div>
      </Sheet>

      <Sheet open={absenceOpen} title="Submeter baixa / justificação" side="right" onClose={() => setAbsenceOpen(false)}>
        <div className="px-4 pb-6">
          <FormStack>
            <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
            <label className="block text-sm text-ink">
              <span className="mb-1.5 block font-medium">Tipo</span>
              <select
                className="h-10 w-full rounded-lg border border-line bg-sand px-3 text-ink"
                value={absenceKind}
                onChange={(event) => setAbsenceKind(event.target.value as typeof absenceKind)}
              >
                <option value="baixa_medica">Baixa médica</option>
                <option value="falta_justificada">Falta justificada</option>
                <option value="licenca">Licença</option>
              </select>
            </label>
            <Field label="Notas" value={absenceNotes} onChange={(event) => setAbsenceNotes(event.target.value)} />
            <Field
              label="Comprovativo"
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={(event) => {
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
              }}
            />
            <Btn
              disabled={pending || !startsOn || !endsOn}
              onClick={() => {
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
              }}
            >
              Submeter
            </Btn>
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
            <p className="text-xs text-mist">
              Selecione início e fim no calendário (fins de semana e feriados do lar não descontam do saldo).
            </p>
            <VacationRangeCalendar
              year={vacYear}
              month={vacMonth}
              today={today}
              startsOn={startsOn}
              endsOn={endsOn}
              holidays={holidayMap}
              onChangeMonth={(delta) => {
                const next = shiftMonth(vacYear, vacMonth, delta)
                setVacYear(next.year)
                setVacMonth(next.month)
              }}
              onPick={(iso) => {
                if (iso <= today) return
                if (!startsOn || (startsOn && endsOn)) {
                  setStartsOn(iso)
                  setEndsOn('')
                } else if (iso < startsOn) {
                  setEndsOn(startsOn)
                  setStartsOn(iso)
                } else {
                  setEndsOn(iso)
                }
              }}
            />
            <div className="rounded-lg border border-line bg-paper px-3 py-2 text-xs text-ink">
              {startsOn ? (
                <>
                  Intervalo: <strong className="tabular-nums">{formatIsoDate(startsOn)}</strong> a{' '}
                  <strong className="tabular-nums">{formatIsoDate(endsOn || startsOn)}</strong> ·{' '}
                  <strong className="tabular-nums text-pine">{selectedBusinessDays} dia(s) útil(eis)</strong>{' '}
                  (saldo restante: <strong className="tabular-nums">{Math.max(0, totalVacationBalance - selectedBusinessDays)}</strong>)
                </>
              ) : (
                'Toque no dia de início e no dia de fim.'
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
              <Field label="Fim" type="date" value={endsOn || startsOn} onChange={(event) => setEndsOn(event.target.value)} />
            </div>
            <Btn disabled={pending || !startsOn || selectedBusinessDays === 0} onClick={() => void submitVacation()}>
              Registar pedido
            </Btn>
          </FormStack>
        </div>
      </Sheet>
    </div>
  )
}

function CalendarMonth({
  year,
  month,
  today,
  selected,
  desk,
  holidays,
  onPrev,
  onNext,
  onPick,
}: {
  year: number
  month: number
  today: string
  selected: string
  desk: OwnDesk | null
  holidays: ReadonlyMap<string, OwnHoliday>
  onPrev: () => void
  onNext: () => void
  onPick: (iso: string) => void
}) {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const cells = [...Array.from({ length: lead }, () => ''), ...Array.from({ length: count }, (_, index) => String(index + 1))]

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-2.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold capitalize">{desk ? formatMonth(desk.year, desk.month) : formatMonth(year, month)}</h2>
          <p className="text-xs text-mist">
            Hoje: <strong className="tabular-nums text-pine">{formatIsoDate(today)}</strong> · Toque num dia para ver o detalhe.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Btn size="sm" tone="neutral" onClick={onPrev}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">Mês anterior</span>
          </Btn>
          <Btn size="sm" tone="neutral" onClick={onNext}>
            <span className="hidden sm:inline">Mês seguinte</span>
            <ChevronRight className="size-4" aria-hidden="true" />
          </Btn>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-mist sm:gap-1.5 sm:text-xs">
        {WEEK.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      <div className="grid auto-rows-fr grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((day, index) => {
          if (!day) {
            return <div key={`empty-${index}`} className="aspect-square rounded-lg border border-dashed border-line/50 sm:aspect-[1/0.92]" />
          }
          const iso = isoOf(year, month, Number(day))
          const visual = desk ? resolveDayVisual(desk, iso, today) : null
          const holiday = holidays.get(iso) ?? null
          const isPast = iso < today
          const isToday = iso === today
          const isSelected = iso === selected
          const kind = visual?.kind ?? 'none'
          const palette = kind === 'none' ? null : SHIFT_CLASSES[kind]
          const isUnjustified = kind === 'absence'
          const isJustified = kind === 'justified'

          const surfaceClass = palette
            ? isPast
              ? `${palette.pastBg} ${isUnjustified || isJustified ? palette.fg : 'text-mist'} ${isUnjustified || isJustified ? palette.bd : 'border-line'}`
              : `${palette.bg} ${palette.fg} ${palette.bd}`
            : isPast
              ? 'bg-paper text-mist border-line'
              : 'bg-sand text-mist border-line'

          const borderStyleClass = isPast && !isUnjustified ? 'border-dashed' : 'border-solid'
          const ringClass = isSelected ? 'ring-2 ring-ink' : isToday ? 'ring-2 ring-pine border-pine' : ''
          const ghostText = isPast && !isUnjustified && !isJustified ? 'opacity-60' : ''

          return (
            <button
              key={iso}
              type="button"
              title={holiday ? `Feriado: ${holiday.name}` : undefined}
              aria-pressed={isSelected}
              onClick={() => onPick(iso)}
              className={`flex aspect-square min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-lg border p-1 text-left transition-opacity hover:opacity-95 sm:aspect-[1/0.92] sm:p-1.5 ${surfaceClass} ${borderStyleClass} ${ringClass}`}
            >
              <div className="flex w-full items-center justify-between gap-0.5 leading-none">
                <span className={`text-[11px] leading-none font-semibold tabular-nums sm:text-sm ${ghostText}`}>{day}</span>
                {visual?.dot ? <span className={`inline-block size-2 shrink-0 rounded-full ${DOT_CLASS[visual.dot]}`} /> : null}
              </div>
              {holiday ? (
                <div className={`w-full text-center leading-none ${ghostText}`}>
                  <span className="inline-block max-w-full truncate text-[8px] leading-none font-semibold text-pine sm:rounded sm:border sm:border-pine/25 sm:bg-sand sm:px-1.5 sm:py-0.5 sm:text-[10px]">
                    Feriado
                  </span>
                </div>
              ) : null}
              <div className={`w-full overflow-hidden ${ghostText}`}>
                {visual && visual.label ? (
                  <>
                    <span className="block truncate text-center text-[10px] leading-tight font-semibold sm:hidden">{visual.short}</span>
                    <span className="hidden truncate text-left text-[13px] leading-tight font-semibold sm:block">{visual.label}</span>
                  </>
                ) : (
                  <span className="block text-center text-[10px] leading-tight opacity-45 sm:text-left sm:text-xs">—</span>
                )}
              </div>
            </button>
          )
        })}
      </div>

      <div className="space-y-2.5 border-t border-line pt-3 text-center" aria-label="Legenda do calendário">
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
          <span className="rounded-md border border-shift-morning-bd bg-shift-morning-bg px-2 py-0.5 font-medium text-shift-morning-fg">Manhã / Dia</span>
          <span className="rounded-md border border-shift-afternoon-bd bg-shift-afternoon-bg px-2 py-0.5 font-medium text-shift-afternoon-fg">Tarde</span>
          <span className="rounded-md border border-shift-night-bd bg-shift-night-bg px-2 py-0.5 font-medium text-shift-night-fg">Noite</span>
          <span className="rounded-md border border-shift-off-bd bg-shift-off-bg px-2 py-0.5 font-medium text-shift-off-fg">Folga</span>
          <span className="rounded-md border border-shift-vacation-bd bg-shift-vacation-bg px-2 py-0.5 font-medium text-shift-vacation-fg">Férias</span>
          <span className="rounded-md border border-shift-justified-bd bg-shift-justified-bg px-2 py-0.5 font-medium text-shift-justified-fg">Falta justificada / Baixa</span>
          <span className="rounded-md border border-shift-absence-bd bg-shift-absence-bg px-2 py-0.5 font-medium text-shift-absence-fg">Falta injustificada</span>
          <span className="rounded-md border border-pine/25 bg-sand px-2 py-0.5 font-medium text-pine">Feriado</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-mist">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full bg-success" />
            Validado
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full bg-warn" />
            Extra / Baixa pendente
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full bg-danger" />
            Presença em falta
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-3 rounded border-2 border-pine" />
            Hoje
          </span>
        </div>
      </div>
    </section>
  )
}

function DayDetail({
  iso,
  today,
  desk,
  holiday,
  onJustify,
}: {
  iso: string
  today: string
  desk: OwnDesk
  holiday: OwnHoliday | null
  onJustify: () => void
}) {
  const visual = resolveDayVisual(desk, iso, today)
  const shiftCell = desk.shifts.find((row) => row.workDate === iso)
  const punch = desk.attendance.find((row) => row.workDate === iso)
  const source =
    punch?.source === 'portaria'
      ? 'Portaria'
      : punch?.source === 'enfermaria'
        ? 'Enfermaria'
        : punch?.source === 'manual'
          ? 'Manual'
          : punch?.source === 'ponto_kiosk'
            ? 'Quiosque'
            : '—'
  const isFuture = iso > today
  const isMissingPunch = visual.state === 'Sem pica (divergência)'
  const palette = visual.kind === 'none' ? null : SHIFT_CLASSES[visual.kind]

  return (
    <aside className="flex flex-col gap-4 rounded-xl border border-line bg-sand p-4">
      <div className="flex items-start justify-between gap-2 border-b border-line pb-3">
        <div>
          <p className="text-xs font-medium tracking-wider text-mist uppercase">Detalhe do dia</p>
          <h2 className="mt-0.5 text-lg font-semibold tabular-nums">{formatIsoDate(iso)}</h2>
        </div>
        <StatusBadge tone={visual.badgeTone}>{visual.displayState}</StatusBadge>
      </div>

      {holiday ? (
        <div className="rounded-lg border border-pine/25 bg-pine-subtle px-3 py-2 text-xs font-medium text-pine">
          Feriado — {holiday.name}
        </div>
      ) : null}

      {isMissingPunch ? (
        <Notice tone="danger">
          <strong>Presença em falta:</strong> este dia passado tinha turno planeado sem registo de presença completo. Submeta uma justificação ou fale com o RH.
        </Notice>
      ) : null}

      <dl className="space-y-2.5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-mist">Turno planeado</dt>
          <dd className="font-medium">
            {shiftCell ? (
              palette ? (
                <span className={`rounded-md border px-2 py-0.5 text-xs font-medium ${palette.bg} ${palette.fg} ${palette.bd}`}>
                  {shiftLabel(shiftCell.cellCode)} ({shiftCell.cellCode})
                </span>
              ) : (
                shiftLabel(shiftCell.cellCode)
              )
            ) : (
              'Sem turno'
            )}
          </dd>
        </div>
        {!isFuture ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-mist">Entrada</dt>
              <dd className="font-medium tabular-nums">{punch?.clockIn ? formatPtDateTime(punch.clockIn) : '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-mist">Saída</dt>
              <dd className="font-medium tabular-nums">{punch?.clockOut ? formatPtDateTime(punch.clockOut) : '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-mist">Origem</dt>
              <dd className="font-medium">{source}</dd>
            </div>
          </>
        ) : (
          <p className="pt-1 text-xs text-mist">Dia futuro — sem registo de presença esperado ainda.</p>
        )}
      </dl>

      {!isFuture ? (
        <Btn className="w-full" onClick={onJustify}>
          Submeter baixa / justificação
        </Btn>
      ) : null}
    </aside>
  )
}

function VacationRangeCalendar({
  year,
  month,
  today,
  startsOn,
  endsOn,
  holidays,
  onChangeMonth,
  onPick,
}: {
  year: number
  month: number
  today: string
  startsOn: string
  endsOn: string
  holidays: ReadonlyMap<string, OwnHoliday>
  onChangeMonth: (delta: number) => void
  onPick: (iso: string) => void
}) {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const cells = [...Array.from({ length: lead }, () => ''), ...Array.from({ length: count }, (_, index) => String(index + 1))]
  const end = endsOn || startsOn

  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-sand-muted p-3">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
        <button
          type="button"
          aria-label="Mês anterior das férias"
          onClick={() => onChangeMonth(-1)}
          className="flex size-7 cursor-pointer items-center justify-center rounded-md border border-line bg-sand text-ink hover:bg-paper"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <span className="capitalize">{formatMonth(year, month)}</span>
        <button
          type="button"
          aria-label="Mês seguinte das férias"
          onClick={() => onChangeMonth(1)}
          className="flex size-7 cursor-pointer items-center justify-center rounded-md border border-line bg-sand text-ink hover:bg-paper"
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-mist">
        {WEEK.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, index) => {
          if (!day) return <div key={`vac-empty-${index}`} />
          const iso = isoOf(year, month, Number(day))
          const past = iso <= today
          const holiday = holidays.get(iso) ?? null
          const inRange = Boolean(startsOn && iso >= startsOn && iso <= end)
          const isEdge = iso === startsOn || iso === end
          return (
            <button
              key={iso}
              type="button"
              disabled={past}
              title={holiday ? `Feriado: ${holiday.name}` : undefined}
              onClick={() => onPick(iso)}
              className={`flex aspect-square flex-col items-center justify-center rounded-lg border text-xs font-medium tabular-nums ${
                past
                  ? 'cursor-not-allowed border-transparent bg-paper text-mist opacity-45'
                  : inRange
                    ? `cursor-pointer bg-shift-vacation-bg text-shift-vacation-fg ${isEdge ? 'border-pine ring-1 ring-pine' : 'border-shift-vacation-bd'}`
                    : 'cursor-pointer border-line bg-sand text-ink hover:bg-paper'
              }`}
            >
              <span>{day}</span>
              {holiday ? <span className="text-[8px] leading-none font-semibold text-pine">F</span> : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}
