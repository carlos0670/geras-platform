import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Link } from '@tanstack/react-router'
import { EmptyState, LoadingState } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { MapBoard, MapRoom } from '../schemas.ts'
import { formatPercent } from './display-units.ts'
import { equipmentStatusLabel, equipmentStatusTone, roomStatusLabel, roomStatusTone } from './labels.ts'
import { loadMapFn } from './estrutura-fns.ts'

function roomClass(room: MapRoom): string {
  if (room.status === 'ocupado') return 'border-pine/50 bg-pine/5'
  if (room.status === 'parcial') return 'border-warn/60 bg-warn/5'
  if (room.status === 'disponivel') return 'border-success/50 bg-success/5'
  if (room.status === 'em_manutencao' || room.status === 'inativo') return 'border-danger/50 bg-danger/5'
  return 'border-line bg-sand'
}

export function MapaPanel({ canViewOrders = false }: { canViewOrders?: boolean }) {
  const load = useServerFn(loadMapFn)
  const [board, setBoard] = useState<MapBoard | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) setNotice(result.message)
      else setBoard(result.board)
    })
    return () => { active = false }
  }, [load])

  return (
    <div className="flex flex-col gap-5">
      {notice ? <Notice>{notice}</Notice> : null}
      {board === null && !notice ? <LoadingState>A carregar mapa de instalações…</LoadingState> : null}
      {board && board.floors.length === 0 ? <EmptyState>Ainda não há pisos. Crie pisos e quartos em Configuração para ver o mapa.</EmptyState> : null}
      {board && board.lodgingBeds > 0 ? (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumo de ocupação">
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Ocupação de camas</p><p className="mt-1 text-2xl font-semibold tabular-nums">{formatPercent(board.occupancyBps)}</p><p className="text-sm text-mist tabular-nums">{board.occupiedBeds} de {board.lodgingBeds} camas</p></div>
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Quartos ocupados</p><p className="mt-1 text-2xl font-semibold tabular-nums">{board.occupiedRooms}</p><p className="text-sm text-mist tabular-nums">de {board.lodgingRooms} quartos de alojamento</p></div>
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Camas livres</p><p className="mt-1 text-2xl font-semibold tabular-nums">{Math.max(0, board.lodgingBeds - board.occupiedBeds)}</p><p className="text-sm text-mist">Denominador: camas ativas</p></div>
          <div className="rounded-xl border border-line bg-sand p-4"><p className="text-sm text-mist">Pisos</p><p className="mt-1 text-2xl font-semibold tabular-nums">{board.floors.length}</p><p className="text-sm text-mist">Mapa por piso abaixo</p></div>
        </section>
      ) : null}
      {(board?.floors ?? []).map((floor) => {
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
            {floor.rooms.length === 0 ? <EmptyState>Sem quartos neste piso. Este piso ainda não tem quartos registados.</EmptyState> : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {floor.rooms.map((room) => (
                  <li key={room.id} className={`rounded-xl border p-4 ${roomClass(room)}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div><p className="text-lg font-semibold">{room.code}</p><p className="text-sm text-mist">{room.roomTypeName}</p></div>
                      <StatusBadge tone={roomStatusTone(room.status)}>{roomStatusLabel(room.status)}</StatusBadge>
                    </div>
                    <p className="mt-3 text-sm tabular-nums">Lotação: {room.capacity} {room.capacity === 1 ? 'cama' : 'camas'}</p>
                    <p className="text-sm tabular-nums">Ordens abertas: {room.openOrders}</p>
                    {room.equipment.length > 0 ? <p className="mt-2 flex flex-wrap gap-1 text-xs">{room.equipment.map((item) => <span key={item.name} className="inline-flex items-center gap-1">{item.name}<StatusBadge tone={equipmentStatusTone(item.status)}>{equipmentStatusLabel(item.status)}</StatusBadge></span>)}</p> : <p className="mt-2 text-xs text-mist">Sem equipamento registado</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
