import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, EmptyState, LoadingState, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { MonthNav } from '../../../ui/MonthNav.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import { SearchableSelect } from '../../../ui/SearchableSelect.tsx'
import type { AbsenceKind, AbsenceView, AdjustmentKind, AttendanceBoard, AttendanceView, ClosingLineView, OvertimeView } from '../schemas.ts'
import { formatEuros, formatIsoDate, formatMinutes, formatPtDateTime, parseWhole } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { ABSENCE_LABEL, closingLabel, closingTone, monthLabel, overtimeLabel, overtimeTone } from './labels.ts'
import { PrintMasthead, PrintSignatures, SheetPrintStyle } from './print.tsx'
import {
  adjustTimesheetFn,
  approveAttendanceFn,
  closeTimesheetFn,
  decideOvertimeFn,
  loadAttendanceFn,
  confirmMissedFn,
  confirmMissedBulkFn,
  reopenTimesheetFn,
  recordAbsenceFn,
  recordAttendanceFn,
  rectifyAttendanceFn,
  reviewAbsenceFn,
} from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

const SOURCE_LABEL = { manual: 'Manual', portaria: 'Portaria', ponto_kiosk: 'Quiosque', enfermaria: 'Enfermaria' } as const

function lisbonHHmm(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '08:00'
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${pick('hour')}:${pick('minute')}`
}

function lisbonDay(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

export function AttendancePanel({
  staffId: currentStaffId,
  manage,
  approveOvertime,
  closeSheet,
  salary,
}: {
  staffId: string
  manage: boolean
  approveOvertime: boolean
  closeSheet: boolean
  salary: boolean
}) {
  const load = useServerFn(loadAttendanceFn)
  const record = useServerFn(recordAttendanceFn)
  const approve = useServerFn(approveAttendanceFn)
  const rectify = useServerFn(rectifyAttendanceFn)
  const decide = useServerFn(decideOvertimeFn)
  const close = useServerFn(closeTimesheetFn)
  const absent = useServerFn(recordAbsenceFn)
  const confirmMissed = useServerFn(confirmMissedFn)
  const confirmMissedBulk = useServerFn(confirmMissedBulkFn)
  const reopen = useServerFn(reopenTimesheetFn)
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
  const [rectifyTarget, setRectifyTarget] = useState<AttendanceView | null>(null)
  const [rectifyIn, setRectifyIn] = useState('08:00')
  const [rectifyOut, setRectifyOut] = useState('')
  const [rectifyNextDay, setRectifyNextDay] = useState(false)
  const [rectifyBreak, setRectifyBreak] = useState('0')
  const [rectifyReason, setRectifyReason] = useState('')
  const [decisionReasons, setDecisionReasons] = useState<Record<string, string>>({})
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
  type AttendanceTab = 'pendencias' | 'registos' | 'extras' | 'ausencias' | 'fecho'
  const [activeTab, setActiveTab] = useState<AttendanceTab>('pendencias')
  const [recordSearch, setRecordSearch] = useState('')
  const [selectedDivergences, setSelectedDivergences] = useState<Set<string>>(new Set())
  const [reopenOpen, setReopenOpen] = useState(false)
  const [reopenReason, setReopenReason] = useState('')
  const [authorizerId, setAuthorizerId] = useState('')
  const [authorizerPassword, setAuthorizerPassword] = useState('')

  function openRectify(row: AttendanceView) {
    setRectifyTarget(row)
    setRectifyIn(lisbonHHmm(row.clockIn))
    setRectifyOut(row.clockOut ? lisbonHHmm(row.clockOut) : '')
    setRectifyNextDay(Boolean(row.clockOut && lisbonDay(row.clockOut) > lisbonDay(row.clockIn)))
    setRectifyBreak(String(row.breakMinutes))
    setRectifyReason(row.editReason ?? '')
  }

  function apply(result: { ok: true; board: AttendanceBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setOpen(false)
    setRectifyTarget(null)
    setAbsenceOpen(false)
    setAdjustOpen(false)
    setReopenOpen(false)
    setAuthorizerPassword('')
    setSelectedDivergences(new Set())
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

  const pendingApprovals = board ? board.records.filter((row) => row.approvalStatus === 'pendente_rh') : []
  const pendingAbsences = board ? board.absences.filter((row) => row.status === 'pendente') : []
  const visibleDivergences = board
    ? board.divergences.filter((row) => row.detail !== 'Hora manual por aprovar pelo RH' && row.detail !== 'Hora extra por aprovar')
    : []
  const missedDivergences = visibleDivergences.filter((row) => row.detail === 'Sem pica (divergência)')
  const pendingCount = pendingApprovals.length + pendingAbsences.length + visibleDivergences.length
  const divergenceKey = (row: { staffId: string; workDate: string; detail: string }) => `${row.staffId}:${row.workDate}:${row.detail}`

  const records: Array<DataTableColumn<AttendanceView>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    {
      key: 'entrada',
      header: 'Entrada',
      numeric: true,
      cell: (row) => (
        <span className="flex flex-col tabular-nums">
          <span>{formatPtDateTime(row.clockIn)}</span>
          {row.originalClockIn ? (
            <span className="text-xs text-mist">Orig.: {formatPtDateTime(row.originalClockIn)}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'saida',
      header: 'Saída',
      numeric: true,
      cell: (row) => (
        <span className="flex flex-col tabular-nums">
          <span>{row.clockOut ? formatPtDateTime(row.clockOut) : '—'}</span>
          {row.originalClockOut ? (
            <span className="text-xs text-mist">Orig.: {formatPtDateTime(row.originalClockOut)}</span>
          ) : null}
        </span>
      ),
    },
    { key: 'pausa', header: 'Pausa', align: 'right', numeric: true, cell: (row) => formatMinutes(row.breakMinutes) },
    { key: 'origem', header: 'Origem', cell: (row) => SOURCE_LABEL[row.source] },
    {
      key: 'marca',
      header: 'Estado',
      cell: (row) => {
        if (row.approvalStatus === 'pendente_rh') return <StatusBadge tone="warn">Pendente RH</StatusBadge>
        if (row.rectified) return <StatusBadge tone="warn">Retificado</StatusBadge>
        return '—'
      },
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        manage && board?.closing?.status !== 'fechado' ? (
          <Btn size="sm" tone="neutral" disabled={pending} onClick={() => openRectify(row)}>
            Ajustar
          </Btn>
        ) : null,
    },
  ]

  const extras: Array<DataTableColumn<OvertimeView>> = [
    { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
    { key: 'minutos', header: 'Duração', align: 'right', numeric: true, cell: (row) => formatMinutes(row.detectedMinutes) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={overtimeTone(row.status)}>{overtimeLabel(row.status)}</StatusBadge>,
    },
    {
      key: 'motivo',
      header: 'Motivo da decisão',
      cell: (row) => row.status === 'pendente_aprovacao' ? (
        <Field
          label={`Motivo para ${row.staffName}`}
          value={decisionReasons[row.id] ?? ''}
          onChange={(event) => setDecisionReasons((current) => ({ ...current, [row.id]: event.target.value }))}
        />
      ) : '—',
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        approveOvertime && row.status === 'pendente_aprovacao' ? (
          <span className="flex justify-end gap-2">
            <Btn
              size="sm"
              tone="ghost"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void decide({ data: { overtimeId: row.id, decision: 'aprovada', approvedMinutes: null, reason: decisionReasons[row.id] ?? '' } })
                  .then((result) => apply(result, 'Hora extra aprovada.'))
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Aprovar
            </Btn>
            <Btn
              size="sm"
              tone="neutral"
              disabled={pending}
              onClick={() => {
                setPending(true)
                setNotice(null)
                void decide({ data: { overtimeId: row.id, decision: 'rejeitada', approvedMinutes: null, reason: decisionReasons[row.id] ?? '' } })
                  .then((result) => apply(result, 'Hora extra recusada.'))
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              Recusar
            </Btn>
          </span>
        ) : null,
    },
  ]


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
        {board ? (
          <MonthNav
            year={board.refYear}
            month={board.refMonth}
            disabled={pending}
            onChange={(refYear, refMonth) => {
              setPending(true)
              void load({ data: { refYear, refMonth } })
                .then((result) => {
                  if (!result.ok) setNotice({ tone: 'danger', text: result.message })
                  else setBoard(result.board)
                })
                .finally(() => setPending(false))
            }}
            onReset={() => {
              const now = new Date()
              const refYear = now.getFullYear()
              const refMonth = now.getMonth() + 1
              setPending(true)
              void load({ data: { refYear, refMonth } })
                .then((result) => {
                  if (!result.ok) setNotice({ tone: 'danger', text: result.message })
                  else setBoard(result.board)
                })
                .finally(() => setPending(false))
            }}
          />
        ) : null}
        <div className="flex flex-wrap gap-2">
          {manage ? <Btn onClick={() => setOpen(true)}>Registar presença</Btn> : null}
          {manage ? (
            <Btn tone="neutral" onClick={() => setAbsenceOpen(true)}>
              Registar ausência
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
        <LoadingState>A carregar as presenças…</LoadingState>
      )}
      <div role="tablist" aria-label="Secções de presenças" className="flex gap-1 overflow-x-auto rounded-full bg-sand-muted p-1" data-print-hide>
        {([
          ['pendencias', `Pendências (${pendingCount})`],
          ['registos', `Registos do mês (${board?.records.length ?? 0})`],
          ['extras', `Horas extra (${board?.overtime.length ?? 0})`],
          ['ausencias', `Ausências (${board?.absences.length ?? 0})`],
          ['fecho', 'Fecho e acertos'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium whitespace-nowrap ${activeTab === id ? 'bg-sand text-pine shadow-sm ring-1 ring-line' : 'text-mist hover:text-ink'}`}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {activeTab === 'pendencias' ? (
      <>
      {pendingApprovals.length > 0 ? (
        <section
          aria-labelledby="ponto-pendente-rh"
          className="flex flex-col gap-3 rounded-xl border border-warn/40 bg-warn-subtle/40 p-4"
          data-print-hide
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 id="ponto-pendente-rh" className="text-base font-semibold text-ink">
                Registos da portaria pendentes de aprovação do RH
              </h3>
              <p className="text-xs text-mist">
                Valide ou ajuste os registos com hora manual antes de fechar a folha do período.
              </p>
            </div>
            <StatusBadge tone="warn">
              <span className="tabular-nums">{pendingApprovals.length}</span>{' '}
              {pendingApprovals.length === 1 ? 'pendente' : 'pendentes'}
            </StatusBadge>
          </div>
          <div className="flex flex-col gap-2">
            {pendingApprovals.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sand p-3"
              >
                <div className="flex min-w-60 flex-col gap-1 text-sm">
                  <p className="font-medium text-ink">
                    {row.staffName}{' '}
                    <span className="font-normal text-mist tabular-nums">· {formatIsoDate(row.workDate)}</span>
                  </p>
                  <p className="text-xs text-ink tabular-nums">
                    Entrada indicada: <strong>{formatPtDateTime(row.clockIn)}</strong>
                    {row.originalClockIn ? (
                      <span className="text-mist"> (sistema: {formatPtDateTime(row.originalClockIn)})</span>
                    ) : null}
                  </p>
                  {row.clockOut || row.originalClockOut ? (
                    <p className="text-xs text-ink tabular-nums">
                      Saída indicada: <strong>{row.clockOut ? formatPtDateTime(row.clockOut) : '—'}</strong>
                      {row.originalClockOut ? (
                        <span className="text-mist"> (sistema: {formatPtDateTime(row.originalClockOut)})</span>
                      ) : null}
                    </p>
                  ) : null}
                  {row.editReason ? (
                    <p className="text-xs text-mist">
                      Justificação: <span className="text-ink">{row.editReason}</span>
                    </p>
                  ) : null}
                </div>
                {manage ? (
                  <div className="flex flex-wrap gap-2">
                    <Btn
                      size="sm"
                      disabled={pending}
                      onClick={() => {
                        setPending(true)
                        setNotice(null)
                        void approve({ data: { attendanceId: row.id } })
                          .then((result) => apply(result, 'Registo de presença aprovado.'))
                          .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                          .finally(() => setPending(false))
                      }}
                    >
                      Aprovar
                    </Btn>
                    <Btn size="sm" tone="neutral" disabled={pending} onClick={() => openRectify(row)}>
                      Ajustar / Corrigir
                    </Btn>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {manage && board && board.absences.some((row) => row.status === 'pendente') ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Baixas e justificações pendentes</h3>
          {board.absences.filter((row) => row.status === 'pendente').map((row) => (
            <AbsenceReview key={row.id} row={row} pending={pending} onDone={(result, text) => apply(result, text)} onPending={setPending} />
          ))}
        </div>
      ) : null}
      {board ? (
        <section aria-labelledby="divergencias-titulo" className="flex flex-col gap-3" data-print-hide>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 id="divergencias-titulo" className="text-lg">Divergências ({visibleDivergences.length})</h3>
              <p className="text-sm text-mist">Uma linha por pessoa e dia. Selecione faltas para confirmar em massa.</p>
            </div>
            {manage && missedDivergences.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                <Btn tone="neutral" disabled={pending} onClick={() => setSelectedDivergences(new Set(missedDivergences.map(divergenceKey)))}>
                  Selecionar {missedDivergences.length} falta(s)
                </Btn>
                <Btn
                  disabled={pending || selectedDivergences.size === 0}
                  onClick={() => {
                    const items = missedDivergences.filter((row) => selectedDivergences.has(divergenceKey(row)))
                    setPending(true); setNotice(null)
                    void confirmMissedBulk({ data: { items: items.map((row) => ({ staffId: row.staffId, workDate: row.workDate })) } })
                      .then((result) => apply(result, `${items.length} falta(s) confirmada(s).`))
                      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                      .finally(() => setPending(false))
                  }}
                >
                  Confirmar selecionadas ({selectedDivergences.size})
                </Btn>
              </div>
            ) : null}
          </div>
          <DataTable
            density="compact"
            emptyMessage="Sem divergências neste período."
            columns={[
              { key: 'selecionar', header: 'Selecionar', cell: (row) => row.detail === 'Sem pica (divergência)' ? (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={selectedDivergences.has(divergenceKey(row))}
                    aria-label={`Selecionar falta de ${row.staffName} em ${formatIsoDate(row.workDate)}`}
                    onChange={(event) => setSelectedDivergences((current) => {
                      const next = new Set(current)
                      if (event.target.checked) next.add(divergenceKey(row)); else next.delete(divergenceKey(row))
                      return next
                    })}
                  />
                  Falta
                </label>
              ) : '—' },
              { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.workDate) },
              { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
              { key: 'detalhe', header: 'Divergência', cell: (row) => row.detail.startsWith('Entrada fora da escala')
                ? <StatusBadge tone="danger">{row.detail}</StatusBadge>
                : <StatusBadge tone="warn">{row.detail}</StatusBadge> },
              { key: 'acoes', header: '', align: 'right', cell: (row) => manage && row.detail === 'Sem pica (divergência)' ? (
                <Btn size="sm" tone="ghost" disabled={pending} onClick={() => {
                  setPending(true); setNotice(null)
                  void confirmMissed({ data: { staffId: row.staffId, workDate: row.workDate } })
                    .then((result) => apply(result, 'Falta confirmada.'))
                    .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                    .finally(() => setPending(false))
                }}>Confirmar falta</Btn>
              ) : null },
            ]}
            rows={visibleDivergences}
          />
        </section>
      ) : null}
      </>
      ) : null}
      {activeTab === 'registos' ? (
        <>
          <div data-print-hide>
            <SearchField value={recordSearch} onChange={setRecordSearch} placeholder="Pesquisar colaborador ou data" ariaLabel="Pesquisar registos de presença" />
          </div>
          {board ? (
            <div data-print-hide>
              <DataTable
                columns={records}
                rows={board.records.filter((row) => {
                  const needle = recordSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
                  return !needle || `${row.staffName} ${row.workDate} ${formatIsoDate(row.workDate)}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
                })}
                density="compact"
                loading={false}
                pageSize={25}
              />
            </div>
          ) : <div data-print-hide><LoadingState>A carregar as presenças…</LoadingState></div>}
        </>
      ) : null}
      {activeTab === 'extras' ? (board ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Horas extra</h3>
          <DataTable columns={extras} rows={board.overtime} density="compact" loading={false} />
        </div>
      ) : <div data-print-hide><LoadingState>A carregar horas extra…</LoadingState></div>) : null}
      {activeTab === 'ausencias' ? (board ? (
        <div className="flex flex-col gap-3" data-print-hide>
          <h3 className="text-lg">Ausências ({board.absences.length})</h3>
          <DataTable
            density="compact"
            emptyMessage="Sem ausências neste período."
            columns={[
              { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
              { key: 'inicio', header: 'Início', numeric: true, cell: (row) => formatIsoDate(row.startsOn) },
              { key: 'fim', header: 'Fim', numeric: true, cell: (row) => formatIsoDate(row.endsOn) },
              { key: 'tipo', header: 'Tipo', cell: (row) => ABSENCE_LABEL[row.kind] },
              { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={row.status === 'aprovada' ? 'success' : row.status === 'pendente' ? 'warn' : 'danger'}>{row.status}</StatusBadge> },
              { key: 'notas', header: 'Notas', cell: (row) => row.notes ?? '—' },
            ]}
            rows={board.absences}
          />
        </div>
      ) : <div data-print-hide><LoadingState>A carregar ausências…</LoadingState></div>) : null}
      {activeTab === 'fecho' ? (board ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg">{board.closing?.status === 'fechado' ? 'Recibo do fecho da folha' : 'Prévia do fecho da folha'}</h3>
              <p className="text-sm text-mist">
                {formatIsoDate(board.periodStart)} a {formatIsoDate(board.periodEnd)} · {board.closingPreview.length} colaborador(es)
                {board.closing?.status === 'fechado'
                  ? ` · fechada por ${board.closing.closedByName ?? '—'}${board.closing.closedAt ? ` em ${formatPtDateTime(board.closing.closedAt)}` : ''}`
                  : ' · confira valores e bloqueios antes de fechar'}
              </p>
              {board.closing && board.closing.reopenedCount > 0 ? (
                <p className="mt-1 text-sm text-warn">
                  Reaberta {board.closing.reopenedCount} vez(es)
                  {board.closing.lastReopenedByName ? ` por ${board.closing.lastReopenedByName}` : ''}
                  {board.closing.lastReopenReason ? `: ${board.closing.lastReopenReason}` : ''}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2" data-print-hide>
              {board.closing?.status === 'fechado' ? (
                <>
                  <Btn tone="neutral" onClick={() => window.print()}>Imprimir folha</Btn>
                  {closeSheet ? <Btn tone="neutral" onClick={() => setReopenOpen(true)}>Reabrir com duas autorizações</Btn> : null}
                </>
              ) : closeSheet ? (
                <Btn
                  disabled={pending || board.closingBlockers.length > 0}
                  onClick={() => {
                    setPending(true); setNotice(null)
                    void close({ data: { refYear: board.refYear, refMonth: board.refMonth } })
                      .then((result) => apply(result, 'Folha fechada.'))
                      .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                      .finally(() => setPending(false))
                  }}
                >
                  Fechar folha como recibo
                </Btn>
              ) : null}
            </div>
          </div>
          {board.closingBlockers.length > 0 ? (
            <Notice tone="warn">
              <p className="font-semibold">Ainda não pode fechar ({board.closingBlockers.length} bloqueio(s))</p>
              <ul className="mt-1 list-disc pl-5">
                {board.closingBlockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
              </ul>
            </Notice>
          ) : board.closing?.status !== 'fechado' ? (
            <Notice tone="success">Sem bloqueios. A prévia abaixo é o que fica gravado no fecho.</Notice>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-3" data-print-hide>
            <div className="rounded-xl border border-line bg-sand-muted p-4">
              <p className="text-xs font-semibold tracking-wider text-mist uppercase">Faltas injustificadas</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{board.closingPreview.reduce((sum, row) => sum + row.unjustifiedAbsenceDays, 0)} dia(s)</p>
            </div>
            <div className="rounded-xl border border-line bg-sand-muted p-4">
              <p className="text-xs font-semibold tracking-wider text-mist uppercase">Desconto das faltas</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{salary ? formatEuros(board.closingPreview.reduce((sum, row) => sum + (row.absenceDeductionCents ?? 0), 0)) : 'Sem permissão'}</p>
            </div>
            <div className="rounded-xl border border-line bg-pine-subtle p-4">
              <p className="text-xs font-semibold tracking-wider text-mist uppercase">Valor estimado total</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{salary ? formatEuros(board.closingPreview.reduce((sum, row) => sum + (row.estimatedCostCents ?? 0), 0)) : 'Sem permissão'}</p>
            </div>
          </div>
          <DataTable
            density="compact"
            emptyMessage="Sem colaboradores para fechar neste período."
            columns={[
              { key: 'nome', header: 'Colaborador', cell: (row) => row.staffName },
              { key: 'dias', header: 'Dias trabalhados', align: 'right', numeric: true, cell: (row) => String(row.daysWorked) },
              { key: 'normais', header: 'Normais', align: 'right', numeric: true, cell: (row) => formatMinutes(row.normalMinutes) },
              { key: 'noturnas', header: 'Noturnas', align: 'right', numeric: true, cell: (row) => formatMinutes(row.nightMinutes) },
              { key: 'extra', header: 'Extra aprovada', align: 'right', numeric: true, cell: (row) => formatMinutes(row.approvedOvertimeMin) },
              { key: 'ferias', header: 'Férias', align: 'right', numeric: true, cell: (row) => String(row.vacationDays) },
              { key: 'justificadas', header: 'Ausências justificadas', align: 'right', numeric: true, cell: (row) => String(row.justifiedAbsenceDays) },
              { key: 'faltas', header: 'Faltas injustificadas', align: 'right', numeric: true, cell: (row) => String(row.unjustifiedAbsenceDays) },
              ...(salary
                ? [
                    { key: 'desconto', header: 'Desconto da falta', align: 'right' as const, numeric: true, cell: (row: ClosingLineView) => row.absenceDeductionCents === null ? '—' : formatEuros(row.absenceDeductionCents) },
                    { key: 'custo', header: 'Valor estimado', align: 'right' as const, numeric: true, cell: (row: ClosingLineView) => row.estimatedCostCents === null ? '—' : formatEuros(row.estimatedCostCents) },
                  ]
                : []),
            ]}
            rows={board.closingPreview}
          />
          <p className="text-xs text-mist" data-print-hide>
            O desconto é uma estimativa pelo vencimento base e duração diária do turno. Fechou, fechou: reabrir exige outra pessoa autorizada, com a palavra-passe dela, e fica registado em auditoria.
          </p>
        </div>
      ) : <LoadingState>A carregar o fecho…</LoadingState>) : null}
      {activeTab === 'fecho' && board?.closing?.status === 'fechado' ? <PrintSignatures /> : null}
      <Sheet open={reopenOpen} title="Reabrir folha fechada" side="right" onClose={() => setReopenOpen(false)}>
        {board ? (
          <form onSubmit={(event) => {
            event.preventDefault()
            setPending(true); setNotice(null)
            void reopen({ data: {
              refYear: board.refYear, refMonth: board.refMonth, reason: reopenReason,
              authorizerStaffId: authorizerId, authorizerPassword,
            } })
              .then((result) => apply(result, 'Folha reaberta com duas autorizações e registo em auditoria.'))
              .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
              .finally(() => setPending(false))
          }}>
            <FormStack>
              <Notice tone="warn">Fechou, fechou. Só reabre com a sua autorização e a de outra pessoa com permissão para fechar a folha. Quem pediu, quem autorizou e o motivo ficam em auditoria.</Notice>
              <Field label="Motivo da reabertura" required value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} />
              <SearchableSelect
                label="Segunda pessoa autorizada"
                value={authorizerId}
                onChange={setAuthorizerId}
                placeholder="Escolha outra pessoa"
                options={board.staff.filter((person) => person.id !== currentStaffId).map((person) => ({ value: person.id, label: person.fullName }))}
              />
              <Field label="Palavra-passe da segunda pessoa" type="password" autoComplete="current-password" required value={authorizerPassword} onChange={(event) => setAuthorizerPassword(event.target.value)} />
              <Btn type="submit" disabled={pending || !authorizerId || reopenReason.trim().length < 3 || !authorizerPassword}>
                Reabrir folha
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
      <Sheet open={open} title="Registar presença" side="right" onClose={() => setOpen(false)}>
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
                .then((result) => apply(result, 'Presença registada.'))
                .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SearchableSelect
                label="Colaborador"
                value={staffId}
                onChange={setStaffId}
                placeholder="Escolha o colaborador"
                options={board.staff.map((person) => ({ value: person.id, label: person.fullName }))}
              />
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
              <SearchableSelect
                label="Colaborador"
                value={staffId}
                onChange={setStaffId}
                placeholder="Escolha o colaborador"
                options={board.staff.map((person) => ({ value: person.id, label: person.fullName }))}
              />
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
              <SearchableSelect
                label="Colaborador"
                value={staffId}
                onChange={setStaffId}
                placeholder="Escolha o colaborador"
                options={board.staff.map((person) => ({ value: person.id, label: person.fullName }))}
              />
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
      <Sheet
        open={rectifyTarget !== null}
        title="Ajustar / Corrigir presença"
        side="right"
        onClose={() => setRectifyTarget(null)}
      >
        {rectifyTarget ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const pause = parseWhole(rectifyBreak, 0, 600)
              if (pause === null) {
                setNotice({ tone: 'danger', text: 'a pausa é um número inteiro' })
                return
              }
              if (!rectifyReason.trim()) {
                setNotice({ tone: 'danger', text: 'indique o motivo do ajuste' })
                return
              }
              setPending(true)
              setNotice(null)
              void rectify({
                data: {
                  attendanceId: rectifyTarget.id,
                  clockInTime: rectifyIn,
                  clockOutTime: rectifyOut || null,
                  endsNextDay: rectifyNextDay,
                  breakMinutes: pause,
                  reason: rectifyReason.trim(),
                },
              })
                .then((result) => apply(result, 'Registo corrigido e aprovado.'))
                .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <p className="text-sm font-medium text-ink">
                {rectifyTarget.staffName}{' '}
                <span className="font-normal text-mist tabular-nums">· {formatIsoDate(rectifyTarget.workDate)}</span>
              </p>
              {rectifyTarget.originalClockIn || rectifyTarget.originalClockOut ? (
                <Notice tone="warn">
                  <span className="tabular-nums">
                    Hora original do sistema:{' '}
                    {rectifyTarget.originalClockIn ? formatPtDateTime(rectifyTarget.originalClockIn) : '—'}
                    {rectifyTarget.originalClockOut ? ` → ${formatPtDateTime(rectifyTarget.originalClockOut)}` : ''}
                  </span>
                </Notice>
              ) : null}
              <Field
                label="Entrada"
                type="time"
                className="tabular-nums"
                value={rectifyIn}
                onChange={(event) => setRectifyIn(event.target.value)}
              />
              <Field
                label="Saída"
                type="time"
                className="tabular-nums"
                value={rectifyOut}
                onChange={(event) => setRectifyOut(event.target.value)}
              />
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={rectifyNextDay}
                  onChange={(event) => setRectifyNextDay(event.target.checked)}
                />
                Saída no dia seguinte
              </label>
              <Field
                label="Pausa (minutos)"
                inputMode="numeric"
                className="tabular-nums"
                value={rectifyBreak}
                onChange={(event) => setRectifyBreak(event.target.value)}
              />
              <Field
                label="Motivo do ajuste"
                required
                maxLength={300}
                value={rectifyReason}
                onChange={(event) => setRectifyReason(event.target.value)}
              />
              <Btn type="submit" disabled={pending}>
                Guardar e aprovar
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
        <Btn tone="ghost" disabled={pending} onClick={() => send('aprovada')}>Aprovar</Btn>
        <Btn tone="neutral" disabled={pending} onClick={() => send('recusada')}>Recusar</Btn>
      </div>
    </div>
  )
}
