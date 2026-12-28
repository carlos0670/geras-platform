import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import type { VisitBoard, VisitLine } from '../schemas.ts'
import { formatPtDateTime, lisbonDateTimeLocal } from './display-units.ts'
import { AreaField, FormStack, SelectField } from '../../../ui/fields.tsx'
import { kindLabel, visitLabel, visitTone } from './labels.ts'
import {
  approveVisitFn,
  cancelVisitFn,
  loadVisitsFn,
  refuseVisitFn,
  registerWalkInFn,
  requestVisitFn,
} from './rececao-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Filter = 'pendentes' | 'todas'
type Editor = 'pedido' | 'walkin' | null

type Draft = {
  residentId: string
  familyId: string
  visitorName: string
  kind: 'visita' | 'saida'
  scheduledAt: string
  notes: string
}

function emptyDraft(residentId: string): Draft {
  return { residentId, familyId: '', visitorName: '', kind: 'visita', scheduledAt: lisbonDateTimeLocal(), notes: '' }
}

export function VisitasPanel({ manage }: { manage: boolean }) {
  const load = useServerFn(loadVisitsFn)
  const request = useServerFn(requestVisitFn)
  const approve = useServerFn(approveVisitFn)
  const refuse = useServerFn(refuseVisitFn)
  const cancel = useServerFn(cancelVisitFn)
  const walkIn = useServerFn(registerWalkInFn)
  const [board, setBoard] = useState<VisitBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [filter, setFilter] = useState<Filter>('pendentes')
  const [search, setSearch] = useState('')
  const [dateFilter, setDateFilter] = useState('')
  const [editor, setEditor] = useState<Editor>(null)
  const [draft, setDraft] = useState<Draft>(emptyDraft(''))

  useEffect(() => {
    let active = true
    void load().then((result) => {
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
  }, [load])

  const families = board?.residents.find((resident) => resident.id === draft.residentId)?.families ?? []
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const needle = normalize(search)
  const rows = [...(board?.visits ?? [])].sort((a, b) => (a.status === 'pedido' ? 0 : 1) - (b.status === 'pedido' ? 0 : 1) || a.scheduledAt.localeCompare(b.scheduledAt)).filter((visit) => {
    if (filter === 'pendentes' && visit.status !== 'pedido') return false
    if (dateFilter && !visit.scheduledAt.startsWith(dateFilter)) return false
    if (!needle) return true
    return normalize(`${visit.visitorName} ${visit.residentName}`).includes(needle)
  })
  const pendingCount = board?.visits.filter((visit) => visit.status === 'pedido').length ?? 0

  function openEditor(next: Editor) {
    setFormError(null)
    setDraft(emptyDraft(board?.residents[0]?.id ?? ''))
    setEditor(next)
  }

  function decide(visitId: string, action: 'approve' | 'refuse' | 'cancel', success: string) {
    setPending(true)
    setNotice(null)
    const call = action === 'approve' ? approve : action === 'refuse' ? refuse : cancel
    void call({ data: { visitId } })
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setBoard(result.board)
        setNotice({ tone: 'success', text: success })
      })
      .finally(() => setPending(false))
  }

  const columns: Array<DataTableColumn<VisitLine>> = [
    { key: 'visitante', header: 'Visitante', cell: (row) => row.visitorName },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'tipo', header: 'Tipo', cell: (row) => kindLabel(row.kind) },
    { key: 'quando', header: 'Quando', numeric: true, cell: (row) => <span className="whitespace-nowrap">{formatPtDateTime(row.scheduledAt)}</span> },
    { key: 'urgencia', header: 'Urgência', cell: (row) => {
      if (row.status !== 'pedido') return '—'
      const when = new Date(row.scheduledAt.replace(' ', 'T'))
      const diff = Math.round((when.getTime() - Date.now()) / 60000)
      if (!Number.isFinite(diff)) return 'Por decidir'
      if (diff < 0) return <StatusBadge tone="danger">Atrasada {Math.abs(diff) >= 1440 ? `${Math.floor(Math.abs(diff) / 1440)} d` : `${Math.floor(Math.abs(diff) / 60)} h`}</StatusBadge>
      if (diff <= 120) return <StatusBadge tone="warn">Nas próximas 2 h</StatusBadge>
      return <StatusBadge tone="neutral">Por decidir</StatusBadge>
    } },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={visitTone(row.status)}>{visitLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      align: 'right',
      cell: (row) =>
        manage ? (
          <div className="flex flex-wrap justify-end gap-2">
            {row.status === 'pedido' ? (
              <Btn size="sm" disabled={pending} onClick={() => decide(row.id, 'approve', 'Visita aprovada.')}>
                Aprovar
              </Btn>
            ) : null}
            {row.status === 'pedido' ? (
              <Btn size="sm" tone="ghost" disabled={pending} onClick={() => decide(row.id, 'refuse', 'Visita recusada.')}>
                Recusar
              </Btn>
            ) : null}
            {row.status === 'pedido' || row.status === 'aprovado' ? (
              <Btn size="sm" tone="ghost" disabled={pending} onClick={() => decide(row.id, 'cancel', 'Visita cancelada.')}>
                Cancelar
              </Btn>
            ) : null}
          </div>
        ) : null,
    },
  ]

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Lista de visitas" className="flex gap-1 overflow-x-auto rounded-full bg-sand-muted p-1">
          {(
            [
              ['pendentes', `Pendentes (${pendingCount})`],
              ['todas', 'Todas'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`min-h-11 shrink-0 rounded-full px-4 whitespace-nowrap text-sm font-medium tabular-nums ${filter === id ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => openEditor('pedido')}>Novo pedido</Btn>
            <Btn tone="neutral" onClick={() => openEditor('walkin')}>
              Entrada sem marcação
            </Btn>
          </div>
        ) : null}
      </div>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_12rem]">
        <SearchField value={search} onChange={setSearch} placeholder="Pesquisar visitante ou utente" ariaLabel="Pesquisar visitas" />
        <div className="flex items-end gap-2">
          <Field label="Data" name="visitDate" type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} />
          {dateFilter ? (
            <Btn size="sm" tone="neutral" onClick={() => setDateFilter('')}>Limpar</Btn>
          ) : null}
        </div>
      </div>
      <DataTable
        columns={columns}
        rows={rows}
        loading={board === null}
        emptyMessage="Sem visitas para este filtro."
      />
      <Sheet
        open={editor !== null}
        title={editor === 'walkin' ? 'Entrada sem marcação' : 'Novo pedido'}
        side="right"
        onClose={() => setEditor(null)}
      >
        {editor && board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!draft.residentId || !draft.visitorName.trim()) {
                setFormError('indique o utente e o nome de quem vem')
                return
              }
              if (editor === 'pedido' && !draft.scheduledAt) {
                setFormError('indique a data e a hora')
                return
              }
              setPending(true)
              setFormError(null)
              const familyId = draft.familyId ? draft.familyId : null
              const finish = (result: { ok: true; board: VisitBoard } | { ok: false; message: string }, success: string) => {
                if (!result.ok) {
                  setFormError(result.message)
                  return
                }
                setBoard(result.board)
                setEditor(null)
                setFilter(editor === 'pedido' ? 'pendentes' : 'todas')
                setNotice({ tone: 'success', text: success })
              }
              const call =
                editor === 'walkin'
                  ? walkIn({ data: { residentId: draft.residentId, familyId, visitorName: draft.visitorName, note: draft.notes } }).then((result) =>
                      finish(result, 'Entrada registada.'),
                    )
                  : request({
                      data: {
                        residentId: draft.residentId,
                        familyId,
                        visitorName: draft.visitorName,
                        kind: draft.kind,
                        scheduledAt: draft.scheduledAt,
                        notes: draft.notes,
                      },
                    }).then((result) => finish(result, 'Pedido registado.'))
              void call.finally(() => setPending(false))
            }}
          >
            <FormStack>
              {formError ? <Notice>{formError}</Notice> : null}
              <SelectField
                label="Utente"
                value={draft.residentId}
                onChange={(event) => setDraft({ ...draft, residentId: event.target.value, familyId: '' })}
              >
                {board.residents.length === 0 ? <option value="">Sem utentes</option> : null}
                {board.residents.map((resident) => (
                  <option key={resident.id} value={resident.id}>
                    {resident.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Familiar"
                value={draft.familyId}
                onChange={(event) => {
                  const familyId = event.target.value
                  const family = families.find((item) => item.id === familyId)
                  setDraft({
                    ...draft,
                    familyId,
                    visitorName: draft.visitorName || family?.name || '',
                  })
                }}
              >
                <option value="">Sem familiar associado</option>
                {families.map((family) => (
                  <option key={family.id} value={family.id}>
                    {family.name} · {family.relation}
                  </option>
                ))}
              </SelectField>
              <Field label="Nome de quem vem" value={draft.visitorName} onChange={(event) => setDraft({ ...draft, visitorName: event.target.value })} maxLength={120} />
              {editor === 'pedido' ? (
                <>
                  <SelectField
                    label="Tipo"
                    value={draft.kind}
                    onChange={(event) => setDraft({ ...draft, kind: event.target.value as Draft['kind'] })}
                  >
                    <option value="visita">Visita</option>
                    <option value="saida">Saída</option>
                  </SelectField>
                  <Field
                    label="Data e hora"
                    type="datetime-local"
                    value={draft.scheduledAt}
                    onChange={(event) => setDraft({ ...draft, scheduledAt: event.target.value })}
                  />
                </>
              ) : null}
              <AreaField label="Nota" value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} maxLength={300} rows={3} />
              <Btn type="submit" disabled={pending}>
                {editor === 'walkin' ? 'Registar entrada' : 'Registar pedido'}
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
