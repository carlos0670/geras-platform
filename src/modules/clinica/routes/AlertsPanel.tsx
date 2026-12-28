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
        setNotice({ tone: 'success', text: status === 'visto' ? 'Alerta visto.' : 'Alerta resolvido.' })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const columns: Array<DataTableColumn<AlertLine>> = [
    { key: 'quando', header: 'Quando', numeric: true, cell: (row) => formatPtDateTime(row.createdAt) },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName ?? '—' },
    { key: 'nivel', header: 'Nível', cell: (row) => <StatusBadge tone={alertLevelTone(row.level)}>{alertLevelLabel(row.level)}</StatusBadge> },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={alertStatusTone(row.status)}>{alertStatusLabel(row.status)}</StatusBadge> },
    { key: 'titulo', header: 'Título', cell: (row) => row.title },
    { key: 'detalhe', header: 'Detalhe', cell: (row) => row.details ?? '—' },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        resolve && row.status !== 'resolvido' ? (
          <span className="flex justify-end gap-2">
            {row.status === 'aberto' ? (
              <Btn size="sm" tone="neutral" disabled={pending} onClick={() => mark(row.id, 'visto')}>
                Visto
              </Btn>
            ) : null}
            <Btn size="sm" disabled={pending} onClick={() => mark(row.id, 'resolvido')}>
              Resolver
            </Btn>
          </span>
        ) : null,
    },
  ]

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <p className="text-sm text-mist">Alertas abertos por sinais fora do limiar ou por palavra crítica.</p>
      <SelectField label="Estado" value={status} onChange={(event) => setStatus(event.target.value as '' | 'aberto' | 'visto' | 'resolvido')}>
        <option value="">Todos</option>
        <option value="aberto">Aberto</option>
        <option value="visto">Visto</option>
        <option value="resolvido">Resolvido</option>
      </SelectField>
      <DataTable
        columns={columns}
        rows={status ? (rows ?? []).filter((row) => row.status === status) : (rows ?? [])}
        loading={rows === null}
        emptyMessage="Sem alertas para este filtro."
      />
    </div>
  )
}
