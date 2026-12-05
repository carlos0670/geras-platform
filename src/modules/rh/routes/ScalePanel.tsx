import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { CellCode, ScaleBoard, ScaleCellView, ShiftSwapView } from '../schemas.ts'
import { todayLisbon } from '../rules.ts'
import { formatIsoDate } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { CELL_LABEL, monthLabel, swapLabel, swapTone } from './labels.ts'
import { acceptSwapFn, confirmSwapFn, editScaleCellFn, loadScaleFn, proposeSwapFn, publishScaleFn, refuseSwapFn } from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

const CODES = Object.keys(CELL_LABEL) as CellCode[]

function currentMonth(): { year: number; month: number } {
  const today = todayLisbon()
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) }
}

export function ScalePanel({ manage, confirmSwap }: { manage: boolean; confirmSwap: boolean }) {
  const initial = currentMonth()
  const load = useServerFn(loadScaleFn)
  const edit = useServerFn(editScaleCellFn)
  const publish = useServerFn(publishScaleFn)
  const propose = useServerFn(proposeSwapFn)
  const accept = useServerFn(acceptSwapFn)
  const refuse = useServerFn(refuseSwapFn)
  const confirm = useServerFn(confirmSwapFn)
  const [year, setYear] = useState(initial.year)
  const [month, setMonth] = useState(initial.month)
  const [board, setBoard] = useState<ScaleBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)
  const [staffId, setStaffId] = useState('')
  const [workDate, setWorkDate] = useState(`${initial.year}-${String(initial.month).padStart(2, '0')}-01`)
  const [cellCode, setCellCode] = useState<CellCode>('M')
  const [reason, setReason] = useState('')
  const [swapOpen, setSwapOpen] = useState(false)
  const [colleagueId, setColleagueId] = useState('')

  function refresh(nextYear: number, nextMonth: number) {
    void load({ data: { year: nextYear, month: nextMonth } }).then((result) => {
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.message })
        return
      }
      setBoard(result.board)
    })
  }

  useEffect(() => {
    refresh(year, month)
    // O mês inicial carrega uma vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const columns: Array<DataTableColumn<ScaleCellView>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    { key: 'turno', header: 'Turno', cell: (row) => CELL_LABEL[row.cellCode] },
    {
      key: 'marca',
      header: 'Marca',
      cell: (row) => (row.rectified ? <StatusBadge tone="warn">Retificado</StatusBadge> : '—'),
    },
  ]

  const swaps: Array<DataTableColumn<ShiftSwapView>> = [
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    { key: 'de', header: 'De', cell: (row) => row.proposerName },
    { key: 'para', header: 'Com', cell: (row) => row.colleagueName },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={swapTone(row.status)}>{swapLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex justify-end gap-2">
          {manage && row.status === 'proposta' ? (
            <Btn size="sm" tone="neutral" disabled={pending} onClick={() => runSwap(() => accept({ data: { swapId: row.id } }), 'Aceitação registada.')}>
              Registar aceitação
            </Btn>
          ) : null}
          {manage && row.status === 'proposta' ? (
            <Btn size="sm" tone="danger" disabled={pending} onClick={() => runSwap(() => refuse({ data: { swapId: row.id } }), 'Troca recusada.')}>
              Recusar
            </Btn>
          ) : null}
          {confirmSwap && row.status === 'aceite' ? (
            <Btn size="sm" disabled={pending} onClick={() => runSwap(() => confirm({ data: { swapId: row.id } }), 'Troca confirmada.')}>
              Confirmar
            </Btn>
          ) : null}
        </span>
      ),
    },
  ]

  function runSwap(action: () => Promise<{ ok: true; board: ScaleBoard } | { ok: false; message: string }>, success: string) {
    setPending(true)
    setNotice(null)
    void action()
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setBoard(result.board)
        setNotice({ tone: 'success', text: success })
      })
      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
      .finally(() => setPending(false))
  }

  const monthValue = `${year}-${String(month).padStart(2, '0')}`

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="block text-sm text-ink">
          <span className="mb-1.5 block font-medium">Mês</span>
          <input
            type="month"
            className="h-10 rounded-lg border border-line bg-sand px-3 text-ink"
            value={monthValue}
            onChange={(event) => {
              const [nextYear, nextMonth] = event.target.value.split('-').map(Number)
              if (!nextYear || !nextMonth) return
              setYear(nextYear)
              setMonth(nextMonth)
              refresh(nextYear, nextMonth)
            }}
          />
        </label>
        <div className="flex items-center gap-2">
          {board ? <StatusBadge tone={board.status === 'publicado' ? 'brand' : 'neutral'}>{board.status === 'publicado' ? 'Publicado' : 'Rascunho'}</StatusBadge> : null}
          {manage ? (
            <Btn
              tone="neutral"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void publish({ data: { year, month } })
                  .then((result) => {
                    if (!result.ok) {
                      setNotice({ tone: 'danger', text: result.message })
                      return
                    }
                    setBoard(result.board)
                    setNotice({ tone: 'success', text: 'Escala publicada.' })
                  })
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Publicar escala
            </Btn>
          ) : null}
          {manage ? (
            <Btn
              onClick={() => {
                setOpen(true)
                setStaffId(board?.staff[0]?.id ?? '')
              }}
            >
              Marcar turno
            </Btn>
          ) : null}
        </div>
      </div>
      {board ? (
        <p className="text-sm text-mist">
          {monthLabel(year, month)}. A folha que inclui o dia 1 vai de {formatIsoDate(board.periodStart)} a {formatIsoDate(board.periodEnd)}. Até {board.retroactiveDays} dias atrás, indique o motivo.
        </p>
      ) : (
        <p className="text-mist">A carregar a escala.</p>
      )}
      {board ? <DataTable columns={columns} rows={board.cells} density="compact" /> : null}
      {board && board.swaps.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-lg">Trocas</h3>
          <DataTable columns={swaps} rows={board.swaps} density="compact" />
        </div>
      ) : null}
      {manage && board ? (
        <Btn tone="neutral" onClick={() => setSwapOpen(true)}>
          Propor troca
        </Btn>
      ) : null}
      <Sheet open={open} title="Marcar turno" side="right" onClose={() => setOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!staffId || !workDate) {
                setNotice({ tone: 'danger', text: 'escolha o colaborador e a data' })
                return
              }
              setPending(true)
              setNotice(null)
              void edit({ data: { year, month, staffId, workDate, cellCode, reason } })
                .then((result) => {
                  if (!result.ok) {
                    setNotice({ tone: 'danger', text: result.message })
                    return
                  }
                  setBoard(result.board)
                  setOpen(false)
                  setReason('')
                  setNotice({ tone: 'success', text: 'Turno marcado.' })
                })
                .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Colaborador" value={staffId} onChange={(event) => setStaffId(event.target.value)}>
                <option value="">Escolha o colaborador</option>
                {board.staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName}
                  </option>
                ))}
              </SelectField>
              <Field label="Data" type="date" value={workDate} onChange={(event) => setWorkDate(event.target.value)} />
              <SelectField label="Turno" value={cellCode} onChange={(event) => setCellCode(event.target.value as CellCode)}>
                {CODES.map((code) => (
                  <option key={code} value={code}>
                    {CELL_LABEL[code]}
                  </option>
                ))}
              </SelectField>
              <Field label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet open={swapOpen} title="Propor troca" side="right" onClose={() => setSwapOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              setPending(true)
              setNotice(null)
              void propose({ data: { proposerId: staffId, colleagueId, workDate } })
                .then((result) => {
                  if (!result.ok) {
                    setNotice({ tone: 'danger', text: result.message })
                    return
                  }
                  setBoard(result.board)
                  setSwapOpen(false)
                  setNotice({ tone: 'success', text: 'Troca proposta.' })
                })
                .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Colaborador" value={staffId} onChange={(event) => setStaffId(event.target.value)}>
                <option value="">Escolha o colaborador</option>
                {board.staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName}
                  </option>
                ))}
              </SelectField>
              <SelectField label="Colega" value={colleagueId} onChange={(event) => setColleagueId(event.target.value)}>
                <option value="">Escolha o colega</option>
                {board.staff.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName}
                  </option>
                ))}
              </SelectField>
              <Field label="Data" type="date" value={workDate} onChange={(event) => setWorkDate(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Propor
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
