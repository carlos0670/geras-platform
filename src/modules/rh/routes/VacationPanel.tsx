import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import { SearchableSelect } from '../../../ui/SearchableSelect.tsx'
import type { VacationBoard, VacationView } from '../schemas.ts'
import { formatIsoDate } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { vacationLabel, vacationTone } from './labels.ts'
import { approveVacationFn, cancelVacationFn, loadVacationsFn, refuseVacationFn, requestVacationFn, rescheduleVacationFn } from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

export function VacationPanel({ approve }: { approve: boolean }) {
  const load = useServerFn(loadVacationsFn)
  const request = useServerFn(requestVacationFn)
  const accept = useServerFn(approveVacationFn)
  const refuse = useServerFn(refuseVacationFn)
  const cancel = useServerFn(cancelVacationFn)
  const reschedule = useServerFn(rescheduleVacationFn)
  const [board, setBoard] = useState<VacationBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)
  const [staffId, setStaffId] = useState('')
  const [startsOn, setStartsOn] = useState('')
  const [endsOn, setEndsOn] = useState('')
  const [note, setNote] = useState('')
  const [moving, setMoving] = useState<VacationView | null>(null)
  const [decisionTarget, setDecisionTarget] = useState<VacationView | null>(null)
  const [decisionAction, setDecisionAction] = useState<'aprovar' | 'recusar' | 'cancelar'>('aprovar')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | VacationView['status']>('')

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

  function run(action: () => Promise<{ ok: true; board: VacationBoard } | { ok: false; message: string }>, success: string) {
    setPending(true)
    setNotice(null)
    void action()
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setBoard(result.board)
        setOpen(false)
        setMoving(null)
        setDecisionTarget(null)
        setNotice({ tone: 'success', text: success })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const columns: Array<DataTableColumn<VacationView>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'inicio', header: 'Início', numeric: true, cell: (row) => formatIsoDate(row.startsOn) },
    { key: 'fim', header: 'Fim', numeric: true, cell: (row) => formatIsoDate(row.endsOn) },
    { key: 'dias', header: 'Dias úteis', align: 'right', numeric: true, cell: (row) => String(row.businessDays) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={vacationTone(row.status)}>{vacationLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        approve ? (
          <span className="flex justify-end gap-2">
            {row.status === 'pedido' ? (
              <Btn size="sm" disabled={pending} onClick={() => { setDecisionTarget(row); setDecisionAction('aprovar'); setNote('') }}>
                Aprovar
              </Btn>
            ) : null}
            {row.status === 'pedido' ? (
              <Btn size="sm" tone="danger" disabled={pending} onClick={() => { setDecisionTarget(row); setDecisionAction('recusar'); setNote('') }}>
                Recusar
              </Btn>
            ) : null}
            {row.status === 'pedido' || row.status === 'aprovado' ? (
              <Btn size="sm" tone="neutral" disabled={pending} onClick={() => { setDecisionTarget(row); setDecisionAction('cancelar'); setNote('') }}>
                Cancelar
              </Btn>
            ) : null}
            {row.status === 'aprovado' ? (
              <Btn
                size="sm"
                tone="neutral"
                onClick={() => {
                  setMoving(row)
                  setStartsOn(row.startsOn)
                  setEndsOn(row.endsOn)
                }}
              >
                Remarcar
              </Btn>
            ) : null}
          </span>
        ) : null,
    },
  ]

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid flex-1 gap-3 md:grid-cols-2">
          <SearchField value={search} onChange={setSearch} placeholder="Pesquisar colaborador" ariaLabel="Pesquisar pedidos de férias" />
          <SelectField label="Estado" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as '' | VacationView['status'])}>
            <option value="">Todos</option>
            {(['pedido', 'aprovado', 'recusado', 'cancelado'] as const).map((item) => (
              <option key={item} value={item}>{vacationLabel(item)}</option>
            ))}
          </SelectField>
        </div>
        {approve ? <Btn onClick={() => setOpen(true)}>Pedir férias</Btn> : null}
      </div>
      <DataTable
        columns={columns}
        rows={(board?.requests ?? []).filter((row) => {
          if (statusFilter && row.status !== statusFilter) return false
          const needle = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
          return !needle || row.staffName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
        })}
        loading={board === null}
      />
      <Sheet open={open} title="Pedir férias" side="right" onClose={() => setOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              run(() => request({ data: { staffId, startsOn, endsOn } }), 'Pedido registado.')
            }}
          >
            <FormStack>
              <SearchableSelect
                label="Colaborador"
                value={staffId}
                onChange={setStaffId}
                placeholder="Escolha o colaborador"
                options={board.staff
                  .filter((person) => person.active)
                  .map((person) => ({
                    value: person.id,
                    label: `${person.fullName} · ${person.vacationLeft} + ${person.vacationPrevious} dias`,
                  }))}
              />
              <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
              <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Registar pedido
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet
        open={decisionTarget !== null}
        title={decisionAction === 'aprovar' ? 'Aprovar férias' : decisionAction === 'recusar' ? 'Recusar pedido' : 'Cancelar pedido'}
        side="right"
        onClose={() => setDecisionTarget(null)}
      >
        {decisionTarget ? (
          <FormStack>
            <p className="text-sm text-ink">
              {decisionTarget.staffName} · {formatIsoDate(decisionTarget.startsOn)} a {formatIsoDate(decisionTarget.endsOn)}
            </p>
            <Field label="Nota da decisão" value={note} onChange={(event) => setNote(event.target.value)} />
            <Btn
              type="button"
              disabled={pending}
              tone={decisionAction === 'recusar' ? 'danger' : 'primary'}
              onClick={() => {
                if (decisionAction === 'aprovar') void run(() => accept({ data: { requestId: decisionTarget.id, note } }), 'Férias aprovadas.')
                if (decisionAction === 'recusar') void run(() => refuse({ data: { requestId: decisionTarget.id, note } }), 'Pedido recusado.')
                if (decisionAction === 'cancelar') void run(() => cancel({ data: { requestId: decisionTarget.id, note } }), 'Pedido cancelado.')
              }}
            >
              Confirmar
            </Btn>
          </FormStack>
        ) : null}
      </Sheet>
      <Sheet open={moving !== null} title="Remarcar férias" side="right" onClose={() => setMoving(null)}>
        {moving ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              run(() => reschedule({ data: { requestId: moving.id, startsOn, endsOn } }), 'Férias remarcadas.')
            }}
          >
            <FormStack>
              <p className="text-sm text-ink">{moving.staffName}</p>
              <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
              <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Remarcar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
