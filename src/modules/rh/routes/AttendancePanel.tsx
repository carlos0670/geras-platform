import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { AbsenceKind, AbsenceView, AdjustmentKind, AttendanceBoard, AttendanceView, ClosingLineView, OvertimeView } from '../schemas.ts'
import { formatEuros, formatIsoDate, formatMinutes, formatPtDateTime, parseWhole } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { ABSENCE_LABEL, closingLabel, closingTone, monthLabel, overtimeLabel, overtimeTone } from './labels.ts'
import { PrintMasthead, PrintSignatures, SheetPrintStyle } from './print.tsx'
import {
  adjustTimesheetFn,
  closeTimesheetFn,
  decideOvertimeFn,
  loadAttendanceFn,
  confirmMissedFn,
  recordAbsenceFn,
  recordAttendanceFn,
  reviewAbsenceFn,
} from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

const SOURCE_LABEL = { manual: 'Manual', portaria: 'Portaria', ponto_kiosk: 'Quiosque', enfermaria: 'Enfermaria' } as const

export function AttendancePanel({
  manage,
  approveOvertime,
  closeSheet,
  salary,
}: {
  manage: boolean
  approveOvertime: boolean
  closeSheet: boolean
  salary: boolean
}) {
  const load = useServerFn(loadAttendanceFn)
  const record = useServerFn(recordAttendanceFn)
  const decide = useServerFn(decideOvertimeFn)
  const close = useServerFn(closeTimesheetFn)
  const absent = useServerFn(recordAbsenceFn)
  const confirmMissed = useServerFn(confirmMissedFn)
  const adjust = useServerFn(adjustTimesheetFn)
  const [board, setBoard] = useState<AttendanceBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)
  const [staffId, setStaffId] = useState('')
  const [workDate, setWorkDate] = useState('')
  const [clockInTime, setClockInTime] = useState('07:00')
  const [clockOutTime, setClockOutTime] = useState('16:00')
  const [endsNextDay, setEndsNextDay] = useState(false)
  const [breakMinutes, setBreakMinutes] = useState('0')
  const [punchReason, setPunchReason] = useState('')
  const [decisionReason, setDecisionReason] = useState('')
  const [notes, setNotes] = useState('')
  const [adjustReason, setAdjustReason] = useState('')
  const [absenceOpen, setAbsenceOpen] = useState(false)
  const [startsOn, setStartsOn] = useState('')
  const [endsOn, setEndsOn] = useState('')
  const [kind, setKind] = useState<AbsenceKind>('falta_justificada')
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [originalDate, setOriginalDate] = useState('')
  const [delta, setDelta] = useState('0')
  const [adjustKind, setAdjustKind] = useState<AdjustmentKind>('normal')

  function apply(result: { ok: true; board: AttendanceBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setOpen(false)
    setAbsenceOpen(false)
    setAdjustOpen(false)
    setNotice({ tone: 'success', text: success })
  }

  useEffect(() => {
    let active = true
    void load({ data: { refYear: null, refMonth: null } }).then((result) => {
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

  const records: Array<DataTableColumn<AttendanceView>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    { key: 'entrada', header: 'Entrada', numeric: true, cell: (row) => formatPtDateTime(row.clockIn) },
    { key: 'saida', header: 'Saída', numeric: true, cell: (row) => (row.clockOut ? formatPtDateTime(row.clockOut) : '—') },
    { key: 'pausa', header: 'Pausa', align: 'right', numeric: true, cell: (row) => formatMinutes(row.breakMinutes) },
    { key: 'origem', header: 'Origem', cell: (row) => SOURCE_LABEL[row.source] },
    {
      key: 'marca',
      header: 'Marca',
      cell: (row) => (row.rectified ? <StatusBadge tone="warn">Retificado</StatusBadge> : '—'),
    },
  ]

  const extras: Array<DataTableColumn<OvertimeView>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    { key: 'minutos', header: 'Minutos', align: 'right', numeric: true, cell: (row) => formatMinutes(row.detectedMinutes) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={overtimeTone(row.status)}>{overtimeLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        approveOvertime && row.status === 'pendente_aprovacao' ? (
          <span className="flex justify-end gap-2">
            <Btn
              size="sm"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void decide({ data: { overtimeId: row.id, decision: 'aprovada', approvedMinutes: null, reason: decisionReason } })
                  .then((result) => apply(result, 'Hora extra aprovada.'))
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Aprovar
            </Btn>
            <Btn
              size="sm"
              tone="danger"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void decide({ data: { overtimeId: row.id, decision: 'rejeitada', approvedMinutes: null, reason: decisionReason } })
                  .then((result) => apply(result, 'Hora extra rejeitada.'))
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Rejeitar
            </Btn>
          </span>
        ) : null,
    },
  ]

  const monthValue = board ? `${board.refYear}-${String(board.refMonth).padStart(2, '0')}` : ''

  return (
    <div className="mt-6 flex max-w-full flex-col gap-4">
      <SheetPrintStyle />
      <PrintMasthead home={board?.home ?? null} />
      {board?.closing?.status === 'fechado' ? (
        <p className="hidden text-base font-semibold text-pine print:block">
          Folha de {monthLabel(board.refYear, board.refMonth)}, de {formatIsoDate(board.periodStart)} a {formatIsoDate(board.periodEnd)}
        </p>
      ) : null}
      {notice ? (
        <div data-print-hide>
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3" data-print-hide>
        <label className="block text-sm text-ink">
          <span className="mb-1.5 block font-medium">Folha</span>
          <input
            type="month"
            className="h-10 rounded-lg border border-line bg-sand px-3 text-ink"
            value={monthValue}
            onChange={(event) => {
              const [refYear, refMonth] = event.target.value.split('-').map(Number)
              if (!refYear || !refMonth) return
              setPending(true)
              void load({ data: { refYear, refMonth } })
                .then((result) => {
                  if (!result.ok) {
                    setNotice({ tone: 'danger', text: result.message })
                    return
                  }
                  setBoard(result.board)
                })
                .finally(() => setPending(false))
            }}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {manage ? <Btn onClick={() => setOpen(true)}>Registar ponto</Btn> : null}
          {manage ? (
            <Btn tone="neutral" onClick={() => setAbsenceOpen(true)}>
              Registar ausência
            </Btn>
          ) : null}
          {closeSheet && board && board.closing?.status !== 'fechado' ? (
            <Btn
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void close({ data: { refYear: board.refYear, refMonth: board.refMonth } })
                  .then((result) => apply(result, 'Folha fechada.'))
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Fechar folha
            </Btn>
          ) : null}
          {manage && board?.closing?.status === 'fechado' ? (
            <Btn tone="neutral" onClick={() => setAdjustOpen(true)}>
              Lançar acerto
            </Btn>
          ) : null}
        </div>
      </div>
      {board ? (
        <p className="text-sm text-mist" data-print-hide>
          Folha de {monthLabel(board.refYear, board.refMonth)}, de {formatIsoDate(board.periodStart)} a {formatIsoDate(board.periodEnd)}. Corte no dia {board.cutoffDay}. Tolerância de {board.toleranceMin} min.
          {board.closing ? <StatusBadge tone={closingTone(board.closing.status)}>{closingLabel(board.closing.status)}</StatusBadge> : null}
        </p>
      ) : (
        <p className="text-mist">A carregar o ponto.</p>
      )}
      {manage && board && board.absences.some((row) => row.status === 'pendente') ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Baixas e justificações pendentes</h3>
          {board.absences.filter((row) => row.status === 'pendente').map((row) => (
            <AbsenceReview key={row.id} row={row} pending={pending} onDone={(result, text) => apply(result, text)} onPending={setPending} />
          ))}
        </div>
      ) : null}
      {board && board.divergences.length > 0 ? (
        <div className="flex flex-col gap-3" data-print-hide>
          {(() => {
            const offScheduleAlerts = board.divergences.filter((item) => item.detail.startsWith('Entrada fora da escala'))
            const otherDivergences = board.divergences.filter((item) => !item.detail.startsWith('Entrada fora da escala'))
            return (
              <>
                {offScheduleAlerts.length > 0 ? (
                  <Notice tone="danger">
                    <p className="font-semibold">Avisos de entrada fora da escala</p>
                    <ul className="mt-1 flex flex-col gap-1">
                      {offScheduleAlerts.map((item) => (
                        <li key={`${item.workDate}-${item.staffId}-${item.detail}`} className="flex flex-wrap items-center gap-2">
                          <StatusBadge tone="danger">Fora da escala</StatusBadge>
                          <span>
                            {formatIsoDate(item.workDate)} · {item.staffName} · {item.detail}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Notice>
                ) : null}
                {otherDivergences.length > 0 ? (
                  <Notice tone="warn">
                    {otherDivergences.slice(0, 6).map((item) => (
                      <span key={`${item.workDate}-${item.staffName}-${item.detail}`} className="mr-3">
                        {formatIsoDate(item.workDate)} · {item.staffName} · {item.detail}
                        {manage && item.detail === 'Sem pica (divergência)' ? (
                          <Btn size="sm" tone="neutral" disabled={pending} onClick={() => {
                            setPending(true)
                            void confirmMissed({ data: { staffId: item.staffId, workDate: item.workDate } })
                              .then((result) => apply(result, 'Falta confirmada.'))
                              .finally(() => setPending(false))
                          }}>Confirmar falta</Btn>
                        ) : null}
                      </span>
                    ))}
                  </Notice>
                ) : null}
              </>
            )
          })()}
        </div>
      ) : null}
      {board ? (
        <div data-print-hide>
          <DataTable columns={records} rows={board.records} density="compact" />
        </div>
      ) : null}
      {board ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Horas extra</h3>
          <Field label="Motivo da decisão" value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} />
          <DataTable columns={extras} rows={board.overtime} density="compact" />
        </div>
      ) : null}
      {board && board.absences.length > 0 ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Ausências</h3>
          <DataTable
            density="compact"
            columns={[
              { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
              { key: 'inicio', header: 'Início', numeric: true, cell: (row) => formatIsoDate(row.startsOn) },
              { key: 'fim', header: 'Fim', numeric: true, cell: (row) => formatIsoDate(row.endsOn) },
              { key: 'tipo', header: 'Tipo', cell: (row) => ABSENCE_LABEL[row.kind] },
            ]}
            rows={board.absences}
          />
        </div>
      ) : null}
      {board?.closing && board.closing.lines.length > 0 ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg">Fecho</h3>
            {board.closing.status === 'fechado' ? (
              <Btn tone="neutral" onClick={() => window.print()}>
                Imprimir folha
              </Btn>
            ) : null}
          </div>
          <DataTable
            density="compact"
            columns={[
              { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
              { key: 'dias', header: 'Dias', align: 'right', numeric: true, cell: (row) => String(row.daysWorked) },
              { key: 'normais', header: 'Normais', align: 'right', numeric: true, cell: (row) => formatMinutes(row.normalMinutes) },
              { key: 'extra', header: 'Extra aprovada', align: 'right', numeric: true, cell: (row) => formatMinutes(row.approvedOvertimeMin) },
              { key: 'ferias', header: 'Férias', align: 'right', numeric: true, cell: (row) => String(row.vacationDays) },
              ...(salary
                ? [
                    {
                      key: 'custo',
                      header: 'Custo estimado',
                      align: 'right' as const,
                      numeric: true,
                      cell: (row: ClosingLineView) => (row.estimatedCostCents === null ? '—' : formatEuros(row.estimatedCostCents)),
                    },
                  ]
                : []),
            ]}
            rows={board.closing.lines}
          />
        </div>
      ) : null}
      {board?.closing?.status === 'fechado' ? <PrintSignatures /> : null}
      <Sheet open={open} title="Registar ponto" side="right" onClose={() => setOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const pause = parseWhole(breakMinutes, 0, 600)
              if (pause === null) {
                setNotice({ tone: 'danger', text: 'a pausa é um número inteiro' })
                return
              }
              setPending(true)
              setNotice(null)
              void record({
                data: {
                  staffId,
                  workDate,
                  clockInTime,
                  clockOutTime: clockOutTime || null,
                  endsNextDay,
                  breakMinutes: pause,
                  reason: punchReason,
                },
              })
                .then((result) => apply(result, 'Ponto registado.'))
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
              <Field label="Entrada" type="time" value={clockInTime} onChange={(event) => setClockInTime(event.target.value)} />
              <Field label="Saída" type="time" value={clockOutTime} onChange={(event) => setClockOutTime(event.target.value)} />
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={endsNextDay} onChange={(event) => setEndsNextDay(event.target.checked)} />
                Saída no dia seguinte
              </label>
              <Field label="Pausa (minutos)" inputMode="numeric" value={breakMinutes} onChange={(event) => setBreakMinutes(event.target.value)} />
              <Field label="Motivo" value={punchReason} onChange={(event) => setPunchReason(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet open={absenceOpen} title="Registar ausência" side="right" onClose={() => setAbsenceOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              setPending(true)
              setNotice(null)
              void absent({ data: { staffId, startsOn, endsOn, kind, notes } })
                .then((result) => apply(result, 'Ausência registada.'))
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
              <SelectField label="Tipo" value={kind} onChange={(event) => setKind(event.target.value as AbsenceKind)}>
                {(Object.keys(ABSENCE_LABEL) as AbsenceKind[]).map((item) => (
                  <option key={item} value={item}>
                    {ABSENCE_LABEL[item]}
                  </option>
                ))}
              </SelectField>
              <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
              <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
              <Field label="Notas" value={notes} onChange={(event) => setNotes(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet open={adjustOpen} title="Acerto do ciclo seguinte" side="right" onClose={() => setAdjustOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const deltaMinutes = Number(delta)
              if (!Number.isInteger(deltaMinutes)) {
                setNotice({ tone: 'danger', text: 'os minutos são um inteiro' })
                return
              }
              setPending(true)
              setNotice(null)
              void adjust({ data: { staffId, originalDate, deltaMinutes, kind: adjustKind, reason: adjustReason } })
                .then((result) => apply(result, 'Acerto lançado.'))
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
              <Field label="Data original" type="date" value={originalDate} onChange={(event) => setOriginalDate(event.target.value)} />
              <Field label="Minutos" value={delta} onChange={(event) => setDelta(event.target.value)} />
              <SelectField label="Tipo" value={adjustKind} onChange={(event) => setAdjustKind(event.target.value as AdjustmentKind)}>
                <option value="normal">Normal</option>
                <option value="noturno">Noturno</option>
                <option value="extra">Extra</option>
                <option value="feriado">Feriado</option>
                <option value="falta">Falta</option>
              </SelectField>
              <Field label="Motivo" value={adjustReason} onChange={(event) => setAdjustReason(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Lançar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}

function AbsenceReview({
  row,
  pending,
  onDone,
  onPending,
}: {
  row: AbsenceView
  pending: boolean
  onDone: (result: { ok: true; board: AttendanceBoard } | { ok: false; message: string }, text: string) => void
  onPending: (value: boolean) => void
}) {
  const review = useServerFn(reviewAbsenceFn)
  const [startsOn, setStartsOn] = useState(row.startsOn)
  const [endsOn, setEndsOn] = useState(row.endsOn)
  const [kind, setKind] = useState<AbsenceKind>(row.kind)
  const [notes, setNotes] = useState(row.notes ?? '')
  const [decisionNote, setDecisionNote] = useState('')
  function send(decision: 'aprovada' | 'recusada') {
    onPending(true)
    void review({ data: { absenceId: row.id, decision, startsOn, endsOn, kind, notes, decisionNote } })
      .then((result) => onDone(result, decision === 'aprovada' ? 'Baixa aprovada.' : 'Baixa recusada.'))
      .finally(() => onPending(false))
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line p-3">
      <p className="text-sm">{row.staffName}</p>
      {row.attachmentUrl ? <a className="text-sm font-medium text-pine" href={row.attachmentUrl}>Ver comprovativo</a> : null}
      <Field label="Início" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
      <Field label="Fim" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
      <SelectField label="Tipo" value={kind} onChange={(event) => setKind(event.target.value as AbsenceKind)}>
        <option value="baixa_medica">Baixa médica</option>
        <option value="falta_justificada">Falta justificada</option>
        <option value="falta_injustificada">Falta</option>
        <option value="licenca">Licença</option>
      </SelectField>
      <Field label="Notas" value={notes} onChange={(event) => setNotes(event.target.value)} />
      <Field label="Motivo da decisão" value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} />
      <div className="flex gap-2">
        <Btn disabled={pending} onClick={() => send('aprovada')}>Aprovar</Btn>
        <Btn tone="danger" disabled={pending} onClick={() => send('recusada')}>Recusar</Btn>
      </div>
    </div>
  )
}
