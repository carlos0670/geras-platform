import { useEffect, useRef, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { CellCode, ScaleBoard, ShiftSwapView } from '../schemas.ts'
import { eachDate, manualCellCodes, monthBounds, scaleEditLayer, todayLisbon, weekdayIndex, type ScaleLayer } from '../rules.ts'
import { formatIsoDate } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { CELL_LABEL, monthLabel, swapLabel, swapTone } from './labels.ts'
import { PrintMasthead, PrintSignatures, ScalePrintStyle } from './print.tsx'
import { acceptSwapFn, confirmSwapFn, editScaleCellFn, loadScaleFn, proposeSwapFn, publishScaleFn, refuseSwapFn } from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Draft = { staffId: string; workDate: string; cellCode: CellCode }

const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const FOOT = ['M', 'T', 'N', 'D', 'G'] as const satisfies readonly CellCode[]
const CAREGIVER_SHIFTS = [
  { id: 'care:M', shift: 'M', label: 'Cuidadores manhã' },
  { id: 'care:T', shift: 'T', label: 'Cuidadores tarde' },
  { id: 'care:N', shift: 'N', label: 'Cuidadores noite' },
] as const

type ScalePerson = ScaleBoard['staff'][number]
type ScaleTab = { id: string; label: string; people: ScalePerson[] }

function scaleTabs(staff: readonly ScalePerson[]): ScaleTab[] {
  const caregivers = staff.filter((person) => person.isCaregiver)
  const tabs: ScaleTab[] = CAREGIVER_SHIFTS.map((item) => ({
    id: item.id,
    label: item.label,
    people: caregivers.filter((person) => person.defaultShift === item.shift),
  }))
  const rotating = caregivers.filter(
    (person) => person.defaultShift !== 'M' && person.defaultShift !== 'T' && person.defaultShift !== 'N',
  )
  if (rotating.length > 0) tabs.push({ id: 'care:rot', label: 'Cuidadores rotativos', people: rotating })

  const groups = new Map<string, ScaleTab>()
  for (const person of staff) {
    if (person.isCaregiver) continue
    const label = person.jobTitle?.trim() || person.roleName || 'Outros'
    const key = label.toLocaleLowerCase('pt')
    const current = groups.get(key)
    if (current) current.people.push(person)
    else groups.set(key, { id: `fn:${key}`, label, people: [person] })
  }
  const functions = [...groups.values()].sort((left, right) => left.label.localeCompare(right.label, 'pt'))
  return [...tabs, ...functions]
}

function peopleIn(tab: ScaleTab | null): ScalePerson[] {
  if (!tab) return []
  const seen = new Set<string>()
  const rows: ScalePerson[] = []
  for (const person of tab.people) {
    if (!person.active) continue
    if (seen.has(person.id)) continue
    seen.add(person.id)
    rows.push(person)
  }
  rows.sort((left, right) => left.fullName.localeCompare(right.fullName, 'pt'))
  return rows
}

function activeFootCodes(
  rows: readonly ScalePerson[],
  days: readonly string[],
  cells: ReadonlyMap<string, ScaleBoard['cells'][number]>,
): CellCode[] {
  if (rows.length === 0) return []
  return FOOT.filter((code) =>
    rows.some((person) => days.some((day) => cells.get(`${person.id}|${day}`)?.cellCode === code)),
  )
}

const CELL_TONE: Record<CellCode, string> = {
  M: 'bg-pine-subtle text-pine',
  T: 'bg-sand text-ink',
  N: 'bg-sand-muted text-ink',
  D: 'bg-pine-subtle text-pine',
  G: 'bg-paper text-ink',
  DSR: 'bg-danger-subtle text-clay',
  DSC: 'bg-sand-muted text-mist',
  FER: 'bg-warn-subtle text-warn',
  AUS: 'bg-danger-subtle text-danger',
}

function currentMonth(): { year: number; month: number } {
  const today = todayLisbon()
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }
}

export function ScalePanel({
  manage,
  confirmSwap,
  editPast,
}: {
  manage: boolean
  confirmSwap: boolean
  editPast: boolean
}) {
  const initial = currentMonth()
  const load = useServerFn(loadScaleFn)
  const edit = useServerFn(editScaleCellFn)
  const publish = useServerFn(publishScaleFn)
  const propose = useServerFn(proposeSwapFn)
  const accept = useServerFn(acceptSwapFn)
  const refuse = useServerFn(refuseSwapFn)
  const confirm = useServerFn(confirmSwapFn)
  const [year, setYear] = useState(initial.year)
  const [month, setMonth] = useState(initial.month)
  const [board, setBoard] = useState<ScaleBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [reason, setReason] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [tabId, setTabId] = useState('care:M')
  const [printOpen, setPrintOpen] = useState(false)
  const [printMode, setPrintMode] = useState<'single' | 'aggregate'>('single')
  const [printTabIds, setPrintTabIds] = useState<string[]>([])
  const [swapOpen, setSwapOpen] = useState(false)
  const [staffId, setStaffId] = useState('')
  const [colleagueId, setColleagueId] = useState('')
  const [workDate, setWorkDate] = useState(`${initial.year}-${String(initial.month).padStart(2, '0')}-01`)
  const tabsStripRef = useRef<HTMLDivElement | null>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)

  function refresh(nextYear: number, nextMonth: number) {
    void load({ data: { year: nextYear, month: nextMonth } }).then((result) => {
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setBoard(result.board)
    })
  }

  useEffect(() => {
    refresh(year, month)
    // O mês inicial carrega uma vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function runSwap(action: () => Promise<{ ok: true; board: ScaleBoard } | { ok: false; message: string }>, success: string) {
    setPending(true)
    setNotice(null)
    void action()
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setBoard(result.board)
        setNotice({ tone: 'success', text: success })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  function commit(next: Draft, motive: string) {
    setPending(true)
    setNotice(null)
    void edit({ data: { year, month, staffId: next.staffId, workDate: next.workDate, cellCode: next.cellCode, reason: motive } })
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setBoard(result.board)
        setDraft(null)
        setReason('')
        setNotice({ tone: 'success', text: 'Turno marcado.' })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const swaps: Array<DataTableColumn<ShiftSwapView>> = [
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    { key: 'de', header: 'De', cell: (row) => row.proposerName },
    { key: 'para', header: 'Com', cell: (row) => row.colleagueName },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={swapTone(row.status)}>{swapLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex justify-end gap-2">
          {manage && row.status === 'proposta' ? (
            <Btn size="sm" tone="neutral" disabled={pending} onClick={() => runSwap(() => accept({ data: { swapId: row.id } }), 'Aceitação registada.')}>
              Registar aceitação
            </Btn>
          ) : null}
          {manage && row.status === 'proposta' ? (
            <Btn size="sm" tone="danger" disabled={pending} onClick={() => runSwap(() => refuse({ data: { swapId: row.id } }), 'Troca recusada.')}>
              Recusar
            </Btn>
          ) : null}
          {confirmSwap && row.status === 'aceite' ? (
            <Btn size="sm" disabled={pending} onClick={() => runSwap(() => confirm({ data: { swapId: row.id } }), 'Troca confirmada.')}>
              Confirmar
            </Btn>
          ) : null}
        </span>
      ),
    },
  ]

  const today = todayLisbon()
  const days = board ? eachDate(monthBounds(year, month).start, monthBounds(year, month).end) : []
  const closed = new Set(board?.closedDates ?? [])
  const cells = new Map((board?.cells ?? []).map((cell) => [`${cell.staffId}|${cell.workDate}`, cell]))
  const tabs = board ? scaleTabs(board.staff) : []
  const activeTab = tabs.find((tab) => tab.id === tabId) ?? tabs[0] ?? null
  const people = peopleIn(activeTab)
  const footCodes = activeFootCodes(people, days, cells)
  const nonEmptyTabs = tabs.filter((tab) => peopleIn(tab).length > 0)
  const aggregateTabs = nonEmptyTabs.filter((tab) => printTabIds.includes(tab.id))

  function syncTabScroll() {
    const el = tabsStripRef.current
    if (!el) {
      setCanScrollLeft(false)
      setCanScrollRight(false)
      return
    }
    setCanScrollLeft(el.scrollLeft > 2)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
  }

  useEffect(() => {
    syncTabScroll()
    const el = tabsStripRef.current
    if (!el) return
    const onScroll = () => syncTabScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncTabScroll()) : null
    observer?.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      observer?.disconnect()
    }
  }, [tabs.length])

  function scrollTabs(direction: -1 | 1) {
    tabsStripRef.current?.scrollBy({ left: direction * 260, behavior: 'smooth' })
  }

  function layerOf(workDate: string): ScaleLayer {
    return scaleEditLayer({
      workDate,
      today,
      retroactiveDays: board?.retroactiveDays ?? 0,
      cycleClosed: closed.has(workDate),
    })
  }

  function choose(staffId: string, workDate: string, cellCode: CellCode) {
    const layer = layerOf(workDate)
    if (layer === 'recent' || layer === 'rectify') {
      setDraft({ staffId, workDate, cellCode })
      setReason('')
      return
    }
    commit({ staffId, workDate, cellCode }, '')
  }

  function openPrintOptions() {
    setPrintTabIds((current) => {
      const valid = current.filter((id) => nonEmptyTabs.some((tab) => tab.id === id))
      return valid.length > 0 ? valid : nonEmptyTabs.map((tab) => tab.id)
    })
    setPrintOpen(true)
  }

  function triggerPrint() {
    setPrintOpen(false)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => window.print())
    })
  }

  const draftName = board?.staff.find((person) => person.id === draft?.staffId)?.fullName ?? ''

  return (
    <div className="mt-6 flex max-w-full flex-col gap-4 print:mt-0 print:gap-0">
      <ScalePrintStyle />
      {notice ? (
        <div data-print-hide>
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3" data-print-hide>
        <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-sand p-1">
          <button
            type="button"
            aria-label="Mês anterior"
            className="inline-flex size-8 items-center justify-center rounded-md text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine"
            onClick={() => {
              const prevMonth = month === 1 ? 12 : month - 1
              const prevYear = month === 1 ? year - 1 : year
              setYear(prevYear)
              setMonth(prevMonth)
              refresh(prevYear, prevMonth)
            }}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Voltar ao mês atual"
            aria-live="polite"
            className="min-w-36 rounded-md px-3 py-1 text-center text-sm font-medium capitalize text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine tabular-nums"
            onClick={() => {
              const now = currentMonth()
              setYear(now.year)
              setMonth(now.month)
              refresh(now.year, now.month)
            }}
          >
            {monthLabel(year, month)}
          </button>
          <button
            type="button"
            aria-label="Mês seguinte"
            className="inline-flex size-8 items-center justify-center rounded-md text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine"
            onClick={() => {
              const nextMonth = month === 12 ? 1 : month + 1
              const nextYear = month === 12 ? year + 1 : year
              setYear(nextYear)
              setMonth(nextMonth)
              refresh(nextYear, nextMonth)
            }}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {board ? <StatusBadge tone={board.status === 'publicado' ? 'brand' : 'neutral'}>{board.status === 'publicado' ? 'Publicado' : 'Rascunho'}</StatusBadge> : null}
          <Btn tone="neutral" onClick={openPrintOptions}>
            Imprimir escala
          </Btn>
          {manage ? (
            <Btn
              tone="neutral"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void publish({ data: { year, month } })
                  .then((result) => {
                    if (!result.ok) {
                      setNotice({ tone: 'danger', text: result.message })
                      return
                    }
                    setBoard(result.board)
                    setNotice({ tone: 'success', text: 'Escala publicada.' })
                  })
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Publicar escala
            </Btn>
          ) : null}
        </div>
      </div>
      {board ? (
        <p className="text-sm text-mist" data-print-hide>
          {monthLabel(year, month)}. A folha que inclui o dia 1 vai de {formatIsoDate(board.periodStart)} a {formatIsoDate(board.periodEnd)}. Um dia já passado pede o motivo. A folha fechada não se altera aqui. Férias e ausências mantêm-se.
        </p>
      ) : (
        <p className="text-mist">A carregar a escala.</p>
      )}
      {board ? (
        <>
          <div className="flex items-center gap-1.5" data-print-hide>
            <button
              type="button"
              aria-label="Funções anteriores"
              disabled={!canScrollLeft}
              onClick={() => scrollTabs(-1)}
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line bg-sand text-ink hover:bg-sand-muted disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <div
              ref={tabsStripRef}
              role="group"
              aria-label="Funções da escala"
              className="scale-tabs-scroller flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1 whitespace-nowrap"
            >
              {tabs.map((tab) => {
                const selected = tab.id === activeTab?.id
                const count = peopleIn(tab).length
                const tone = selected
                  ? 'border-pine bg-pine-subtle text-pine after:absolute after:inset-x-2 after:bottom-0 after:border-b-2 after:border-pine'
                  : 'border-line bg-sand text-ink hover:bg-sand-muted'
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={selected}
                    className={`relative shrink-0 snap-start cursor-pointer rounded-lg border px-3 py-1.5 text-sm font-medium whitespace-nowrap tabular-nums ${tone}`}
                    onClick={(event) => {
                      setTabId(tab.id)
                      event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                    }}
                  >
                    {tab.label} ({count})
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              aria-label="Próximas funções"
              disabled={!canScrollRight}
              onClick={() => scrollTabs(1)}
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line bg-sand text-ink hover:bg-sand-muted disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="rounded-xl border border-line bg-paper p-3 md:p-4 print:border-0 print:bg-transparent print:p-0">
            <div className="scale-a4-sheet mx-auto flex w-full max-w-[297mm] min-h-[160mm] flex-col gap-3 rounded-lg border border-line bg-sand p-4 shadow-sm print:m-0 print:max-w-none print:min-h-0 print:gap-1 print:rounded-none print:border-0 print:p-0 print:shadow-none">
              <PrintMasthead home={board.home ?? null} compact />
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-2 print:border-b-0 print:pb-0">
                <p className="text-sm font-semibold text-pine first-letter:uppercase print:text-xs">
                  {printMode === 'aggregate'
                    ? `${monthLabel(year, month)} — Escala agregada`
                    : activeTab
                      ? `${monthLabel(year, month)} — ${activeTab.label}`
                      : monthLabel(year, month)}
                </p>
                <span className="text-xs text-mist print:hidden" data-print-hide>
                  Folha A4 horizontal · {days.length} dias
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 print:mb-1 print:gap-1" aria-label="Legenda dos códigos da escala">
                {(Object.keys(CELL_LABEL) as CellCode[]).map((code) => (
                  <span
                    key={code}
                    className={`rounded-md border border-line px-2 py-0.5 text-xs print:rounded-sm print:px-1.5 print:py-0 print:text-[7.5px] print:leading-snug ${CELL_TONE[code]}`}
                  >
                    <strong className="font-semibold">{code}</strong> {CELL_LABEL[code]}
                  </span>
                ))}
              </div>
              {people.length === 0 ? (
                <div className={printMode === 'aggregate' ? 'print:hidden' : undefined}>
                  <Notice tone="warn">Sem colaboradores ativos neste turno ou função.</Notice>
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={activeTab ? `Escala ${activeTab.label}` : 'Escala mensal'}
                  className={`max-w-full overflow-x-auto rounded-lg border border-line bg-sand print:overflow-visible print:rounded-none print:border-line ${printMode === 'aggregate' ? 'print:hidden' : ''}`}
                >
                  <table
                    key={activeTab?.id ?? 'escala'}
                    className="w-full min-w-[740px] table-fixed border-separate border-spacing-0 text-xs print:min-w-0"
                  >
                    <thead>
                      <tr className="text-mist">
                        <th className="scale-col-name sticky left-0 z-20 w-36 border-r border-b border-line bg-sand px-2 py-1 text-left font-semibold">Colaborador</th>
                        {days.map((day) => {
                          const dow = weekdayIndex(day)
                          const weekend = dow === 0 || dow === 6
                          return (
                            <th
                              key={day}
                              className={`border-r border-b border-line/60 last:border-r-0 px-0 py-1 text-center text-[10px] leading-tight font-semibold tabular-nums ${weekend ? 'bg-sand-muted text-ink' : ''}`}
                            >
                              <span className="block uppercase">{WEEK[dow]}</span>
                              {Number(day.slice(8, 10))}
                            </th>
                          )
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {people.map((person) => (
                        <tr key={person.id} className="h-8">
                          <th className="scale-col-name sticky left-0 z-10 h-8 w-36 overflow-hidden border-r border-b border-line bg-sand px-2 text-left text-xs font-medium text-ellipsis whitespace-nowrap text-ink">
                            {person.fullName}
                          </th>
                          {days.map((day) => {
                            const cell = cells.get(`${person.id}|${day}`)
                            const code = cell?.cellCode ?? null
                            const layer = layerOf(day)
                            const locked = code === 'FER' || code === 'AUS' || !manage || layer === 'closed' || (layer === 'rectify' && !editPast)
                            const allowed = new Set<string>(manualCellCodes(person.defaultShift))
                            const tone = code ? CELL_TONE[code] : 'bg-sand text-mist'
                            const mark = code === 'FER' || code === 'AUS' ? CELL_LABEL[code] : layer === 'closed' ? 'Folha fechada' : cell?.rectified ? 'Retificado' : undefined
                            return (
                              <td
                                key={day}
                                title={mark}
                                className={`relative h-8 overflow-hidden border-r border-b border-line/60 last:border-r-0 p-0 text-center align-middle text-[10px] xl:text-xs ${tone} ${cell?.rectified ? 'ring-1 ring-warn ring-inset' : ''}`}
                              >
                                {locked ? (
                                  <span className="font-medium tracking-tighter tabular-nums">{code ?? '—'}</span>
                                ) : (
                                  <>
                                    <span className="hidden font-medium tracking-tighter tabular-nums print:inline">{code ?? ''}</span>
                                    <select
                                      aria-label={`${person.fullName}, dia ${Number(day.slice(8, 10))}, ${code ? CELL_LABEL[code] : 'sem turno'}`}
                                      className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent px-0 text-center text-[10px] font-medium tracking-tighter text-current xl:text-xs print:hidden"
                                      value={code ?? ''}
                                      disabled={pending}
                                      onChange={(event) => {
                                        const next = event.target.value as CellCode
                                        if (!next) return
                                        choose(person.id, day, next)
                                      }}
                                    >
                                      {code ? null : <option value="">—</option>}
                                      {code && !allowed.has(code) ? <option value={code}>{code}</option> : null}
                                      {manualCellCodes(person.defaultShift).map((item) => (
                                        <option key={item} value={item}>
                                          {item}
                                        </option>
                                      ))}
                                    </select>
                                  </>
                                )}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                    {footCodes.length > 0 ? (
                      <tfoot>
                        {footCodes.map((code) => (
                          <tr key={code} className="h-8 text-pine">
                            <th className="scale-col-name sticky left-0 z-10 h-8 w-36 border-r border-t border-pine bg-sand px-2 text-left text-xs font-semibold">
                              {CELL_LABEL[code]}
                            </th>
                            {days.map((day) => {
                              const total = people.reduce((count, person) => count + (cells.get(`${person.id}|${day}`)?.cellCode === code ? 1 : 0), 0)
                              return (
                                <td key={day} className="h-8 border-r border-t border-pine border-r-line/60 last:border-r-0 text-center text-[10px] font-semibold tabular-nums xl:text-xs">
                                  {total}
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tfoot>
                    ) : null}
                  </table>
                </div>
              )}
              {printMode === 'aggregate' && aggregateTabs.length > 0 ? (
                <div className="hidden print:flex print:flex-col print:gap-4">
                  {aggregateTabs.map((tab) => {
                    const tabPeople = peopleIn(tab)
                    const tabFoot = activeFootCodes(tabPeople, days, cells)
                    return (
                      <section key={tab.id} className="scale-print-block flex flex-col gap-1">
                        <h3 className="text-xs font-semibold text-pine">
                          {tab.label} ({tabPeople.length})
                        </h3>
                        <table className="w-full table-fixed border-separate border-spacing-0 border border-line text-xs">
                          <thead>
                            <tr className="text-mist">
                              <th className="scale-col-name w-36 border-r border-b border-line bg-sand px-2 py-1 text-left font-semibold">Colaborador</th>
                              {days.map((day) => (
                                <th key={day} className="border-r border-b border-line/60 last:border-r-0 px-0 py-1 text-center text-[10px] leading-tight font-semibold tabular-nums">
                                  <span className="block uppercase">{WEEK[weekdayIndex(day)]}</span>
                                  {Number(day.slice(8, 10))}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {tabPeople.map((person) => (
                              <tr key={person.id} className="h-7">
                                <th className="scale-col-name w-36 overflow-hidden border-r border-b border-line bg-sand px-2 text-left font-medium text-ellipsis whitespace-nowrap text-ink">
                                  {person.fullName}
                                </th>
                                {days.map((day) => {
                                  const cell = cells.get(`${person.id}|${day}`)
                                  const code = cell?.cellCode ?? null
                                  const tone = code ? CELL_TONE[code] : 'bg-sand text-mist'
                                  return (
                                    <td key={day} className={`h-7 border-r border-b border-line/60 last:border-r-0 p-0 text-center align-middle font-medium tracking-tighter tabular-nums ${tone}`}>
                                      {code ?? ''}
                                    </td>
                                  )
                                })}
                              </tr>
                            ))}
                          </tbody>
                          {tabFoot.length > 0 ? (
                            <tfoot>
                              {tabFoot.map((code) => (
                                <tr key={code} className="h-7 text-pine">
                                  <th className="scale-col-name w-36 border-r border-t border-pine bg-sand px-2 text-left font-semibold">{CELL_LABEL[code]}</th>
                                  {days.map((day) => {
                                    const total = tabPeople.reduce(
                                      (count, person) => count + (cells.get(`${person.id}|${day}`)?.cellCode === code ? 1 : 0),
                                      0,
                                    )
                                    return (
                                      <td key={day} className="h-7 border-r border-t border-pine border-r-line/60 last:border-r-0 text-center font-semibold tabular-nums">
                                        {total}
                                      </td>
                                    )
                                  })}
                                </tr>
                              ))}
                            </tfoot>
                          ) : null}
                        </table>
                      </section>
                    )
                  })}
                </div>
              ) : null}
              <PrintSignatures compact />
            </div>
          </div>
        </>
      ) : null}
      {board && board.swaps.length > 0 ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Trocas</h3>
          <DataTable columns={swaps} rows={board.swaps} density="compact" />
        </div>
      ) : null}
      {manage && board ? (
        <div data-print-hide>
          <Btn tone="neutral" onClick={() => setSwapOpen(true)}>
            Propor troca
          </Btn>
        </div>
      ) : null}
      <Sheet open={draft !== null} title="Motivo da alteração" side="right" onClose={() => setDraft(null)}>
        {draft ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (reason.trim().length === 0) {
                setNotice({ tone: 'danger', text: 'indique o motivo' })
                return
              }
              commit(draft, reason)
            }}
          >
            <FormStack>
              <p className="text-sm text-ink">
                {draftName}, {formatIsoDate(draft.workDate)}, {CELL_LABEL[draft.cellCode]}.
              </p>
              <Field label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet open={swapOpen} title="Propor troca" side="right" onClose={() => setSwapOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              setPending(true)
              setNotice(null)
              void propose({ data: { proposerId: staffId, colleagueId, workDate } })
                .then((result) => {
                  if (!result.ok) {
                    setNotice({ tone: 'danger', text: result.message })
                    return
                  }
                  setBoard(result.board)
                  setSwapOpen(false)
                  setNotice({ tone: 'success', text: 'Troca proposta.' })
                })
                .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Colaborador" value={staffId} onChange={(event) => setStaffId(event.target.value)}>
                <option value="">Escolha o colaborador</option>
                {board.staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName}
                  </option>
                ))}
              </SelectField>
              <SelectField label="Colega" value={colleagueId} onChange={(event) => setColleagueId(event.target.value)}>
                <option value="">Escolha o colega</option>
                {board.staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName}
                  </option>
                ))}
              </SelectField>
              <Field label="Data" type="date" value={workDate} onChange={(event) => setWorkDate(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Propor
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet open={printOpen} title="Imprimir escala" side="right" onClose={() => setPrintOpen(false)}>
        <FormStack>
          <p className="text-sm text-mist">
            Escolha se pretende imprimir apenas a aba atual ou agregar várias funções na mesma folha A4 horizontal (quando couber, cada uma com o seu cabeçalho e espaçamento).
          </p>
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-sm text-ink">
              <input
                type="radio"
                name="scalePrintMode"
                checked={printMode === 'single'}
                onChange={() => setPrintMode('single')}
              />
              Apenas a aba atual ({activeTab?.label ?? 'Escala'})
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-sm text-ink">
              <input
                type="radio"
                name="scalePrintMode"
                checked={printMode === 'aggregate'}
                onChange={() => setPrintMode('aggregate')}
              />
              Agregar funções na mesma folha (se couber)
            </label>
          </div>
          {printMode === 'aggregate' ? (
            <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wider text-mist uppercase">Funções a incluir</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="text-xs font-medium text-pine hover:underline"
                    onClick={() => setPrintTabIds(nonEmptyTabs.map((tab) => tab.id))}
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    className="text-xs text-mist hover:underline"
                    onClick={() => setPrintTabIds([])}
                  >
                    Limpar
                  </button>
                </div>
              </div>
              {nonEmptyTabs.length === 0 ? (
                <p className="text-xs text-mist">Sem funções com colaboradores ativos.</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {nonEmptyTabs.map((tab) => {
                    const checked = printTabIds.includes(tab.id)
                    return (
                      <label key={tab.id} className="flex items-center gap-2 text-sm text-ink">
                        <input
                          type="checkbox"
                          checked={checked}
                          className="size-4 rounded border-line"
                          onChange={() =>
                            setPrintTabIds((prev) =>
                              prev.includes(tab.id) ? prev.filter((id) => id !== tab.id) : [...prev, tab.id],
                            )
                          }
                        />
                        <span>
                          {tab.label} ({peopleIn(tab).length})
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}
          <Btn
            type="button"
            disabled={printMode === 'aggregate' && aggregateTabs.length === 0}
            onClick={triggerPrint}
          >
            Imprimir A4
          </Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
