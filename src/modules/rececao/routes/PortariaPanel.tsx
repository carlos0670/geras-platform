import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { DirectoryPerson, GateBoard, GateLine, WaitingVisit } from '../schemas.ts'
import { formatIsoDate, formatPtDateTime } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { kindLabel, personLabel, visitLabel } from './labels.ts'
import { closeGateFn, loadGateFn, openResidentGateFn, openStaffGateFn, openVisitGateFn } from './rececao-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type SheetMode = 'staff' | 'resident' | 'visit' | null

function personOption(person: DirectoryPerson): string {
  return person.detail ? `${person.name} · ${person.detail}` : person.name
}

function waitingOption(visit: WaitingVisit): string {
  return `${visit.visitorName} · ${visit.residentName} · ${kindLabel(visit.kind)} · ${formatPtDateTime(visit.scheduledAt)}`
}

export function PortariaPanel() {
  const load = useServerFn(loadGateFn)
  const openStaff = useServerFn(openStaffGateFn)
  const openResident = useServerFn(openResidentGateFn)
  const openVisit = useServerFn(openVisitGateFn)
  const closePass = useServerFn(closeGateFn)
  const [board, setBoard] = useState<GateBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [mode, setMode] = useState<SheetMode>(null)
  const [staffId, setStaffId] = useState('')
  const [residentId, setResidentId] = useState('')
  const [visitId, setVisitId] = useState('')
  const [note, setNote] = useState('')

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

  function apply(result: { ok: true; board: GateBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setFormError(result.message)
      return
    }
    setBoard(result.board)
    setMode(null)
    setNote('')
    setNotice({ tone: 'success', text: success })
  }

  function openMode(next: SheetMode) {
    setFormError(null)
    setNote('')
    setStaffId(board?.staff[0]?.id ?? '')
    setResidentId(board?.residents[0]?.id ?? '')
    setVisitId(board?.waiting[0]?.id ?? '')
    setMode(next)
  }

  const columns: Array<DataTableColumn<GateLine>> = [
    { key: 'nome', header: 'Nome', cell: (row) => row.personName },
    { key: 'tipo', header: 'Tipo', cell: (row) => personLabel(row.personKind) },
    { key: 'abertura', header: 'Abertura', numeric: true, cell: (row) => <span className="whitespace-nowrap">{formatPtDateTime(row.openedAt)}</span> },
    { key: 'fecho', header: 'Fecho', numeric: true, cell: (row) => <span className="whitespace-nowrap">{row.closedAt ? formatPtDateTime(row.closedAt) : '—'}</span> },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={row.closedAt ? 'neutral' : 'brand'}>{row.closedAt ? visitLabel('saiu') : visitLabel('entrou')}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        row.closedAt ? null : (
          <Btn
            size="sm"
            tone="neutral"
            disabled={pending}
            onClick={() => {
              setPending(true)
              setNotice(null)
              void closePass({ data: { passId: row.id } })
                .then((result) => {
                  if (!result.ok) {
                    setNotice({ tone: 'danger', text: result.message })
                    return
                  }
                  setBoard(result.board)
                  setNotice({ tone: 'success', text: 'Passagem fechada.' })
                })
                .finally(() => setPending(false))
            }}
          >
            Fechar
          </Btn>
        ),
    },
  ]

  const title = mode === 'staff' ? 'Abrir colaborador' : mode === 'resident' ? 'Saída de utente' : 'Visita aprovada'

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-mist">Folha de {board ? formatIsoDate(board.day) : 'hoje'}.</p>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={() => openMode('staff')}>Abrir colaborador</Btn>
          <Btn tone="neutral" onClick={() => openMode('resident')}>
            Saída de utente
          </Btn>
          <Btn tone="neutral" onClick={() => openMode('visit')}>
            Visita aprovada
          </Btn>
        </div>
      </div>
      {board ? <DataTable columns={columns} rows={board.passes} density="compact" /> : <p className="text-mist">A carregar a portaria.</p>}
      <Sheet open={mode !== null} title={title} side="right" onClose={() => setMode(null)}>
        {mode && board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (pending) return
              setPending(true)
              setFormError(null)
              const done = (result: { ok: true; board: GateBoard } | { ok: false; message: string }) => {
                apply(result, 'Passagem aberta.')
                setPending(false)
              }
              if (mode === 'staff') {
                if (!staffId) {
                  setFormError('escolha o colaborador')
                  setPending(false)
                  return
                }
                void openStaff({ data: { staffId, note } }).then(done)
                return
              }
              if (mode === 'resident') {
                if (!residentId) {
                  setFormError('escolha o utente')
                  setPending(false)
                  return
                }
                void openResident({ data: { residentId, note } }).then(done)
                return
              }
              if (!visitId) {
                setFormError('não há visita aprovada')
                setPending(false)
                return
              }
              void openVisit({ data: { visitId, note } }).then(done)
            }}
          >
            <FormStack>
              {formError ? <Notice>{formError}</Notice> : null}
              {mode === 'staff' ? (
                <SelectField label="Colaborador" value={staffId} onChange={(event) => setStaffId(event.target.value)}>
                  {board.staff.length === 0 ? <option value="">Sem colaboradores ativos</option> : null}
                  {board.staff.map((person) => (
                    <option key={person.id} value={person.id}>
                      {personOption(person)}
                    </option>
                  ))}
                </SelectField>
              ) : null}
              {mode === 'resident' ? (
                <SelectField label="Utente" value={residentId} onChange={(event) => setResidentId(event.target.value)}>
                  {board.residents.length === 0 ? <option value="">Sem utentes</option> : null}
                  {board.residents.map((person) => (
                    <option key={person.id} value={person.id}>
                      {personOption(person)}
                    </option>
                  ))}
                </SelectField>
              ) : null}
              {mode === 'visit' ? (
                <SelectField label="Visita aprovada" value={visitId} onChange={(event) => setVisitId(event.target.value)}>
                  {board.waiting.length === 0 ? <option value="">Sem visitas aprovadas</option> : null}
                  {board.waiting.map((visit) => (
                    <option key={visit.id} value={visit.id}>
                      {waitingOption(visit)}
                    </option>
                  ))}
                </SelectField>
              ) : null}
              <Field label="Nota" value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
              <Btn type="submit" disabled={pending}>
                Abrir passagem
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
