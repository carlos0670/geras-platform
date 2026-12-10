import { useEffect, useRef, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge, type StatusTone } from '../../../ui/StatusBadge.tsx'
import type { DirectoryPerson, GateBoard, GateLine, PersonKind, WaitingVisit } from '../schemas.ts'
import { todayLisbon } from '../rules.ts'
import { formatPtDateTime, formatPtTime, lisbonDayFromIso, longDayPt, shiftIsoDate } from './display-units.ts'
import { FormStack } from './fields.tsx'
import { kindLabel, personLabel } from './labels.ts'
import { closeGateFn, loadGateFn, openResidentGateFn, openStaffGateFn, openVisitGateFn } from './rececao-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }
type Lens = 'todos' | 'colaboradores' | 'utentes' | 'visitas'
type GateResult = { ok: true; board: GateBoard } | { ok: false; message: string }
type Suggestion = {
  key: string
  title: string
  meta: string
  action: string
  op: 'open-staff' | 'open-resident' | 'open-visit' | 'close'
  targetId: string
}
type OutPerson = {
  passId: string
  name: string
  kind: 'Utente' | 'Colaborador'
  time: string
  tone: 'danger' | 'warn'
  place: string | null
}

const LENSES: Array<{ id: Lens; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'colaboradores', label: 'Colaboradores' },
  { id: 'utentes', label: 'Utentes' },
  { id: 'visitas', label: 'Visitas' },
]

function plain(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function humanPlace(detail: string): string | null {
  if (!detail || detail === 'Sem quarto' || detail === 'Quarto') return null
  if (/[0-9a-f]{8}-[0-9a-f]{4}/i.test(detail)) return null
  return detail
}

function matchesLens(kind: PersonKind, lens: Lens): boolean {
  if (lens === 'todos') return true
  if (lens === 'colaboradores') return kind === 'staff'
  if (lens === 'utentes') return kind === 'resident'
  return kind === 'family' || kind === 'visitor'
}

function onSheet(pass: GateLine, day: string, today: string): boolean {
  if (pass.passDay === day) return true
  return day === today && pass.personKind === 'resident' && pass.closedAt === null
}

function peopleOut(passes: GateLine[], residents: DirectoryPerson[], day: string, today: string): OutPerson[] {
  const places = new Map(residents.map((person) => [person.id, humanPlace(person.detail)]))
  const residentsOut = passes
    .filter((pass) => pass.personKind === 'resident' && pass.closedAt === null)
    .map((pass) => ({
      passId: pass.id,
      name: pass.personName,
      kind: 'Utente' as const,
      time: formatPtTime(pass.openedAt),
      tone: 'danger' as const,
      place: pass.personId ? (places.get(pass.personId) ?? null) : null,
    }))
  if (day !== today) return residentsOut

  const inside = new Set(
    passes.filter((pass) => pass.personKind === 'staff' && pass.personId && pass.closedAt === null).map((pass) => pass.personId as string),
  )
  const latest = new Map<string, GateLine>()
  for (const pass of passes) {
    if (pass.personKind !== 'staff' || !pass.personId || !pass.closedAt || pass.passDay !== today) continue
    if (inside.has(pass.personId)) continue
    const prev = latest.get(pass.personId)
    if (!prev || (prev.closedAt ?? '') < pass.closedAt) latest.set(pass.personId, pass)
  }
  const staffOut = [...latest.values()].map((pass) => ({
    passId: pass.id,
    name: pass.personName,
    kind: 'Colaborador' as const,
    time: formatPtTime(pass.closedAt ?? pass.openedAt),
    tone: 'warn' as const,
    place: null,
  }))
  return [...residentsOut, ...staffOut]
}

function stateOf(pass: GateLine, out: boolean): { label: string; tone: StatusTone } {
  if (pass.personKind === 'resident') {
    return pass.closedAt ? { label: 'Voltou', tone: 'success' } : { label: 'Fora', tone: 'danger' }
  }
  if (pass.personKind === 'staff') {
    if (!pass.closedAt) return { label: 'Dentro', tone: 'brand' }
    return out ? { label: 'Fora', tone: 'warn' } : { label: 'Saiu', tone: 'neutral' }
  }
  return pass.closedAt ? { label: 'Saiu', tone: 'neutral' } : { label: 'No lar', tone: 'brand' }
}

function nameClass(tone: 'danger' | 'warn' | null): string {
  if (tone === 'danger') return 'rounded-lg bg-danger-subtle px-2 py-0.5 font-medium text-danger'
  if (tone === 'warn') return 'rounded-lg bg-warn-subtle px-2 py-0.5 font-medium text-warn'
  return 'font-medium'
}

function suggestionsFor(board: GateBoard, lens: Lens, query: string): Suggestion[] {
  const needle = plain(query)
  if (!needle) return []
  const items: Suggestion[] = []
  const openResident = new Map(
    board.passes
      .filter((pass) => pass.personKind === 'resident' && pass.personId && pass.closedAt === null)
      .map((pass) => [pass.personId as string, pass.id]),
  )

  if (lens === 'todos' || lens === 'colaboradores') {
    for (const person of board.staff) {
      if (!plain(person.name).includes(needle)) continue
      const openId = board.passes.find((pass) => pass.personKind === 'staff' && pass.personId === person.id && pass.closedAt === null)?.id
      items.push(
        openId
          ? { key: `sair-${person.id}`, title: person.name, meta: 'Colaborador', action: 'Sair', op: 'close', targetId: openId }
          : { key: `entrar-${person.id}`, title: person.name, meta: 'Colaborador', action: 'Entrar', op: 'open-staff', targetId: person.id },
      )
    }
  }

  if (lens === 'todos' || lens === 'utentes') {
    for (const person of board.residents) {
      const place = humanPlace(person.detail)
      const haystack = place ? `${person.name} ${place}` : person.name
      if (!plain(haystack).includes(needle)) continue
      const openId = openResident.get(person.id)
      items.push({
        key: openId ? `voltou-${person.id}` : `saiu-${person.id}`,
        title: person.name,
        meta: place ? `Utente · ${place}` : 'Utente',
        action: openId ? 'Voltou' : 'Saiu',
        op: openId ? 'close' : 'open-resident',
        targetId: openId ?? person.id,
      })
    }
  }

  if (lens === 'todos' || lens === 'visitas') {
    for (const visit of board.waiting) {
      if (!plain(`${visit.visitorName} ${visit.residentName}`).includes(needle)) continue
      const leaving = visit.kind === 'saida'
      items.push({
        key: `visita-${visit.id}`,
        title: leaving ? visit.residentName : visit.visitorName,
        meta: leaving ? `${kindLabel(visit.kind)} · ${visit.visitorName}` : `${kindLabel(visit.kind)} · ${visit.residentName}`,
        action: leaving ? 'Saiu' : 'Entrar',
        op: 'open-visit',
        targetId: visit.id,
      })
    }
    for (const pass of board.passes) {
      if (pass.closedAt || (pass.personKind !== 'family' && pass.personKind !== 'visitor')) continue
      if (!plain(pass.personName).includes(needle)) continue
      items.push({
        key: `fechar-${pass.id}`,
        title: pass.personName,
        meta: personLabel(pass.personKind),
        action: 'Sair',
        op: 'close',
        targetId: pass.id,
      })
    }
  }

  return items
    .sort((left, right) => {
      const leftStart = plain(left.title).startsWith(needle) ? 0 : 1
      const rightStart = plain(right.title).startsWith(needle) ? 0 : 1
      if (leftStart !== rightStart) return leftStart - rightStart
      return left.title.localeCompare(right.title, 'pt')
    })
    .slice(0, 6)
}

function plannedExits(waiting: WaitingVisit[], day: string): WaitingVisit[] {
  return waiting.filter((visit) => visit.kind === 'saida' && lisbonDayFromIso(visit.scheduledAt) === day)
}

export function PortariaPanel() {
  const today = todayLisbon()
  const load = useServerFn(loadGateFn)
  const openStaff = useServerFn(openStaffGateFn)
  const openResident = useServerFn(openResidentGateFn)
  const openVisit = useServerFn(openVisitGateFn)
  const closePass = useServerFn(closeGateFn)
  const [day, setDay] = useState(today)
  const [board, setBoard] = useState<GateBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [lens, setLens] = useState<Lens>('todos')
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    let active = true
    void load({ data: { day } }).then((result) => {
      if (!active) return
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setBoard(result.board)
    })
    return () => {
      active = false
    }
  }, [day, load])

  function goTo(next: string) {
    setQuery('')
    setSuggestOpen(false)
    setFocusId(null)
    setDay(next)
  }

  function commit(op: Suggestion['op'], targetId: string, success: string) {
    if (busy.current) return
    busy.current = true
    setPending(true)
    setNotice(null)
    const noteText = note.trim()
    const apply = (result: GateResult) => {
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setQuery('')
      setNote('')
      setSuggestOpen(false)
      setFocusId(null)
      setNotice({ tone: 'success', text: success })
      if (result.board.day === day) {
        setBoard(result.board)
        return
      }
      void load({ data: { day } }).then((next) => {
        if (next.ok) setBoard(next.board)
      })
    }
    const finish = () => {
      busy.current = false
      setPending(false)
    }
    if (op === 'close') {
      void closePass({ data: { passId: targetId } }).then(apply).finally(finish)
      return
    }
    if (op === 'open-staff') {
      void openStaff({ data: { staffId: targetId, note: noteText } }).then(apply).finally(finish)
      return
    }
    if (op === 'open-resident') {
      void openResident({ data: { residentId: targetId, note: noteText } }).then(apply).finally(finish)
      return
    }
    void openVisit({ data: { visitId: targetId, note: noteText } }).then(apply).finally(finish)
  }

  const ready = board !== null && board.day === day
  const outs = board ? peopleOut(board.passes, board.residents, day, today) : []
  const outById = new Map(outs.map((person) => [person.passId, person]))
  const planned = board ? plannedExits(board.waiting, day) : []
  const suggestions = board && day === today ? suggestionsFor(board, lens, query) : []
  const rows = board
    ? board.passes
        .filter((pass) => onSheet(pass, day, today) && matchesLens(pass.personKind, lens))
        .slice()
        .sort((left, right) => {
          const leftOut = outById.has(left.id) ? 0 : 1
          const rightOut = outById.has(right.id) ? 0 : 1
          if (leftOut !== rightOut) return leftOut - rightOut
          return left.openedAt < right.openedAt ? 1 : -1
        })
    : []
  const focused = board && focusId ? (board.passes.find((pass) => pass.id === focusId) ?? null) : null
  const focusedOut = focused ? outById.get(focused.id) : undefined

  const columns: Array<DataTableColumn<GateLine>> = [
    {
      key: 'nome',
      header: 'Nome',
      cell: (row) => {
        const mark = outById.get(row.id)
        const place = row.personKind === 'resident' && row.personId ? humanPlace(board?.residents.find((person) => person.id === row.personId)?.detail ?? '') : null
        return (
          <span className="flex flex-col">
            <span className={nameClass(mark?.tone ?? null)}>{row.personName}</span>
            {place ? <span className="text-mist">{place}</span> : null}
            {row.note ? <span className="text-mist">{row.note}</span> : null}
          </span>
        )
      },
    },
    { key: 'tipo', header: 'Tipo', cell: (row) => personLabel(row.personKind) },
    {
      key: 'abertura',
      header: 'Abertura',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{formatPtDateTime(row.openedAt)}</span>,
    },
    {
      key: 'fecho',
      header: 'Fecho',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{row.closedAt ? formatPtDateTime(row.closedAt) : '—'}</span>,
    },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => {
        const mark = outById.get(row.id)
        const state = stateOf(row, Boolean(mark))
        return (
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
            {mark ? <span className="tabular-nums">saiu às {mark.time}</span> : null}
          </span>
        )
      },
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        row.closedAt || day !== today ? null : (
          <Btn size="sm" tone="neutral" disabled={pending} onClick={() => commit('close', row.id, 'Passagem fechada.')}>
            {row.personKind === 'resident' ? 'Voltou' : 'Fechar'}
          </Btn>
        ),
    },
  ]

  const alertTone = outs.some((person) => person.tone === 'danger') ? 'danger' : 'warn'

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Btn size="sm" tone="neutral" aria-label="Dia anterior" onClick={() => goTo(shiftIsoDate(day, -1))}>
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Btn>
        <p className="min-w-52 text-center text-sm font-medium" aria-live="polite">
          {longDayPt(day)}
        </p>
        <Btn size="sm" tone="neutral" aria-label="Dia seguinte" onClick={() => goTo(shiftIsoDate(day, 1))}>
          <ChevronRight className="size-4" aria-hidden="true" />
        </Btn>
        <input
          type="date"
          value={day}
          aria-label="Escolher data"
          className="h-8 rounded-lg border border-line bg-sand px-2 text-sm text-ink"
          onChange={(event) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) goTo(event.target.value)
          }}
        />
        {day !== today ? (
          <Btn size="sm" tone="neutral" onClick={() => goTo(today)}>
            Hoje
          </Btn>
        ) : null}
      </div>
      <div role="group" aria-label="Filtrar a folha" className="flex flex-wrap gap-2">
        {LENSES.map((item) => (
          <Btn key={item.id} size="sm" tone={lens === item.id ? 'primary' : 'neutral'} aria-pressed={lens === item.id} onClick={() => setLens(item.id)}>
            {item.label}
          </Btn>
        ))}
      </div>
      {outs.length > 0 ? (
        <Notice tone={alertTone}>
          <p className="font-medium">Fora agora</p>
          <p>{outs.length === 1 ? 'Há uma pessoa fora.' : `Há ${outs.length} pessoas fora.`}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {outs.map((person) => (
              <li key={person.passId}>
                <button type="button" className="rounded-lg font-medium" onClick={() => setFocusId(person.passId)}>
                  {person.name}
                </button>
                {person.place ? <span> · {person.place}</span> : null}
                <span>
                  {' '}
                  · {person.kind} · saiu às <span className="tabular-nums">{person.time}</span>
                </span>
                <span className="ml-2">
                  <StatusBadge tone={person.tone}>Fora</StatusBadge>
                </span>
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {planned.length > 0 && lens !== 'colaboradores' ? (
        <Notice tone="warn">
          <p className="font-medium">{planned.length === 1 ? 'Saída prevista' : `${planned.length} saídas previstas`}</p>
          <ul className="mt-2 flex flex-col gap-1">
            {planned.map((visit) => (
              <li key={visit.id}>
                {visit.residentName}
                <span> · {visit.visitorName} · </span>
                <span className="tabular-nums">às {formatPtTime(visit.scheduledAt)}</span>
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {day === today && ready && board ? (
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="relative">
            <Field
              id="portaria-pesquisa"
              label="Pesquisar"
              size="sm"
              value={query}
              placeholder="Nome"
              autoComplete="off"
              role="combobox"
              aria-expanded={suggestOpen && suggestions.length > 0}
              aria-controls="portaria-sugestoes"
              aria-autocomplete="list"
              onChange={(event) => {
                setQuery(event.target.value)
                setSuggestOpen(true)
              }}
              onFocus={() => setSuggestOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setSuggestOpen(false)
                if (event.key === 'Enter' && suggestions.length === 1) {
                  event.preventDefault()
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return
                  const match = suggestions[0]
                  if (match) commit(match.op, match.targetId, match.op === 'close' ? 'Passagem fechada.' : 'Passagem aberta.')
                }
              }}
            />
            {suggestOpen && query.trim() && suggestions.length === 0 ? <p className="mt-1 text-sm text-mist">Sem correspondência.</p> : null}
            {suggestOpen && suggestions.length > 0 ? (
              <ul id="portaria-sugestoes" role="listbox" className="absolute top-full z-30 mt-1 w-full overflow-hidden rounded-lg border border-line bg-sand">
                {suggestions.map((item) => (
                  <li key={item.key} role="presentation">
                    <button
                      type="button"
                      role="option"
                      className="w-full px-3 py-2 text-left text-sm hover:bg-sand-muted"
                      disabled={pending}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => commit(item.op, item.targetId, item.op === 'close' ? 'Passagem fechada.' : 'Passagem aberta.')}
                    >
                      <span className="font-medium">{item.title}</span>
                      <span className="text-mist">
                        {' '}
                        · {item.meta} · {item.action}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <Field label="Observação" size="sm" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </div>
      ) : null}
      {day !== today ? <p className="text-sm text-mist">Para abrir ou fechar pelo nome, volte a hoje.</p> : null}
      {ready ? <DataTable columns={columns} rows={rows} density="compact" /> : <p className="text-mist">A carregar a portaria.</p>}
      <Sheet open={focusedOut !== undefined && focused !== null} title="Fora agora" side="right" onClose={() => setFocusId(null)}>
        {focused && focusedOut ? (
          <FormStack>
            <p className="text-base font-medium">{focused.personName}</p>
            {focusedOut.place ? <p className="text-sm text-mist">{focusedOut.place}</p> : null}
            <p className="text-sm">
              Saiu às <span className="tabular-nums">{focusedOut.time}</span>
            </p>
            <Notice tone={focusedOut.tone}>{focused.personKind === 'resident' ? 'Ainda não voltou.' : 'Já saiu e não voltou a entrar.'}</Notice>
            {focused.personKind === 'resident' && focused.closedAt === null ? (
              <Btn disabled={pending} onClick={() => commit('close', focused.id, 'Passagem fechada.')}>
                Voltou
              </Btn>
            ) : null}
            {focused.personKind === 'staff' && focused.personId && day === today ? (
              <Btn disabled={pending} onClick={() => commit('open-staff', focused.personId as string, 'Passagem aberta.')}>
                Entrar
              </Btn>
            ) : null}
          </FormStack>
        ) : null}
      </Sheet>
    </div>
  )
}
