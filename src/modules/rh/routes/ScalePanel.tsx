import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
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
    if (seen.has(person.id)) continue
    seen.add(person.id)
    rows.push(person)
  }
  rows.sort((left, right) => left.fullName.localeCompare(right.fullName, 'pt'))
  return rows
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
  const [swapOpen, setSwapOpen] = useState(false)
  const [staffId, setStaffId] = useState('')
  const [colleagueId, setColleagueId] = useState('')
  const [workDate, setWorkDate] = useState(`${initial.year}-${String(initial.month).padStart(2, '0')}-01`)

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

  const monthValue = `${year}-${String(month).padStart(2, '0')}`
  const today = todayLisbon()
  const days = board ? eachDate(monthBounds(year, month).start, monthBounds(year, month).end) : []
  const closed = new Set(board?.closedDates ?? [])
  const cells = new Map((board?.cells ?? []).map((cell) => [`${cell.staffId}|${cell.workDate}`, cell]))
  const tabs = board ? scaleTabs(board.staff) : []
  const activeTab = tabs.find((tab) => tab.id === tabId) ?? tabs[0] ?? null
  const people = peopleIn(activeTab)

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

  const draftName = board?.staff.find((person) => person.id === draft?.staffId)?.fullName ?? ''

  return (
    <div className="mt-6 flex max-w-full flex-col gap-4">
      <ScalePrintStyle />
      <PrintMasthead home={board?.home ?? null} />
      <p className="hidden text-base font-semibold text-pine capitalize print:block">
        {activeTab ? `${monthLabel(year, month)} — ${activeTab.label}` : monthLabel(year, month)}
      </p>
      {notice ? (
        <div data-print-hide>
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3" data-print-hide>
        <label className="block text-sm text-ink">
          <span className="mb-1.5 block font-medium">Mês</span>
          <input
            type="month"
            className="h-10 rounded-lg border border-line bg-sand px-3 text-ink"
            value={monthValue}
            onChange={(event) => {
              const [nextYear, nextMonth] = event.target.value.split('-').map(Number)
              if (!nextYear || !nextMonth) return
              setYear(nextYear)
              setMonth(nextMonth)
              refresh(nextYear, nextMonth)
            }}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {board ? <StatusBadge tone={board.status === 'publicado' ? 'brand' : 'neutral'}>{board.status === 'publicado' ? 'Publicado' : 'Rascunho'}</StatusBadge> : null}
          <Btn tone="neutral" onClick={() => window.print()}>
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
        <div className="flex flex-wrap gap-1.5" data-print-hide>
          {(Object.keys(CELL_LABEL) as CellCode[]).map((code) => (
            <span key={code} className={`rounded-md px-2 py-1 text-xs ${CELL_TONE[code]}`}>
              {code} {CELL_LABEL[code]}
            </span>
          ))}
        </div>
      ) : null}
      {board ? (
        <>
          <div className="flex flex-wrap gap-2" data-print-hide>
            {tabs.map((tab) => {
              const selected = tab.id === activeTab?.id
              const tone = selected
                ? 'border-pine bg-pine-subtle text-pine font-medium'
                : 'border-line bg-sand text-ink hover:bg-sand-muted'
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`rounded-lg border px-3 py-1.5 text-sm tabular-nums ${tone}`}
                  onClick={() => setTabId(tab.id)}
                >
                  {tab.label} ({peopleIn(tab).length})
                </button>
              )
            })}
          </div>
          <div className="max-w-full overflow-x-auto rounded-xl border border-line bg-sand print:overflow-visible print:border-0">
          <table
            key={activeTab?.id ?? 'escala'}
            className="table-fixed border-separate border-spacing-0 text-xs"
            style={{ width: `max(100%, calc(11rem + ${days.length} * 2.25rem))` }}
          >
            <thead>
              <tr className="text-mist">
                <th className="sticky left-0 z-20 w-44 border-b border-line bg-sand px-2 text-left font-semibold">Colaborador</th>
                {days.map((day) => (
                  <th key={day} className="w-9 border-b border-line px-0 py-1 text-center text-xs leading-none font-semibold tabular-nums">
                    <span className="block uppercase">{WEEK[weekdayIndex(day)]}</span>
                    {Number(day.slice(8, 10))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.id} className="h-9">
                  <th className="sticky left-0 z-10 h-9 w-44 overflow-hidden border-b border-line bg-sand px-2 text-left text-sm font-medium text-ellipsis whitespace-nowrap text-ink">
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
                        className={`relative h-9 w-9 overflow-hidden border-b border-line p-0 text-center align-middle ${tone} ${cell?.rectified ? 'ring-1 ring-warn ring-inset' : ''}`}
                      >
                        {locked ? (
                          <span className="font-medium tabular-nums">{code ?? '—'}</span>
                        ) : (
                          <>
                            <span className="hidden font-medium print:inline">{code ?? ''}</span>
                            <select
                              aria-label={`${person.fullName}, dia ${Number(day.slice(8, 10))}, ${code ? CELL_LABEL[code] : 'sem turno'}`}
                              className="absolute inset-0 h-full w-full bg-transparent text-center text-xs font-medium text-current print:hidden"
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
            <tfoot>
              {FOOT.map((code) => (
                <tr key={code} className="h-9 text-pine">
                  <th className="sticky left-0 z-10 h-9 w-44 border-t border-pine bg-sand px-2 text-left font-semibold">
                    {CELL_LABEL[code]}
                  </th>
                  {days.map((day) => {
                    const total = people.reduce((count, person) => count + (cells.get(`${person.id}|${day}`)?.cellCode === code ? 1 : 0), 0)
                    return (
                      <td key={day} className="h-9 border-t border-pine text-center font-semibold tabular-nums">
                        {total}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tfoot>
          </table>
          </div>
        </>
      ) : null}
      <PrintSignatures />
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
    </div>
  )
}
