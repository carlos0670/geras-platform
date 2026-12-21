import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Link } from '@tanstack/react-router'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { MapBoard, MapRoom } from '../schemas.ts'
import { formatPercent } from './display-units.ts'
import { equipmentStatusLabel, equipmentStatusTone, roomStatusLabel, roomStatusTone } from './labels.ts'
import { loadMapFn } from './estrutura-fns.ts'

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
    return () => {
      active = false
    }
  }, [load])

  const columns: Array<DataTableColumn<MapRoom>> = [
    { key: 'quarto', header: 'Quarto', cell: (row) => row.code },
    { key: 'tipo', header: 'Tipo', cell: (row) => row.roomTypeName },
    { key: 'lotacao', header: 'Lotação', align: 'right', numeric: true, cell: (row) => row.capacity },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={roomStatusTone(row.status)}>{roomStatusLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'equipamento',
      header: 'Equipamento',
      cell: (row) =>
        row.equipment.length === 0
          ? '—'
          : row.equipment.map((item) => (
              <span key={item.name} className="mr-2 inline-flex items-center gap-1">
                {item.name}
                <StatusBadge tone={equipmentStatusTone(item.status)}>{equipmentStatusLabel(item.status)}</StatusBadge>
              </span>
            )),
    },
    { key: 'ordens', header: 'Ordens', align: 'right', numeric: true, cell: (row) => row.openOrders },
  ]

  return (
    <div className="flex flex-col gap-4">
      {notice ? <Notice>{notice}</Notice> : null}
      {board === null && !notice ? <p className="text-sm text-mist">A carregar mapa de instalações…</p> : null}
      {board && board.floors.length === 0 ? <Notice tone="warn">Ainda não há pisos neste lar.</Notice> : null}
      {board && board.lodgingRooms > 0 ? (
        <p className="text-sm tabular-nums">
          Ocupação {formatPercent(board.occupancyBps)} · {board.occupiedRooms} de {board.lodgingRooms} quartos de alojamento
        </p>
      ) : null}
      {(board?.floors ?? []).map((floor) => {
        const open = floor.openOrders + floor.rooms.reduce((sum, room) => sum + room.openOrders, 0)
        return (
          <section key={floor.id} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg">
                {floor.code} · {floor.name}
              </h3>
              {floor.allowsResidents ? null : <StatusBadge tone="neutral">Serviço</StatusBadge>}
              {canViewOrders ? (
                <Link
                  to="/estrutura"
                  search={{ tab: 'ordens', floor: floor.id }}
                  className="text-sm text-pine underline-offset-2 hover:underline tabular-nums"
                >
                  {open} ordens em aberto
                </Link>
              ) : (
                <span className="text-sm text-mist tabular-nums">{open} ordens em aberto</span>
              )}
            </div>
            {floor.equipment.length > 0 ? (
              <p className="text-sm">
                {floor.equipment.map((item) => (
                  <span key={item.name} className="mr-2 inline-flex items-center gap-1">
                    {item.name}
                    <StatusBadge tone={equipmentStatusTone(item.status)}>{equipmentStatusLabel(item.status)}</StatusBadge>
                  </span>
                ))}
              </p>
            ) : null}
            <DataTable columns={columns} rows={floor.rooms} />
          </section>
        )
      })}
    </div>
  )
}
