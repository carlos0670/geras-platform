import { useEffect, useMemo, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Link } from '@tanstack/react-router'
import { EmptyState, LoadingState } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { MapBoard, MapFloor, MapRoom } from '../schemas.ts'
import { formatPercent } from './display-units.ts'
import { equipmentStatusLabel, equipmentStatusTone, roomStatusLabel, roomStatusTone } from './labels.ts'
import { loadMapFn } from './estrutura-fns.ts'

type MapView = 'lista' | 'cartoes' | 'planta'
const VIEW_KEY = 'geras.mapa.view'
const VIEWS: Array<{ id: MapView; label: string }> = [
  { id: 'lista', label: 'Lista' },
  { id: 'cartoes', label: 'Cartões' },
  { id: 'planta', label: 'Planta' },
]

function roomClass(room: MapRoom): string {
  if (room.status === 'ocupado') return 'border-pine/50 bg-pine/5'
  if (room.status === 'parcial') return 'border-warn/60 bg-warn/5'
  if (room.status === 'disponivel') return 'border-success/50 bg-success/5'
  if (room.status === 'em_manutencao' || room.status === 'inativo') return 'border-danger/50 bg-danger/5'
  return 'border-line bg-sand'
}

function EquipmentPins({ room }: { room: MapRoom }) {
  if (room.equipment.length === 0) return <p className="text-sm text-mist">Sem equipamento registado.</p>
  return (
    <p className="flex flex-wrap gap-2 text-sm">
      {room.equipment.map((item) => (
        <span key={item.name} className="inline-flex items-center gap-1">
          {item.name}
          <StatusBadge tone={equipmentStatusTone(item.status)}>{equipmentStatusLabel(item.status)}</StatusBadge>
        </span>
      ))}
    </p>
  )
}

function RoomDetails({ room, floor }: { room: MapRoom; floor: MapFloor }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
      <div><dt className="text-mist">Piso</dt><dd>{floor.code} · {floor.name}</dd></div>
      <div><dt className="text-mist">Tipo</dt><dd>{room.roomTypeName}</dd></div>
      <div><dt className="text-mist">Lotação</dt><dd className="tabular-nums">{room.capacity} {room.capacity === 1 ? 'cama' : 'camas'}</dd></div>
      <div><dt className="text-mist">Ordens abertas</dt><dd className="tabular-nums">{room.openOrders}</dd></div>
      <div className="col-span-2 sm:col-span-4"><dt className="text-mist">Equipamento</dt><dd><EquipmentPins room={room} /></dd></div>
    </dl>
  )
}

export function MapaPanel({ canViewOrders = false }: { canViewOrders?: boolean }) {
  const load = useServerFn(loadMapFn)
  const [board, setBoard] = useState<MapBoard | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [view, setView] = useState<MapView>('lista')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  useEffect(() => {
    const saved = window.localStorage.getItem(VIEW_KEY)
    if (saved === 'lista' || saved === 'cartoes' || saved === 'planta') setView(saved)
  }, [])
  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) setNotice(result.message)
      else setBoard(result.board)
    })
    return () => { active = false }
  }, [load])

  function chooseView(next: MapView) {
    setView(next)
    window.localStorage.setItem(VIEW_KEY, next)
  }
  function toggle(roomId: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(roomId)) next.delete(roomId)
      else next.add(roomId)
      return next
    })
  }

  const floors = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!board || !term) return board?.floors ?? []
    return board.floors
      .map((floor) => ({
        ...floor,
        rooms: floor.rooms.filter((room) =>
          `${room.code} ${room.roomTypeName} ${roomStatusLabel(room.status)}`.toLowerCase().includes(term)),
      }))
      .filter((floor) => floor.rooms.length > 0 || `${floor.code} ${floor.name}`.toLowerCase().includes(term))
  }, [board, query])

  return (
    <div className="flex flex-col gap-5">
      {notice ? <Notice>{notice}</Notice> : null}
      {board === null && !notice ? <LoadingState>A carregar mapa de instalações…</LoadingState> : null}
      {board && board.lodgingBeds > 0 ? (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumo de ocupação">
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Ocupação de camas</p><p className="mt-1 text-2xl font-semibold tabular-nums">{formatPercent(board.occupancyBps)}</p><p className="text-sm text-mist tabular-nums">{board.occupiedBeds} de {board.lodgingBeds} camas</p></div>
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Quartos ocupados</p><p className="mt-1 text-2xl font-semibold tabular-nums">{board.occupiedRooms}</p><p className="text-sm text-mist tabular-nums">de {board.lodgingRooms} quartos de alojamento</p></div>
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Camas livres</p><p className="mt-1 text-2xl font-semibold tabular-nums">{Math.max(0, board.lodgingBeds - board.occupiedBeds)}</p><p className="text-sm text-mist">Denominador: camas ativas</p></div>
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Pisos</p><p className="mt-1 text-2xl font-semibold tabular-nums">{board.floors.length}</p><p className="text-sm text-mist">Mapa por piso abaixo</p></div>
        </section>
      ) : null}

      {board && board.floors.length > 0 ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <span id="mapa-vista-label" className="mb-1 block text-sm font-medium">Ver como</span>
            <div role="group" aria-labelledby="mapa-vista-label" className="inline-flex rounded-xl border border-line bg-sand p-1">
              {VIEWS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={view === item.id}
                  onClick={() => chooseView(item.id)}
                  className={`min-h-11 rounded-lg px-4 text-sm font-medium ${view === item.id ? 'bg-pine text-white' : 'text-ink hover:bg-line/40'}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-medium sm:max-w-xs">
            Pesquisar quarto
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Código, tipo ou estado"
              className="min-h-11 rounded-xl border border-line bg-white px-3 text-base font-normal"
            />
          </label>
        </div>
      ) : null}

      {board && board.floors.length === 0 ? <EmptyState>Ainda não há pisos. Crie pisos e quartos em Configuração para ver o mapa.</EmptyState> : null}
      {board && board.floors.length > 0 && floors.length === 0 ? <EmptyState>Nenhum quarto corresponde à pesquisa.</EmptyState> : null}

      {floors.map((floor) => {
        const open = floor.openOrders + floor.rooms.reduce((sum, room) => sum + room.openOrders, 0)
        const beds = floor.rooms.reduce((sum, room) => sum + room.capacity, 0)
        return (
          <section key={floor.id} className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg">{floor.code} · {floor.name}</h3>
                <p className="text-sm text-mist tabular-nums">{floor.rooms.length} quartos · {beds} camas de lotação</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {floor.allowsResidents ? null : <StatusBadge tone="neutral">Serviço</StatusBadge>}
                {canViewOrders ? <Link to="/estrutura" search={{ tab: 'ordens', floor: floor.id }} className="text-sm font-medium text-pine tabular-nums hover:underline">{open} ordens em aberto</Link> : <span className="text-sm text-mist tabular-nums">{open} ordens em aberto</span>}
              </div>
            </div>
            {floor.equipment.length > 0 ? <p className="flex flex-wrap gap-2 text-sm">{floor.equipment.map((item) => <span key={item.name} className="inline-flex items-center gap-1">{item.name}<StatusBadge tone={equipmentStatusTone(item.status)}>{equipmentStatusLabel(item.status)}</StatusBadge></span>)}</p> : null}
            {floor.rooms.length === 0 ? <EmptyState>Sem quartos neste piso. Este piso ainda não tem quartos registados.</EmptyState> : null}

            {view === 'lista' && floor.rooms.length > 0 ? (
              <ul className="divide-y divide-line rounded-xl border border-line bg-white">
                {floor.rooms.map((room) => {
                  const isOpen = expanded.has(room.id)
                  return (
                    <li key={room.id}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggle(room.id)}
                        className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-sand/60"
                      >
                        <span className="min-w-20 text-base font-semibold">{room.code}</span>
                        <span className="min-w-28 flex-1 text-sm text-mist">{room.roomTypeName}</span>
                        <span className="text-sm tabular-nums">{room.capacity} {room.capacity === 1 ? 'cama' : 'camas'}</span>
                        {room.openOrders > 0 ? <span className="text-sm font-medium text-warn tabular-nums">{room.openOrders} ordens</span> : null}
                        <StatusBadge tone={roomStatusTone(room.status)}>{roomStatusLabel(room.status)}</StatusBadge>
                        <span aria-hidden="true" className="text-mist">{isOpen ? '▾' : '▸'}</span>
                      </button>
                      {isOpen ? <div className="border-t border-line bg-sand/50 px-4 py-3"><RoomDetails room={room} floor={floor} /></div> : null}
                    </li>
                  )
                })}
              </ul>
            ) : null}

            {view === 'cartoes' && floor.rooms.length > 0 ? (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {floor.rooms.map((room) => (
                  <li key={room.id} className={`rounded-xl border p-4 ${roomClass(room)}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div><p className="text-lg font-semibold">{room.code}</p><p className="text-sm text-mist">{room.roomTypeName}</p></div>
                      <StatusBadge tone={roomStatusTone(room.status)}>{roomStatusLabel(room.status)}</StatusBadge>
                    </div>
                    <p className="mt-3 text-sm tabular-nums">Lotação: {room.capacity} {room.capacity === 1 ? 'cama' : 'camas'}</p>
                    <p className="text-sm tabular-nums">Ordens abertas: {room.openOrders}</p>
                    <div className="mt-2"><EquipmentPins room={room} /></div>
                  </li>
                ))}
              </ul>
            ) : null}

            {view === 'planta' && floor.rooms.length > 0 ? (
              <div>
                <p className="mb-2 text-sm text-mist">Planta esquemática do piso (ordem dos quartos, não é a planta de arquitetura). Toque num quarto para ver o detalhe.</p>
                <div className="overflow-x-auto rounded-xl border border-line bg-white p-3">
                  <div className="min-w-[560px]">
                    <div className="grid grid-flow-col auto-cols-fr gap-1">
                      {floor.rooms.filter((_, index) => index % 2 === 0).map((room) => (
                        <button key={room.id} type="button" aria-expanded={expanded.has(room.id)} onClick={() => toggle(room.id)} className={`min-h-20 rounded-lg border-2 p-2 text-left ${roomClass(room)} ${expanded.has(room.id) ? 'outline-2 outline-pine' : ''}`}>
                          <span className="block font-semibold">{room.code}</span>
                          <span className="block text-xs">{roomStatusLabel(room.status)}</span>
                          <span className="block text-xs tabular-nums">{room.capacity} camas</span>
                        </button>
                      ))}
                    </div>
                    <div className="my-1 flex min-h-10 items-center justify-center rounded bg-line/40 text-xs font-medium tracking-widest text-mist">CORREDOR · {floor.code}</div>
                    <div className="grid grid-flow-col auto-cols-fr gap-1">
                      {floor.rooms.filter((_, index) => index % 2 === 1).map((room) => (
                        <button key={room.id} type="button" aria-expanded={expanded.has(room.id)} onClick={() => toggle(room.id)} className={`min-h-20 rounded-lg border-2 p-2 text-left ${roomClass(room)} ${expanded.has(room.id) ? 'outline-2 outline-pine' : ''}`}>
                          <span className="block font-semibold">{room.code}</span>
                          <span className="block text-xs">{roomStatusLabel(room.status)}</span>
                          <span className="block text-xs tabular-nums">{room.capacity} camas</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                {floor.rooms.filter((room) => expanded.has(room.id)).map((room) => (
                  <div key={room.id} className="mt-3 rounded-xl border border-line bg-white px-4 py-3">
                    <p className="mb-2 font-semibold">{room.code} <StatusBadge tone={roomStatusTone(room.status)}>{roomStatusLabel(room.status)}</StatusBadge></p>
                    <RoomDetails room={room} floor={floor} />
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}
