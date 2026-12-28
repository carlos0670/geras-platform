import { useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Link } from '@tanstack/react-router'
import { LayoutDashboard } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { Kpi, ShiftAlert, ShiftBoard, ShiftCrew, ShiftMovement, ShiftOrder, ShiftUrgency } from '../schemas.ts'
import { formatCelsius, formatEuros, formatIsoDate, formatPercent, formatPtDateTime } from './display-units.ts'
import {
  alertLevelLabel,
  alertLevelTone,
  cellLabel,
  handoverLabel,
  handoverTone,
  movementLabel,
  movementTone,
  orderStatusLabel,
  orderStatusTone,
  personKindLabel,
  priorityLabel,
  shiftLabel,
} from './labels.ts'
import { loadShiftPanelFn } from './visao-fns.ts'

function ageLabel(minutes: number | null): string {
  if (minutes === null) return 'Sem idade registada'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
  return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`
}
const KPI_GROUPS = [
  ['clinico', 'Clínico'],
  ['operacao', 'Operação'],
  ['financeiro', 'Financeiro'],
  ['pessoal', 'Pessoal'],
] as const
function formatKpi(kpi: Kpi): string {
  if (kpi.kind === 'count') return String(kpi.value)
  if (kpi.kind === 'cents') return formatEuros(kpi.value)
  if (kpi.kind === 'bps') return formatPercent(kpi.value)
  if (kpi.kind === 'celsius') return `${formatCelsius(kpi.tenths)} °C`
  return kpi.value
}

export function VisaoGeralPage({ initial }: { initial: ShiftBoard }) {
  const load = useServerFn(loadShiftPanelFn)
  const [board, setBoard] = useState(initial)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const alertColumns: Array<DataTableColumn<ShiftAlert>> = [
    {
      key: 'nivel',
      header: 'Nível',
      cell: (row) => <StatusBadge tone={alertLevelTone(row.level)}>{alertLevelLabel(row.level)}</StatusBadge>,
    },
    { key: 'titulo', header: 'Alerta', cell: (row) => row.title },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName ?? '—' },
    { key: 'dono', header: 'Responsável', cell: (row) => row.ownerName ?? 'Sem dono' },
    { key: 'idade', header: 'Idade', numeric: true, cell: (row) => ageLabel(row.ageMinutes) },
    { key: 'quando', header: 'Quando', cell: (row) => formatPtDateTime(row.createdAt) },
    { key: 'acao', header: '', align: 'right', cell: () => <Link to="/clinica" search={{ tab: 'alertas', status: 'aberto' }} className="text-sm font-medium text-pine hover:underline">Tratar</Link> },
  ]
  const urgencyColumns: Array<DataTableColumn<ShiftUrgency>> = [
    { key: 'urgencia', header: 'Urgência', cell: (row) => <span className="flex flex-col"><strong className="font-medium">{row.title}</strong><span className="text-xs text-mist">{row.detail}</span></span> },
    { key: 'dono', header: 'Responsável', cell: (row) => row.owner },
    { key: 'idade', header: 'Idade', numeric: true, cell: (row) => ageLabel(row.ageMinutes) },
    { key: 'acao', header: '', align: 'right', cell: (row) => <Link to={row.link.to as never} search={row.link.search as never} className="text-sm font-medium text-pine hover:underline">Abrir</Link> },
  ]

  const movementColumns: Array<DataTableColumn<ShiftMovement>> = [
    { key: 'pessoa', header: 'Pessoa', cell: (row) => row.personName },
    { key: 'tipo', header: 'Tipo', cell: (row) => personKindLabel(row.personKind) },
    { key: 'entrada', header: 'Entrada', cell: (row) => formatPtDateTime(row.openedAt) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => (
        <StatusBadge tone={movementTone(row.personKind, row.closedAt)}>{movementLabel(row.personKind, row.closedAt)}</StatusBadge>
      ),
    },
  ]

  const crewColumns: Array<DataTableColumn<ShiftCrew>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'turno', header: 'Turno', cell: (row) => cellLabel(row.cellCode) },
  ]

  const showOrderCosts = (board.orders ?? []).some((row) => row.totalCents !== null)
  const orderColumns: Array<DataTableColumn<ShiftOrder>> = [
    { key: 'titulo', header: 'Ordem', cell: (row) => row.title },
    { key: 'local', header: 'Local', cell: (row) => row.place },
    { key: 'prioridade', header: 'Prioridade', cell: (row) => priorityLabel(row.priority) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={orderStatusTone(row.status)}>{orderStatusLabel(row.status)}</StatusBadge>,
    },
    ...(showOrderCosts
      ? [{ key: 'custo', header: 'Custo', align: 'right' as const, numeric: true, cell: (row: ShiftOrder) => (row.totalCents !== null ? formatEuros(row.totalCents) : '—') }]
      : []),
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <LayoutDashboard className="size-5 text-pine" aria-hidden="true" />
            <h1 className="text-2xl">Painel do turno</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="tabular-nums">{formatIsoDate(board.shiftDate)}</span>
            <StatusBadge tone="brand">{shiftLabel(board.shiftCode)}</StatusBadge>
            {board.handover ? <StatusBadge tone={handoverTone(board.handover)}>{handoverLabel(board.handover)}</StatusBadge> : null}
            {board.holidayName ? <StatusBadge tone="warn">{board.holidayName}</StatusBadge> : null}
            {board.visitWindow ? (
              <span className="tabular-nums text-mist">
                Visitas {board.visitWindow.start}–{board.visitWindow.end}
              </span>
            ) : null}
            {board.pdaPinDefined === true ? <StatusBadge tone="success">PIN do PDA definido</StatusBadge> : null}
            {board.pdaPinDefined === false ? <StatusBadge tone="neutral">PIN do PDA por definir</StatusBadge> : null}
          </div>
        </div>
        <Btn
          tone="neutral"
          disabled={pending}
          onClick={async () => {
            setPending(true)
            setNotice(null)
            const result = await load()
            setPending(false)
            if (!result.ok) {
              setNotice(result.message)
              return
            }
            setBoard(result.board)
          }}
        >
          {pending ? 'A atualizar' : 'Atualizar'}
        </Btn>
      </div>
      {notice ? <Notice>{notice}</Notice> : null}
      <section className="flex flex-col gap-3" aria-labelledby="urgencias-turno">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="urgencias-turno" className="text-xl">Urgências primeiro</h2>
          <StatusBadge tone={board.urgencies.length > 0 ? 'warn' : 'success'}>{board.urgencies.length} por tratar</StatusBadge>
        </div>
        {board.urgencies.length > 0 ? (
          <DataTable columns={urgencyColumns} rows={board.urgencies} rowKey={(row) => row.key} density="compact" />
        ) : (
          <Notice tone="success">Sem urgências neste turno. Os zeros abaixo são apenas indicadores, não alertas.</Notice>
        )}
      </section>
      {board.kpis.length === 0 ? <Notice tone="warn">Nada a mostrar neste turno.</Notice> : null}
      {board.kpis.length > 0 ? (
        <div className="flex flex-col gap-5">
          {KPI_GROUPS.map(([group, label]) => {
            const rows = board.kpis.filter((kpi) => kpi.group === group)
            if (rows.length === 0) return null
            return (
              <section key={group} className="flex flex-col gap-3" aria-label={`Indicadores: ${label}`}>
                <h2 className="text-lg">{label}</h2>
                <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {rows.map((kpi) => (
                    <li key={kpi.label} className="rounded-xl border border-line bg-sand p-4">
                      {kpi.link ? (
                        <Link to={kpi.link.to as never} search={kpi.link.search as never} className="block rounded-lg hover:border-pine">
                          <p className="text-sm text-mist">{kpi.label}</p>
                          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatKpi(kpi)}</p>
                          {kpi.detail ? <p className="mt-1 text-sm text-mist">{kpi.detail}</p> : null}
                        </Link>
                      ) : (
                        <>
                          <p className="text-sm text-mist">{kpi.label}</p>
                          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatKpi(kpi)}</p>
                          {kpi.detail ? <p className="mt-1 text-sm text-mist">{kpi.detail}</p> : null}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      ) : null}
      {board.alerts ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl">
            <Link to="/clinica" search={{ tab: 'alertas', status: 'aberto' }} className="hover:text-pine">
              Alertas abertos
            </Link>
          </h2>
          <DataTable columns={alertColumns} rows={board.alerts} density="compact" />
        </section>
      ) : null}
      {board.movements ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl">
            <Link to="/rececao" search={{ tab: 'portaria' }} className="hover:text-pine">
              Movimentos do dia{board.movementDay ? ` · ${formatIsoDate(board.movementDay)}` : ''}
            </Link>
          </h2>
          <DataTable columns={movementColumns} rows={board.movements} density="compact" />
        </section>
      ) : null}
      {board.crew ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl">
            <Link to="/rh" search={{ tab: 'escala' }} className="hover:text-pine">
              Equipa de turno
            </Link>
          </h2>
          <DataTable columns={crewColumns} rows={board.crew} density="compact" />
        </section>
      ) : null}
      {board.orders ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl">
            <Link to="/estrutura" search={{ tab: 'ordens' }} className="hover:text-pine">
              Ordens abertas
            </Link>
          </h2>
          <DataTable columns={orderColumns} rows={board.orders} density="compact" />
        </section>
      ) : null}
    </div>
  )
}
