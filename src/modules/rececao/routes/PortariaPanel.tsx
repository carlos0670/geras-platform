import { useEffect, useRef, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { ChevronLeft, ChevronRight, Maximize, Minimize } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge, type StatusTone } from '../../../ui/StatusBadge.tsx'
import type { DirectoryPerson, GateBoard, GateLine, GateStaffMember, ScheduleShiftCode, WaitingVisit } from '../schemas.ts'
import { currentLisbonTime, todayLisbon } from '../rules.ts'
import { formatPtDateTime, formatPtTime, lisbonDayFromIso, longDayPt, shiftIsoDate } from './display-units.ts'
import { FormStack } from '../../../ui/fields.tsx'
import { kindLabel, personLabel, scheduleLabel, scheduleShiftGroup } from './labels.ts'
import { closeGateFn, loadGateFn, openResidentGateFn, openStaffGateFn, openVisitGateFn } from './rececao-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }
type ShiftFilter = 'todos' | 'M' | 'T' | 'N' | 'DG'
type GateDensity = 'compact' | 'comfortable' | 'large'
const GATE_DENSITIES: Array<{ id: GateDensity; label: string; pad: number }> = [
  { id: 'compact', label: 'Compacta', pad: 6 },
  { id: 'comfortable', label: 'Confortável', pad: 14 },
  { id: 'large', label: 'Grande / tátil', pad: 20 },
]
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
type StaffBoardRow = {
  id: string
  staffId: string | null
  name: string
  roleLabel: string
  scheduleCode: ScheduleShiftCode | null
  scheduledToWork: boolean
  offScheduleEntry: boolean
  pass: GateLine | null
  openPass: GateLine | null
  isOut: boolean
}

const SHIFT_FILTERS: Array<{ id: ShiftFilter; label: string }> = [
  { id: 'todos', label: 'Todos os turnos' },
  { id: 'M', label: 'Manhã' },
  { id: 'T', label: 'Tarde' },
  { id: 'N', label: 'Noite' },
  { id: 'DG', label: 'Dia / Geral' },
]

function plain(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function humanPlace(detail: string): string | null {
  if (!detail || detail === 'Sem quarto' || detail === 'Quarto') return null
  if (/[0-9a-f]{8}-[0-9a-f]{4}/i.test(detail)) return null
  return detail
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

function shiftTone(code: ScheduleShiftCode | null): StatusTone {
  if (code === 'M') return 'success'
  if (code === 'T') return 'warn'
  if (code === 'N' || code === 'D' || code === 'G') return 'brand'
  return 'neutral'
}

function shiftOrder(code: ScheduleShiftCode | null): number {
  if (code === 'M') return 0
  if (code === 'D') return 1
  if (code === 'G') return 2
  if (code === 'T') return 3
  if (code === 'N') return 4
  return 5
}

function nameClass(tone: 'danger' | 'warn' | null): string {
  if (tone === 'danger') return 'rounded-lg bg-danger-subtle px-2 py-0.5 font-medium text-danger'
  if (tone === 'warn') return 'rounded-lg bg-warn-subtle px-2 py-0.5 font-medium text-warn'
  return 'font-medium'
}

function sortSuggestions(needle: string, items: Suggestion[]): Suggestion[] {
  return items
    .sort((left, right) => {
      const leftStart = plain(left.title).startsWith(needle) ? 0 : 1
      const rightStart = plain(right.title).startsWith(needle) ? 0 : 1
      if (leftStart !== rightStart) return leftStart - rightStart
      return left.title.localeCompare(right.title, 'pt')
    })
    .slice(0, 6)
}

function staffSuggestionsFor(board: GateBoard, query: string): Suggestion[] {
  const needle = plain(query)
  if (!needle) return []
  const items: Suggestion[] = []
  for (const person of board.staff) {
    if (!plain(`${person.name} ${person.roleLabel} ${person.detail}`).includes(needle)) continue
    const openId = board.passes.find((pass) => pass.personKind === 'staff' && pass.personId === person.id && pass.closedAt === null)?.id
    const shiftText = person.scheduledToWork
      ? `${person.roleLabel} · ${scheduleLabel(person.scheduleCode)}`
      : `${person.roleLabel} · Fora da escala (${scheduleLabel(person.scheduleCode)})`
    items.push(
      openId
        ? { key: `sair-${person.id}`, title: person.name, meta: shiftText, action: 'Sair', op: 'close', targetId: openId }
        : { key: `entrar-${person.id}`, title: person.name, meta: shiftText, action: 'Entrar', op: 'open-staff', targetId: person.id },
    )
  }
  return sortSuggestions(needle, items)
}

function residentSuggestionsFor(board: GateBoard, query: string): Suggestion[] {
  const needle = plain(query)
  if (!needle) return []
  const openResident = new Map(
    board.passes
      .filter((pass) => pass.personKind === 'resident' && pass.personId && pass.closedAt === null)
      .map((pass) => [pass.personId as string, pass.id]),
  )
  const items: Suggestion[] = []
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
  return sortSuggestions(needle, items)
}

function visitSuggestionsFor(board: GateBoard, query: string): Suggestion[] {
  const needle = plain(query)
  if (!needle) return []
  const items: Suggestion[] = []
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
  return sortSuggestions(needle, items)
}

function buildStaffRows(board: GateBoard, day: string, today: string, outById: Map<string, OutPerson>): StaffBoardRow[] {
  const passesForDay = board.passes.filter((pass) => pass.personKind === 'staff' && onSheet(pass, day, today))
  const byStaff = new Map<string, GateLine[]>()
  const orphans: GateLine[] = []
  for (const pass of passesForDay) {
    if (!pass.personId) {
      orphans.push(pass)
      continue
    }
    const list = byStaff.get(pass.personId) ?? []
    list.push(pass)
    byStaff.set(pass.personId, list)
  }

  const rows: StaffBoardRow[] = []
  const seenStaff = new Set<string>()
  for (const member of board.staff) {
    const memberPasses = (byStaff.get(member.id) ?? []).slice().sort((left, right) => (left.openedAt < right.openedAt ? 1 : -1))
    if (!member.scheduledToWork && memberPasses.length === 0) continue
    seenStaff.add(member.id)
    const openPass = memberPasses.find((pass) => pass.closedAt === null) ?? null
    const displayPass = openPass ?? memberPasses[0] ?? null
    const offScheduleEntry = !member.scheduledToWork && memberPasses.length > 0
    rows.push({
      id: member.id,
      staffId: member.id,
      name: member.name,
      roleLabel: member.roleLabel,
      scheduleCode: member.scheduleCode,
      scheduledToWork: member.scheduledToWork,
      offScheduleEntry,
      pass: displayPass,
      openPass,
      isOut: displayPass ? outById.has(displayPass.id) : false,
    })
  }

  for (const [staffId, memberPasses] of byStaff.entries()) {
    if (seenStaff.has(staffId)) continue
    const sorted = memberPasses.slice().sort((left, right) => (left.openedAt < right.openedAt ? 1 : -1))
    const openPass = sorted.find((pass) => pass.closedAt === null) ?? null
    const displayPass = openPass ?? sorted[0] ?? null
    if (!displayPass) continue
    rows.push({
      id: staffId,
      staffId,
      name: displayPass.personName,
      roleLabel: 'Colaborador',
      scheduleCode: null,
      scheduledToWork: false,
      offScheduleEntry: true,
      pass: displayPass,
      openPass,
      isOut: outById.has(displayPass.id),
    })
  }

  for (const pass of orphans) {
    rows.push({
      id: pass.id,
      staffId: null,
      name: pass.personName,
      roleLabel: 'Colaborador',
      scheduleCode: null,
      scheduledToWork: false,
      offScheduleEntry: true,
      pass,
      openPass: pass.closedAt === null ? pass : null,
      isOut: outById.has(pass.id),
    })
  }

  return rows.sort((left, right) => {
    const rank = (row: StaffBoardRow) => {
      if (row.offScheduleEntry && row.openPass) return 0
      if (row.openPass) return 1
      if (!row.pass) return 2
      if (row.isOut) return 3
      return 4
    }
    const rLeft = rank(left)
    const rRight = rank(right)
    if (rLeft !== rRight) return rLeft - rRight
    const sLeft = shiftOrder(left.scheduleCode)
    const sRight = shiftOrder(right.scheduleCode)
    if (sLeft !== sRight) return sLeft - sRight
    return left.name.localeCompare(right.name, 'pt')
  })
}

function plannedExits(waiting: WaitingVisit[], day: string): WaitingVisit[] {
  return waiting.filter((visit) => visit.kind === 'saida' && lisbonDayFromIso(visit.scheduledAt) === day)
}

function plannedArrivals(waiting: WaitingVisit[], day: string): WaitingVisit[] {
  return waiting.filter((visit) => visit.kind !== 'saida' && lisbonDayFromIso(visit.scheduledAt) === day)
}

function SectionSearch({
  inputId,
  listboxId,
  label,
  placeholder,
  query,
  note,
  open,
  pending,
  suggestions,
  onQueryChange,
  onNoteChange,
  onFocus,
  onClose,
  onCommit,
}: {
  inputId: string
  listboxId: string
  label: string
  placeholder: string
  query: string
  note: string
  open: boolean
  pending: boolean
  suggestions: Suggestion[]
  onQueryChange: (value: string) => void
  onNoteChange: (value: string) => void
  onFocus: () => void
  onClose: () => void
  onCommit: (item: Suggestion) => void
}) {
  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="relative">
        <Field
          id={inputId}
          label={label}
          size="sm"
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listboxId}
          aria-autocomplete="list"
          onChange={(event) => onQueryChange(event.target.value)}
          onFocus={onFocus}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose()
            if (event.key === 'Enter' && suggestions.length === 1) {
              event.preventDefault()
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              const match = suggestions[0]
              if (match) onCommit(match)
            }
          }}
        />
        {open && query.trim() && suggestions.length === 0 ? <p className="mt-1 text-sm text-mist">Sem correspondência.</p> : null}
        {open && suggestions.length > 0 ? (
          <ul id={listboxId} role="listbox" className="absolute top-full z-30 mt-1 w-full overflow-hidden rounded-lg border border-line bg-sand">
            {suggestions.map((item) => (
              <li key={item.key} role="presentation">
                <button
                  type="button"
                  role="option"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-sand-muted"
                  disabled={pending}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onCommit(item)}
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
      <Field label="Observação" size="sm" value={note} maxLength={300} onChange={(event) => onNoteChange(event.target.value)} />
    </div>
  )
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
  const [shiftFilter, setShiftFilter] = useState<ShiftFilter>('todos')
  const [staffQuery, setStaffQuery] = useState('')
  const [staffNote, setStaffNote] = useState('')
  const [staffTime, setStaffTime] = useState(() => currentLisbonTime())
  const [staffTimeEdited, setStaffTimeEdited] = useState(false)
  const [staffManualReason, setStaffManualReason] = useState('')
  const [staffSuggestOpen, setStaffSuggestOpen] = useState(false)
  const [residentQuery, setResidentQuery] = useState('')
  const [residentNote, setResidentNote] = useState('')
  const [residentSuggestOpen, setResidentSuggestOpen] = useState(false)
  const [visitQuery, setVisitQuery] = useState('')
  const [visitNote, setVisitNote] = useState('')
  const [visitSuggestOpen, setVisitSuggestOpen] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [density, setDensity] = useState<GateDensity>('comfortable')
  const [rowPad, setRowPad] = useState(14)
  const busy = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)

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

  useEffect(() => {
    const savedDensity = window.localStorage.getItem('geras.portaria.density')
    const savedPad = Number(window.localStorage.getItem('geras.portaria.rowPad'))
    if (savedDensity === 'compact' || savedDensity === 'comfortable' || savedDensity === 'large') setDensity(savedDensity)
    if (savedPad >= 2 && savedPad <= 28) setRowPad(savedPad)
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setFullscreen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false)
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  async function toggleFullscreen() {
    if (fullscreen) {
      setFullscreen(false)
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined)
      return
    }
    setFullscreen(true)
    // Ecrã cheio real quando o navegador permite; senão fica a camada fixa.
    await panelRef.current?.requestFullscreen?.().catch(() => undefined)
  }

  function chooseDensity(next: GateDensity) {
    setDensity(next)
    const pad = GATE_DENSITIES.find((item) => item.id === next)?.pad ?? 14
    setRowPad(pad)
    window.localStorage.setItem('geras.portaria.density', next)
    window.localStorage.setItem('geras.portaria.rowPad', String(pad))
  }

  function resetStaffTime() {
    setStaffTime(currentLisbonTime())
    setStaffTimeEdited(false)
    setStaffManualReason('')
  }

  function goTo(next: string) {
    setStaffQuery('')
    resetStaffTime()
    setResidentQuery('')
    setVisitQuery('')
    setStaffSuggestOpen(false)
    setResidentSuggestOpen(false)
    setVisitSuggestOpen(false)
    setFocusId(null)
    setDay(next)
  }

  function commit(
    op: Suggestion['op'],
    targetId: string,
    success: string,
    rawNote = '',
    manualOverride?: { time?: string; reason?: string },
  ) {
    if (busy.current) return
    const manualTime = manualOverride?.time?.trim() || undefined
    const manualReason = manualOverride?.reason?.trim() || undefined
    if (manualTime && !manualReason) {
      setNotice({ tone: 'danger', text: 'Indique a justificação para a hora manual.' })
      return
    }
    busy.current = true
    setPending(true)
    setNotice(null)
    const noteText = rawNote.trim()
    const apply = (result: GateResult) => {
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setStaffQuery('')
      setStaffNote('')
      resetStaffTime()
      setResidentQuery('')
      setResidentNote('')
      setVisitQuery('')
      setVisitNote('')
      setStaffSuggestOpen(false)
      setResidentSuggestOpen(false)
      setVisitSuggestOpen(false)
      setFocusId(null)
      setNotice(
        result.board.warning
          ? { tone: 'warn', text: result.board.warning }
          : { tone: 'success', text: success },
      )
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
      void closePass({
        data: {
          passId: targetId,
          ...(manualTime ? { manualTime, manualReason } : {}),
        },
      }).then(apply).finally(finish)
      return
    }
    if (op === 'open-staff') {
      void openStaff({
        data: {
          staffId: targetId,
          note: noteText,
          ...(manualTime ? { manualTime, manualReason } : {}),
        },
      }).then(apply).finally(finish)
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
  const arrivals = board ? plannedArrivals(board.waiting, day) : []

  const allStaffRows = board ? buildStaffRows(board, day, today, outById) : []
  const staffRows =
    shiftFilter === 'todos'
      ? allStaffRows
      : allStaffRows.filter((row) => scheduleShiftGroup(row.scheduleCode) === shiftFilter || row.offScheduleEntry)
  const scheduledCount = allStaffRows.filter((row) => row.scheduledToWork).length
  const insideStaffCount = allStaffRows.filter((row) => row.openPass !== null).length
  const offScheduleCount = allStaffRows.filter((row) => row.offScheduleEntry).length

  const residentRows = board
    ? board.passes
        .filter((pass) => pass.personKind === 'resident' && onSheet(pass, day, today))
        .slice()
        .sort((left, right) => {
          const leftOut = outById.has(left.id) ? 0 : 1
          const rightOut = outById.has(right.id) ? 0 : 1
          if (leftOut !== rightOut) return leftOut - rightOut
          return left.openedAt < right.openedAt ? 1 : -1
        })
    : []
  const residentsOutCount = residentRows.filter((pass) => pass.closedAt === null).length

  const visitRows = board
    ? board.passes
        .filter((pass) => (pass.personKind === 'family' || pass.personKind === 'visitor') && onSheet(pass, day, today))
        .slice()
        .sort((left, right) => {
          const leftOpen = left.closedAt === null ? 0 : 1
          const rightOpen = right.closedAt === null ? 0 : 1
          if (leftOpen !== rightOpen) return leftOpen - rightOpen
          return left.openedAt < right.openedAt ? 1 : -1
        })
    : []
  const visitsInsideCount = visitRows.filter((pass) => pass.closedAt === null).length

  const staffSuggestions = board && day === today ? staffSuggestionsFor(board, staffQuery) : []
  const residentSuggestions = board && day === today ? residentSuggestionsFor(board, residentQuery) : []
  const visitSuggestions = board && day === today ? visitSuggestionsFor(board, visitQuery) : []

  const focused = board && focusId ? (board.passes.find((pass) => pass.id === focusId) ?? null) : null
  const focusedOut = focused ? outById.get(focused.id) : undefined
  const alertTone = outs.some((person) => person.tone === 'danger') ? 'danger' : 'warn'

  const staffColumns: Array<DataTableColumn<StaffBoardRow>> = [
    {
      key: 'nome',
      header: 'Colaborador',
      cell: (row) => (
        <span className="flex flex-col">
          <span className={row.openPass ? 'rounded-lg bg-success-subtle px-2 py-0.5 font-semibold text-success' : nameClass(row.isOut ? 'warn' : null)}>{row.name}{row.openPass ? ' · dentro' : ''}</span>
          <span className="text-xs text-mist">{row.roleLabel}</span>
          {row.pass?.note ? <span className="text-xs text-mist">{row.pass.note}</span> : null}
        </span>
      ),
    },
    {
      key: 'escala',
      header: 'Escala',
      cell: (row) =>
        row.offScheduleEntry ? (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <StatusBadge tone="warn">Fora da escala</StatusBadge>
            <span className="text-xs text-mist">{scheduleLabel(row.scheduleCode)}</span>
          </span>
        ) : (
          <StatusBadge tone={shiftTone(row.scheduleCode)}>{scheduleLabel(row.scheduleCode)}</StatusBadge>
        ),
    },
    {
      key: 'abertura',
      header: 'Entrada',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{row.pass ? formatPtDateTime(row.pass.openedAt) : '—'}</span>,
    },
    {
      key: 'fecho',
      header: 'Saída',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{row.pass?.closedAt ? formatPtDateTime(row.pass.closedAt) : '—'}</span>,
    },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => {
        if (!row.pass) return <StatusBadge tone="neutral">A aguardar</StatusBadge>
        const state = stateOf(row.pass, row.isOut)
        return (
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
            {row.isOut ? <span className="tabular-nums">saiu às {formatPtTime(row.pass.closedAt ?? row.pass.openedAt)}</span> : null}
          </span>
        )
      },
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) => {
        if (day !== today) return null
        const manualArg = staffTimeEdited && staffTime ? { time: staffTime, reason: staffManualReason } : undefined
        if (row.openPass) {
          return (
            <Btn
              size="sm"
              tone="neutral"
              disabled={pending}
              onClick={() => commit('close', row.openPass!.id, 'Passagem fechada.', '', manualArg)}
            >
              Fechar
            </Btn>
          )
        }
        if (row.staffId) {
          return (
            <Btn
              size="sm"
              tone={row.scheduledToWork ? 'primary' : 'neutral'}
              disabled={pending}
              onClick={() => commit('open-staff', row.staffId!, 'Passagem aberta.', staffNote, manualArg)}
            >
              Entrar
            </Btn>
          )
        }
        return null
      },
    },
  ]

  const residentColumns: Array<DataTableColumn<GateLine>> = [
    {
      key: 'nome',
      header: 'Utente',
      cell: (row) => {
        const mark = outById.get(row.id)
        const place = row.personId ? humanPlace(board?.residents.find((person) => person.id === row.personId)?.detail ?? '') : null
        return (
          <span className="flex flex-col">
            <span className={nameClass(mark?.tone ?? null)}>{row.personName}</span>
            {place ? <span className="text-xs text-mist">{place}</span> : null}
            {row.note ? <span className="text-xs text-mist">{row.note}</span> : null}
          </span>
        )
      },
    },
    {
      key: 'abertura',
      header: 'Saída',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{formatPtDateTime(row.openedAt)}</span>,
    },
    {
      key: 'fecho',
      header: 'Regresso',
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
            Voltou
          </Btn>
        ),
    },
  ]

  const visitColumns: Array<DataTableColumn<GateLine>> = [
    {
      key: 'nome',
      header: 'Nome',
      cell: (row) => (
        <span className="flex flex-col">
          <span className="font-medium">{row.personName}</span>
          {row.note ? <span className="text-xs text-mist">{row.note}</span> : null}
        </span>
      ),
    },
    { key: 'tipo', header: 'Tipo', cell: (row) => personLabel(row.personKind) },
    {
      key: 'abertura',
      header: 'Entrada',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{formatPtDateTime(row.openedAt)}</span>,
    },
    {
      key: 'fecho',
      header: 'Saída',
      numeric: true,
      cell: (row) => <span className="whitespace-nowrap">{row.closedAt ? formatPtDateTime(row.closedAt) : '—'}</span>,
    },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => {
        const state = stateOf(row, false)
        return <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
      },
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        row.closedAt || day !== today ? null : (
          <Btn size="sm" tone="neutral" disabled={pending} onClick={() => commit('close', row.id, 'Passagem fechada.')}>
            Fechar
          </Btn>
        ),
    },
  ]

  return (
    <div
      ref={panelRef}
      style={{ ['--portaria-row-pad' as string]: `${rowPad}px` }}
      className={
        fullscreen
          ? 'portaria-fullscreen portaria-rows fixed inset-0 z-40 flex flex-col gap-4 overflow-y-auto bg-sand p-4'
          : 'portaria-rows mt-6 flex flex-col gap-5'
      }
    >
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
        <span className="mx-1 hidden h-6 w-px bg-line sm:block" aria-hidden="true" />
        <div role="group" aria-label="Visualização das tabelas da portaria" className="flex flex-wrap gap-1.5">
          {GATE_DENSITIES.map((item) => (
            <Btn key={item.id} size="sm" tone={density === item.id ? 'primary' : 'neutral'} aria-pressed={density === item.id} onClick={() => chooseDensity(item.id)}>
              {item.label}
            </Btn>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          Altura das linhas
          <input
            type="range"
            min={2}
            max={28}
            step={1}
            value={rowPad}
            aria-label="Ajustar altura das linhas"
            onChange={(event) => {
              const value = Number(event.target.value)
              setRowPad(value)
              window.localStorage.setItem('geras.portaria.rowPad', String(value))
            }}
          />
          <span className="tabular-nums text-mist">{rowPad}px</span>
        </label>
        <Btn size="sm" tone={fullscreen ? 'primary' : 'neutral'} aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}>
          {fullscreen ? <Minimize className="size-4" aria-hidden="true" /> : <Maximize className="size-4" aria-hidden="true" />}
          {fullscreen ? 'Sair do ecrã cheio' : 'Ecrã cheio'}
        </Btn>
      </div>
      {fullscreen ? <p className="text-sm text-mist">Portaria em ecrã cheio: colaboradores, utentes e visitas. Esc ou «Sair do ecrã cheio» para voltar.</p> : null}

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

      {planned.length > 0 ? (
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

      {day !== today ? <p className="text-sm text-mist">Para abrir ou fechar pelo nome, volte a hoje.</p> : null}

      {ready && board ? (
        <div className="flex flex-col gap-6">
          {fullscreen ? null : <section aria-label="Resumo reconciliado da portaria" className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            {[
              ['Escalados', scheduledCount, 'Escala do dia'],
              ['Dentro', insideStaffCount, 'Portaria aberta'],
              ['Fora da escala', offScheduleCount, 'Entradas sem escala'],
              ['Utentes fora', residentsOutCount, 'Por regressar'],
              ['Visitas no lar', visitsInsideCount, 'Entradas abertas'],
              ['Chegadas previstas', arrivals.length, 'Aprovadas para hoje'],
            ].map(([label, value, detail]) => (
              <div key={label} className="rounded-xl border border-line bg-sand p-3">
                <p className="text-xs font-medium text-mist">{label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
                <p className="text-xs text-mist">{detail}</p>
              </div>
            ))}
          </section>}
          {fullscreen ? null : <p className="-mt-3 text-sm text-mist">A portaria reconcilia escala e entradas/saídas do dia; as picagens e divergências tratam-se em Presenças.</p>}
          <section aria-labelledby="portaria-colaboradores" className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="portaria-colaboradores" className="text-base font-semibold text-ink">
                  Colaboradores — Escala do dia
                </h3>
                <p className="text-xs text-mist">
                  <span className="tabular-nums">{scheduledCount}</span> escalados ·{' '}
                  <span className="tabular-nums">{insideStaffCount}</span> dentro
                  {offScheduleCount > 0 ? (
                    <>
                      {' '}
                      · <span className="font-medium text-warn tabular-nums">{offScheduleCount} fora da escala</span>
                    </>
                  ) : null}
                </p>
              </div>
              <div role="group" aria-label="Filtrar turno dos colaboradores" className="flex flex-wrap gap-1.5">
                {SHIFT_FILTERS.map((item) => (
                  <Btn
                    key={item.id}
                    size="sm"
                    tone={shiftFilter === item.id ? 'primary' : 'neutral'}
                    aria-pressed={shiftFilter === item.id}
                    onClick={() => setShiftFilter(item.id)}
                  >
                    {item.label}
                  </Btn>
                ))}
              </div>
            </div>
            {day === today ? (
              <div className="flex flex-col gap-3">
                <SectionSearch
                  inputId="portaria-pesquisa-colaborador"
                  listboxId="portaria-sugestoes-colaborador"
                  label="Pesquisar colaborador (inclui fora da escala)"
                  placeholder="Nome do colaborador"
                  query={staffQuery}
                  note={staffNote}
                  open={staffSuggestOpen}
                  pending={pending}
                  suggestions={staffSuggestions}
                  onQueryChange={(value) => {
                    setStaffQuery(value)
                    setStaffSuggestOpen(true)
                  }}
                  onNoteChange={setStaffNote}
                  onFocus={() => setStaffSuggestOpen(true)}
                  onClose={() => setStaffSuggestOpen(false)}
                  onCommit={(item) =>
                    commit(
                      item.op,
                      item.targetId,
                      item.op === 'close' ? 'Passagem fechada.' : 'Passagem aberta.',
                      staffNote,
                      staffTimeEdited && staffTime ? { time: staffTime, reason: staffManualReason } : undefined,
                    )
                  }
                />
                <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-sand-muted p-3">
                  <div className="w-36">
                    <Field
                      id="portaria-hora-colaborador"
                      label="Hora entrada / saída"
                      type="time"
                      size="sm"
                      className="tabular-nums"
                      value={staffTime}
                      onChange={(event) => {
                        const value = event.target.value
                        setStaffTime(value)
                        const isDifferent = value !== '' && value !== currentLisbonTime()
                        setStaffTimeEdited(isDifferent)
                        if (!isDifferent) setStaffManualReason('')
                      }}
                    />
                  </div>
                  {staffTimeEdited ? (
                    <>
                      <div className="min-w-60 flex-1">
                        <Field
                          id="portaria-justificacao-manual"
                          label="Justificação da hora manual"
                          size="sm"
                          maxLength={300}
                          required
                          placeholder="Motivo do registo com hora diferente da atual"
                          value={staffManualReason}
                          onChange={(event) => setStaffManualReason(event.target.value)}
                        />
                      </div>
                      <Btn size="sm" tone="neutral" onClick={resetStaffTime}>
                        Usar hora atual
                      </Btn>
                    </>
                  ) : (
                    <p className="pb-1.5 text-xs text-mist">
                      Pré-preenchida com a hora atual. Altere apenas se precisar de registar uma hora manual.
                    </p>
                  )}
                </div>
                {staffTimeEdited ? (
                  <Notice tone="warn">
                    Hora alterada manualmente — o registo ficará pendente de aprovação do RH.
                  </Notice>
                ) : null}
              </div>
            ) : null}
            {staffRows.length > 0 ? (
              <DataTable columns={staffColumns} rows={staffRows} density={density} />
            ) : (
              <p className="text-sm text-mist">Nenhum colaborador escalado ou com registo neste dia.</p>
            )}
          </section>

          <section aria-labelledby="portaria-utentes" className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="portaria-utentes" className="text-base font-semibold text-ink">
                  Utentes
                </h3>
                <p className="text-xs text-mist">
                  <span className="tabular-nums">{residentsOutCount}</span> fora agora ·{' '}
                  <span className="tabular-nums">{residentRows.length}</span> movimentos no dia
                </p>
              </div>
            </div>
            {day === today ? (
              <SectionSearch
                inputId="portaria-pesquisa-utente"
                listboxId="portaria-sugestoes-utente"
                label="Pesquisar utente"
                placeholder="Nome ou quarto do utente"
                query={residentQuery}
                note={residentNote}
                open={residentSuggestOpen}
                pending={pending}
                suggestions={residentSuggestions}
                onQueryChange={(value) => {
                  setResidentQuery(value)
                  setResidentSuggestOpen(true)
                }}
                onNoteChange={setResidentNote}
                onFocus={() => setResidentSuggestOpen(true)}
                onClose={() => setResidentSuggestOpen(false)}
                onCommit={(item) => commit(item.op, item.targetId, item.op === 'close' ? 'Passagem fechada.' : 'Passagem aberta.', residentNote)}
              />
            ) : null}
            {residentRows.length > 0 ? (
              <DataTable columns={residentColumns} rows={residentRows} density={density} />
            ) : (
              <p className="text-sm text-mist">Sem saídas ou regressos de utentes neste dia.</p>
            )}
          </section>

          <section aria-labelledby="portaria-visitas" className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="portaria-visitas" className="text-base font-semibold text-ink">
                  Visitas e Familiares
                </h3>
                <p className="text-xs text-mist">
                  <span className="tabular-nums">{arrivals.length}</span> aprovadas a aguardar ·{' '}
                  <span className="tabular-nums">{visitsInsideCount}</span> no lar
                </p>
              </div>
            </div>
            {day === today ? (
              <SectionSearch
                inputId="portaria-pesquisa-visita"
                listboxId="portaria-sugestoes-visita"
                label="Pesquisar visita ou familiar"
                placeholder="Nome da visita, familiar ou utente"
                query={visitQuery}
                note={visitNote}
                open={visitSuggestOpen}
                pending={pending}
                suggestions={visitSuggestions}
                onQueryChange={(value) => {
                  setVisitQuery(value)
                  setVisitSuggestOpen(true)
                }}
                onNoteChange={setVisitNote}
                onFocus={() => setVisitSuggestOpen(true)}
                onClose={() => setVisitSuggestOpen(false)}
                onCommit={(item) => commit(item.op, item.targetId, item.op === 'close' ? 'Passagem fechada.' : 'Passagem aberta.', visitNote)}
              />
            ) : null}
            {arrivals.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-lg border border-line bg-sand-muted p-3">
                <p className="text-xs font-medium text-mist">Visitas aprovadas para {day === today ? 'hoje' : 'este dia'}</p>
                <ul className="flex flex-col gap-2">
                  {arrivals.map((visit) => (
                    <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        <strong className="font-medium">{visit.visitorName}</strong> · {visit.residentName} ·{' '}
                        <span className="tabular-nums">{formatPtTime(visit.scheduledAt)}</span>
                      </span>
                      {day === today ? (
                        <Btn size="sm" disabled={pending} onClick={() => commit('open-visit', visit.id, 'Passagem aberta.', visitNote)}>
                          Entrar
                        </Btn>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {visitRows.length > 0 ? (
              <DataTable columns={visitColumns} rows={visitRows} density={density} />
            ) : (
              <p className="text-sm text-mist">Sem entradas de visitas ou familiares neste dia.</p>
            )}
          </section>
        </div>
      ) : (
        <p className="text-mist">A carregar a portaria.</p>
      )}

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
