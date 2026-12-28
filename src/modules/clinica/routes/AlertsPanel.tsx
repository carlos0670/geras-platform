import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SelectField } from '../../../ui/fields.tsx'
import type { AlertLine } from '../schemas.ts'
import { formatPtDateTime } from './display-units.ts'
import { alertLevelLabel, alertLevelTone, alertStatusLabel, alertStatusTone } from './labels.ts'
import { loadAlertsFn, resolveAlertFn } from './clinica-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

function ageLabel(createdAt: string, status: AlertLine['status']): string {
  if (status === 'resolvido') return '—'
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
  return `${Math.floor(hours / 24)} d ${hours % 24} h`
}

export function AlertsPanel({ resolve, initialStatus }: { resolve: boolean; initialStatus?: 'aberto' | 'visto' | 'resolvido' }) {
  const load = useServerFn(loadAlertsFn)
  const resolveAlert = useServerFn(resolveAlertFn)
  const [rows, setRows] = useState<AlertLine[] | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState<'' | 'aberto' | 'visto' | 'resolvido'>(initialStatus ?? '')

  useEffect(() => {
    setStatus(initialStatus ?? '')
  }, [initialStatus])

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setRows(result.board.alerts)
    })
    return () => {
      active = false
    }
  }, [load])

  function mark(alertId: string, status: 'visto' | 'resolvido') {
    setPending(true)
    setNotice(null)
    void resolveAlert({ data: { alertId, status } })
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setRows(result.board.alerts)
        setNotice({ tone: 'success', text: status === 'visto' ? 'Alerta assumido por si.' : 'Alerta resolvido.' })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const visible = status ? (rows ?? []).filter((row) => row.status === status) : (rows ?? [])
  const openCount = (rows ?? []).filter((row) => row.status !== 'resolvido').length
  const unownedCount = (rows ?? []).filter((row) => row.status !== 'resolvido' && !row.ownerName).length
  const columns: Array<DataTableColumn<AlertLine>> = [
    { key: 'idade', header: 'Idade', numeric: true, cell: (row) => <span className={row.status !== 'resolvido' && Date.now() - new Date(row.createdAt).getTime() > 4 * 60 * 60 * 1000 ? 'font-semibold text-danger' : ''}>{ageLabel(row.createdAt, row.status)}</span> },
    { key: 'nivel', header: 'Prioridade', cell: (row) => <StatusBadge tone={alertLevelTone(row.level)}>{alertLevelLabel(row.level)}</StatusBadge> },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName ?? '—' },
    { key: 'titulo', header: 'Alerta', cell: (row) => <span><span className="font-medium">{row.title}</span>{row.details ? <span className="block text-sm text-mist">{row.details}</span> : null}</span> },
    { key: 'dono', header: 'Responsável', cell: (row) => row.ownerName ? <span>{row.ownerName}{row.ownerSince ? <span className="block text-xs text-mist">desde {formatPtDateTime(row.ownerSince)}</span> : null}</span> : <StatusBadge tone="warn">Sem dono</StatusBadge> },
    { key: 'estado', header: 'Estado', cell: (row) => <span><StatusBadge tone={alertStatusTone(row.status)}>{alertStatusLabel(row.status)}</StatusBadge>{row.resolvedByName ? <span className="block text-xs text-mist">por {row.resolvedByName}</span> : null}</span> },
    { key: 'quando', header: 'Aberto em', numeric: true, cell: (row) => formatPtDateTime(row.createdAt) },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        resolve && row.status !== 'resolvido' ? (
          <span className="flex flex-wrap justify-end gap-2">
            {row.status === 'aberto' ? (
              <Btn size="sm" tone="ghost" disabled={pending} onClick={() => mark(row.id, 'visto')}>
                Assumir
              </Btn>
            ) : null}
            <Btn size="sm" tone="neutral" disabled={pending} onClick={() => mark(row.id, 'resolvido')}>
              Resolver
            </Btn>
          </span>
        ) : null,
    },
  ]

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <p className="text-sm text-mist">Por resolver: <strong className="text-ink tabular-nums">{openCount}</strong> · sem dono: <strong className="text-ink tabular-nums">{unownedCount}</strong>. Ordenados por prioridade e idade; assumir regista o responsável.</p>
      <SelectField label="Estado" value={status} onChange={(event) => setStatus(event.target.value as '' | 'aberto' | 'visto' | 'resolvido')}>
        <option value="">Todos</option>
        <option value="aberto">Aberto</option>
        <option value="visto">Visto</option>
        <option value="resolvido">Resolvido</option>
      </SelectField>
      <DataTable
        columns={columns}
        rows={visible}
        loading={rows === null}
        emptyMessage="Sem alertas para este filtro."
      />
    </div>
  )
}
