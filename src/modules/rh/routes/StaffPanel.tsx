import { useEffect, useMemo, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { ChevronLeft, ChevronRight, Printer } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { ContractType, IssuedStaffAccess, ShiftCode, StaffAttendanceSheet, StaffBoard, StaffMember } from '../schemas.ts'
import { todayLisbon } from '../rules.ts'
import { readDraft, writeDraft } from './draft.ts'
import { eurosToCents, formatEuros, formatIsoDate, formatMinutes, formatPtDateTime, formatPtTime, parseWhole } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { CELL_LABEL, CONTRACT_LABEL, closingLabel, closingTone, monthLabel, sessionLabel } from './labels.ts'
import { PortraitSheetPrintStyle, PortraitSignatures, PrintMasthead } from './print.tsx'
import { deactivateStaffFn, issueStaffAccessFn, loadStaffAttendanceSheetFn, loadStaffFn, resetStaffPdaPinFn, saveStaffFn } from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type StatusFilter = 'ativos' | 'inativos' | 'todos'
type ShiftFilter = 'todos' | ShiftCode | 'rotativo'

type StaffDraft = {
  id: string | null
  fullName: string
  badgeCode: string
  roleId: string
  hiredOn: string
  jobTitle: string
  contractType: ContractType | ''
  phone: string
  email: string
  taxId: string
  socialSecurityId: string
  defaultShift: ShiftCode | ''
  dailyShiftMinutes: number
  vacationLeft: string
  vacationPrevious: string
  salary: string
  username: string
  birthDate: string
  workAccess: boolean
  personalAccess: boolean
  loginState: StaffMember['loginState']
  temporaryPasswordExpiresAt: string | null
  pinState: StaffMember['pinState']
  terminatedOn: string
  terminationReason: string
  active: boolean
  activeSessions: number
}

const DRAFT_SLOT = 'staff-new'
const SHIFTS: ShiftCode[] = ['M', 'T', 'N', 'D', 'G']
const SHIFT_HOURS = [
  { minutes: 240, label: '4 h' },
  { minutes: 360, label: '6 h' },
  { minutes: 480, label: '8 h' },
  { minutes: 600, label: '10 h' },
  { minutes: 720, label: '12 h' },
] as const

function emptyDraft(): StaffDraft {
  return {
    id: null,
    fullName: '',
    badgeCode: '',
    roleId: '',
    hiredOn: todayLisbon(),
    jobTitle: '',
    contractType: '',
    phone: '',
    email: '',
    taxId: '',
    socialSecurityId: '',
    defaultShift: '',
    dailyShiftMinutes: 480,
    vacationLeft: '22',
    vacationPrevious: '0',
    salary: '',
    username: '',
    birthDate: '',
    workAccess: true,
    personalAccess: true,
    loginState: 'sem_login',
    temporaryPasswordExpiresAt: null,
    pinState: 'por_definir',
    terminatedOn: todayLisbon(),
    terminationReason: '',
    active: true,
    activeSessions: 0,
  }
}

function draftFrom(member: StaffMember): StaffDraft {
  return {
    id: member.id,
    fullName: member.fullName,
    badgeCode: member.badgeCode,
    roleId: member.roleId,
    hiredOn: member.hiredOn,
    jobTitle: member.jobTitle ?? '',
    contractType: member.contractType ?? '',
    phone: member.phone ?? '',
    email: member.email ?? '',
    taxId: member.taxId ?? '',
    socialSecurityId: member.socialSecurityId ?? '',
    defaultShift: member.defaultShift ?? '',
    dailyShiftMinutes: member.dailyShiftMinutes,
    vacationLeft: String(member.vacationLeft),
    vacationPrevious: String(member.vacationPrevious),
    salary: member.baseSalaryCents === null ? '' : formatEuros(member.baseSalaryCents).replace(' €', ''),
    username: member.username ?? '',
    birthDate: member.birthDate ?? '',
    workAccess: member.workAccess,
    personalAccess: member.personalAccess,
    loginState: member.loginState,
    temporaryPasswordExpiresAt: member.temporaryPasswordExpiresAt,
    pinState: member.pinState,
    terminatedOn: todayLisbon(),
    terminationReason: '',
    active: member.active,
    activeSessions: member.activeSessions,
  }
}

export function StaffPanel({ staffId, manage, salary }: { staffId: string; manage: boolean; salary: boolean }) {
  const load = useServerFn(loadStaffFn)
  const save = useServerFn(saveStaffFn)
  const issueAccess = useServerFn(issueStaffAccessFn)
  const resetPin = useServerFn(resetStaffPdaPinFn)
  const deactivate = useServerFn(deactivateStaffFn)
  const loadSheet = useServerFn(loadStaffAttendanceSheetFn)
  const [board, setBoard] = useState<StaffBoard | null>(null)
  const [editor, setEditor] = useState<StaffDraft | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [shiftFilter, setShiftFilter] = useState<ShiftFilter>('todos')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ativos')
  const [sheetStaffId, setSheetStaffId] = useState<string | null>(null)
  const [sheetYear, setSheetYear] = useState<number | null>(null)
  const [sheetMonth, setSheetMonth] = useState<number | null>(null)
  const [sheet, setSheet] = useState<StaffAttendanceSheet | null>(null)
  const [sheetLoading, setSheetLoading] = useState(false)
  const [issuedAccess, setIssuedAccess] = useState<IssuedStaffAccess | null>(null)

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

  useEffect(() => {
    if (!sheetStaffId) {
      setSheet(null)
      return
    }
    let active = true
    setSheetLoading(true)
    setNotice(null)
    void loadSheet({ data: { staffId: sheetStaffId, refYear: sheetYear, refMonth: sheetMonth } })
      .then((result) => {
        if (!active) return
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setSheet(result.sheet)
        setSheetYear(result.sheet.refYear)
        setSheetMonth(result.sheet.refMonth)
      })
      .finally(() => {
        if (active) setSheetLoading(false)
      })
    return () => {
      active = false
    }
  }, [loadSheet, sheetMonth, sheetStaffId, sheetYear])

  function openSheet(targetId: string) {
    setSheetYear(null)
    setSheetMonth(null)
    setSheetStaffId(targetId)
  }

  function stepSheetMonth(delta: -1 | 1) {
    if (sheetYear === null || sheetMonth === null) return
    const nextMonth = sheetMonth + delta
    if (nextMonth < 1) {
      setSheetYear(sheetYear - 1)
      setSheetMonth(12)
      return
    }
    if (nextMonth > 12) {
      setSheetYear(sheetYear + 1)
      setSheetMonth(1)
      return
    }
    setSheetMonth(nextMonth)
  }

  function openNew() {
    const saved = readDraft(staffId, DRAFT_SLOT)
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as StaffDraft
        if (!SHIFT_HOURS.some((item) => item.minutes === parsed.dailyShiftMinutes)) parsed.dailyShiftMinutes = 480
        parsed.birthDate ??= ''
        parsed.workAccess ??= true
        parsed.personalAccess ??= true
        parsed.loginState ??= 'sem_login'
        parsed.temporaryPasswordExpiresAt ??= null
        parsed.pinState ??= 'por_definir'
        setEditor(parsed)
        return
      } catch {
        writeDraft(staffId, DRAFT_SLOT, '')
      }
    }
    setEditor(emptyDraft())
  }

  function update(next: StaffDraft) {
    setEditor(next)
    if (!next.id) writeDraft(staffId, DRAFT_SLOT, JSON.stringify(next))
  }

  const filteredStaff = useMemo(() => {
    const rows = board?.staff ?? []
    const needle = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    return rows.filter((row) => {
      if (statusFilter === 'ativos' && !row.active) return false
      if (statusFilter === 'inativos' && row.active) return false
      if (roleFilter && row.roleId !== roleFilter) return false
      if (shiftFilter === 'rotativo' && row.defaultShift !== null) return false
      if (shiftFilter !== 'todos' && shiftFilter !== 'rotativo' && row.defaultShift !== shiftFilter) return false
      if (needle) {
        const hay = `${row.fullName} ${row.badgeCode}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [board?.staff, roleFilter, search, shiftFilter, statusFilter])

  const columns: Array<DataTableColumn<StaffMember>> = [
    { key: 'nome', header: 'Nome', cell: (row) => row.fullName },
    { key: 'cracha', header: 'Crachá', cell: (row) => row.badgeCode },
    { key: 'perfil', header: 'Perfil', cell: (row) => row.roleName },
    { key: 'admissao', header: 'Admissão', numeric: true, cell: (row) => formatIsoDate(row.hiredOn) },
    {
      key: 'ferias',
      header: 'Férias',
      numeric: true,
      cell: (row) => `${row.vacationLeft} + ${row.vacationPrevious}`,
    },
    ...(salary
      ? [
          {
            key: 'salario',
            header: 'Vencimento',
            align: 'right' as const,
            numeric: true,
            cell: (row: StaffMember) => (row.baseSalaryCents === null ? '—' : formatEuros(row.baseSalaryCents)),
          },
        ]
      : []),
    { key: 'sessoes', header: 'Sessões', cell: (row) => sessionLabel(row.activeSessions) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Ativo' : 'Inativo'}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex justify-end gap-2">
          <Btn size="sm" tone="neutral" onClick={() => openSheet(row.id)}>
            Folha de Presença
          </Btn>
          <Btn size="sm" tone="neutral" onClick={() => setEditor(draftFrom(row))}>
            Ficha
          </Btn>
        </span>
      ),
    },
  ]

  if (sheetStaffId) {
    return (
      <div className="mt-6 flex flex-col gap-4 print:mt-0 print:gap-0">
        <PortraitSheetPrintStyle />
        {notice ? (
          <div data-print-hide className="print:hidden">
            <Notice tone={notice.tone}>{notice.text}</Notice>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden" data-print-hide>
          <div className="flex flex-wrap items-center gap-3">
            <Btn size="sm" tone="neutral" onClick={() => setSheetStaffId(null)}>
              Voltar à lista
            </Btn>
            <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-sand p-1">
              <button
                type="button"
                aria-label="Mês anterior"
                className="inline-flex size-8 items-center justify-center rounded-md text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine"
                onClick={() => stepSheetMonth(-1)}
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                title="Voltar ao ciclo atual"
                aria-live="polite"
                className="min-w-36 rounded-md px-3 py-1 text-center text-sm font-medium capitalize text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine tabular-nums"
                onClick={() => {
                  setSheetYear(null)
                  setSheetMonth(null)
                }}
              >
                {sheet ? monthLabel(sheet.refYear, sheet.refMonth) : 'A carregar...'}
              </button>
              <button
                type="button"
                aria-label="Mês seguinte"
                className="inline-flex size-8 items-center justify-center rounded-md text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine"
                onClick={() => stepSheetMonth(1)}
              >
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            </div>
            {sheet ? (
              <span className="text-sm text-mist tabular-nums">
                Período: {formatIsoDate(sheet.periodStart)} a {formatIsoDate(sheet.periodEnd)}
              </span>
            ) : null}
          </div>
          <Btn tone="primary" disabled={!sheet || sheetLoading} onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden="true" />
            Imprimir A4
          </Btn>
        </div>

        {sheetLoading && !sheet ? (
          <p className="text-mist">A carregar folha de presença...</p>
        ) : sheet ? (
          <article className="attendance-a4-sheet rounded-xl border border-line bg-sand p-6 text-ink">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
              <div>
                <PrintMasthead home={sheet.home} alwaysShow />
                <h2 className="text-base font-semibold text-pine">Folha Individual de Presença</h2>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <span className="text-mist">Colaborador</span>
                <span className="font-semibold text-ink">{sheet.staff.fullName}</span>
                <span className="text-mist">N.º de crachá</span>
                <span className="font-medium tabular-nums">{sheet.staff.badgeCode}</span>
                <span className="text-mist">Função / Cargo</span>
                <span className="font-medium">{sheet.staff.jobTitle?.trim() || sheet.staff.roleName}</span>
                <span className="text-mist">Mês / Período</span>
                <span className="font-medium capitalize tabular-nums">
                  {monthLabel(sheet.refYear, sheet.refMonth)} ({formatIsoDate(sheet.periodStart)} a {formatIsoDate(sheet.periodEnd)})
                </span>
                <span className="text-mist">Estado do ciclo</span>
                <span>
                  {sheet.closingStatus ? (
                    <StatusBadge tone={closingTone(sheet.closingStatus)}>{closingLabel(sheet.closingStatus)}</StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">Aberto</StatusBadge>
                  )}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-sand-muted text-mist">
                    <th scope="col" className="px-2 py-2 font-medium">Data</th>
                    <th scope="col" className="px-2 py-2 font-medium">Turno</th>
                    <th scope="col" className="px-2 py-2 font-medium">Entrada</th>
                    <th scope="col" className="px-2 py-2 font-medium">Saída</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Intervalo</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Trabalhadas</th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">Extras aprov.</th>
                    <th scope="col" className="px-2 py-2 font-medium">Faltas / Observações</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.days.map((day) => (
                    <tr key={day.workDate} className="border-b border-line/60">
                      <th scope="row" className="whitespace-nowrap px-2 py-1.5 font-normal tabular-nums">
                        {formatIsoDate(day.workDate)} <span className="text-mist">({day.weekdayLabel})</span>
                      </th>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        {day.plannedCell ? CELL_LABEL[day.plannedCell] : '—'}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">
                        {day.clockIn ? formatPtTime(day.clockIn) : '—'}
                        {day.originalClockIn ? (
                          <span className="ml-1 text-[10px] text-mist">(orig. {formatPtTime(day.originalClockIn)})</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">
                        {day.clockOut ? formatPtTime(day.clockOut) : '—'}
                        {day.originalClockOut ? (
                          <span className="ml-1 text-[10px] text-mist">(orig. {formatPtTime(day.originalClockOut)})</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                        {day.breakMinutes > 0 ? formatMinutes(day.breakMinutes) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                        {day.workedMinutes > 0 ? formatMinutes(day.workedMinutes) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                        {day.approvedOvertimeMinutes > 0 ? formatMinutes(day.approvedOvertimeMinutes) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-ink">
                        {day.observations ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-ink bg-sand-muted font-semibold">
                    <td colSpan={4} className="px-2 py-2">
                      Totais do período —{' '}
                      <span className="tabular-nums">{sheet.totals.daysWorked}</span>{' '}
                      {sheet.totals.daysWorked === 1 ? 'dia trabalhado' : 'dias trabalhados'}
                    </td>
                    <td className="px-2 py-2 text-right">—</td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatMinutes(sheet.totals.totalWorkedMinutes)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {formatMinutes(sheet.totals.totalApprovedOvertimeMinutes)}
                    </td>
                    <td className="px-2 py-2 font-normal tabular-nums">
                      Férias: {sheet.totals.vacationDays} · Justif.: {sheet.totals.justifiedAbsenceDays} · Injustif.:{' '}
                      {sheet.totals.unjustifiedAbsenceDays}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <PortraitSignatures />
          </article>
        ) : null}
      </div>
    )
  }

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-mist">Fichas, saldo de férias, folhas individuais e sessões do lar.</p>
        {manage ? <Btn onClick={openNew}>Admitir colaborador</Btn> : null}
      </div>
      {board ? (
        <search className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-sand p-3" aria-label="Filtrar colaboradores">
          <div className="min-w-60 flex-1">
            <Field
              id="staff-search"
              label="Pesquisar"
              size="sm"
              placeholder="Nome ou n.º de crachá..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="w-48">
            <SelectField
              id="staff-role-filter"
              label="Perfil / Função"
              value={roleFilter}
              onChange={(event) => setRoleFilter(event.target.value)}
            >
              <option value="">Todos os perfis</option>
              {board.roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="w-48">
            <SelectField
              id="staff-shift-filter"
              label="Turno padrão"
              value={shiftFilter}
              onChange={(event) => setShiftFilter(event.target.value as ShiftFilter)}
            >
              <option value="todos">Todos os turnos</option>
              {SHIFTS.map((shift) => (
                <option key={shift} value={shift}>
                  {shift} — {CELL_LABEL[shift]}
                </option>
              ))}
              <option value="rotativo">Sem fixo / rotativo</option>
            </SelectField>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Estado</span>
            <div role="group" aria-label="Filtrar por estado" className="inline-flex gap-1">
              {([
                { id: 'ativos', label: 'Ativos' },
                { id: 'inativos', label: 'Inativos' },
                { id: 'todos', label: 'Todos' },
              ] as const).map((item) => (
                <Btn
                  key={item.id}
                  size="sm"
                  tone={statusFilter === item.id ? 'primary' : 'neutral'}
                  aria-pressed={statusFilter === item.id}
                  onClick={() => setStatusFilter(item.id)}
                >
                  {item.label}
                </Btn>
              ))}
            </div>
          </div>
        </search>
      ) : null}
      {board ? (
        <DataTable columns={columns} rows={filteredStaff} />
      ) : (
        <p className="text-mist">A carregar colaboradores...</p>
      )}
      <Sheet open={editor !== null} title={editor?.id ? 'Ficha do colaborador' : 'Admitir colaborador'} side="right" onClose={() => setEditor(null)}>
        {editor && board ? (
          <div>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                if (!manage) return
                const vacationLeft = parseWhole(editor.vacationLeft, 0, 30)
                const vacationPrevious = parseWhole(editor.vacationPrevious, 0, 30)
                if (vacationLeft === null || vacationPrevious === null) {
                  setNotice({ tone: 'danger', text: 'as férias são um número inteiro até 30' })
                  return
                }
                const salaryCents = editor.salary.trim() ? eurosToCents(editor.salary) : null
                if (salary && editor.salary.trim() && salaryCents === null) {
                  setNotice({ tone: 'danger', text: 'vencimento inválido' })
                  return
                }
                if (!editor.roleId) {
                  setNotice({ tone: 'danger', text: 'escolha o perfil' })
                  return
                }
                setPending(true)
                setNotice(null)
                void save({
                  data: {
                    id: editor.id,
                    roleId: editor.roleId,
                    badgeCode: editor.badgeCode,
                    fullName: editor.fullName,
                    taxId: editor.taxId,
                    socialSecurityId: editor.socialSecurityId,
                    phone: editor.phone,
                    email: editor.email,
                    jobTitle: editor.jobTitle,
                    contractType: editor.contractType || null,
                    hiredOn: editor.hiredOn,
                    defaultShift: editor.defaultShift || null,
                    dailyShiftMinutes: editor.dailyShiftMinutes,
                    vacationLeft,
                    vacationPrevious,
                    baseSalaryCents: salary ? salaryCents : null,
                    username: editor.username,
                    birthDate: editor.birthDate,
                    workAccess: editor.workAccess,
                    personalAccess: editor.personalAccess,
                  },
                })
                  .then((result) => {
                    if (!result.ok) {
                      setNotice({ tone: 'danger', text: result.message })
                      return
                    }
                    setBoard(result.board)
                    setEditor(null)
                    writeDraft(staffId, DRAFT_SLOT, '')
                    if (result.board.issuedAccess) {
                      setIssuedAccess(result.board.issuedAccess)
                      setNotice({ tone: 'success', text: 'Ficha guardada e acesso criado.' })
                    } else {
                      setNotice({ tone: 'success', text: 'Ficha guardada.' })
                    }
                  })
                  .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                  .finally(() => setPending(false))
              }}
            >
              <FormStack>
                <Field label="Nome" value={editor.fullName} onChange={(event) => update({ ...editor, fullName: event.target.value })} />
                <Field label="Crachá" value={editor.badgeCode} onChange={(event) => update({ ...editor, badgeCode: event.target.value })} />
                <SelectField label="Perfil" value={editor.roleId} onChange={(event) => update({ ...editor, roleId: event.target.value })}>
                  <option value="">Escolha o perfil</option>
                  {board.roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </SelectField>
                <Field label="Admissão" type="date" value={editor.hiredOn} onChange={(event) => update({ ...editor, hiredOn: event.target.value })} />
                <Field label="Data de nascimento" type="date" value={editor.birthDate} onChange={(event) => update({ ...editor, birthDate: event.target.value })} />
                <Field label="Função" value={editor.jobTitle} onChange={(event) => update({ ...editor, jobTitle: event.target.value })} />
                <SelectField
                  label="Contrato"
                  value={editor.contractType}
                  onChange={(event) => update({ ...editor, contractType: event.target.value as ContractType | '' })}
                >
                  <option value="">Sem contrato indicado</option>
                  {(Object.keys(CONTRACT_LABEL) as ContractType[]).map((kind) => (
                    <option key={kind} value={kind}>
                      {CONTRACT_LABEL[kind]}
                    </option>
                  ))}
                </SelectField>
                <Field label="Telefone" value={editor.phone} onChange={(event) => update({ ...editor, phone: event.target.value })} />
                <Field label="Email" value={editor.email} onChange={(event) => update({ ...editor, email: event.target.value })} />
                <Field label="NIF" value={editor.taxId} onChange={(event) => update({ ...editor, taxId: event.target.value })} />
                <Field label="NISS" value={editor.socialSecurityId} onChange={(event) => update({ ...editor, socialSecurityId: event.target.value })} />
                <div className="grid grid-cols-2 gap-4">
                  <SelectField
                    label="Turno padrão"
                    value={editor.defaultShift}
                    onChange={(event) => update({ ...editor, defaultShift: event.target.value as ShiftCode | '' })}
                  >
                    <option value="">Sem turno padrão</option>
                    {SHIFTS.map((shift) => (
                      <option key={shift} value={shift}>
                        {CELL_LABEL[shift]}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="Duração do turno"
                    className="tabular-nums"
                    value={String(editor.dailyShiftMinutes)}
                    onChange={(event) => update({ ...editor, dailyShiftMinutes: Number(event.target.value) })}
                  >
                    {SHIFT_HOURS.map((item) => (
                      <option key={item.minutes} value={item.minutes}>
                        {item.label}
                      </option>
                    ))}
                  </SelectField>
                </div>
                <Field label="Férias deste ano" inputMode="numeric" value={editor.vacationLeft} onChange={(event) => update({ ...editor, vacationLeft: event.target.value })} />
                <Field label="Férias anteriores" inputMode="numeric" value={editor.vacationPrevious} onChange={(event) => update({ ...editor, vacationPrevious: event.target.value })} />
                {salary ? (
                  <Field
                    label="Vencimento base"
                    inputMode="decimal"
                    value={editor.salary}
                    placeholder="1 200,00"
                    onChange={(event) => update({ ...editor, salary: event.target.value })}
                  />
                ) : null}
                <Field label="Utilizador" value={editor.username} onChange={(event) => update({ ...editor, username: event.target.value })} />
                <p className="text-sm text-mist">
                  {editor.id && editor.username
                    ? 'Utilizador atual. Alterar aqui muda o nome de entrada; a palavra-passe fica a mesma.'
                    : 'Deixe vazio para gerar do nome (primeironome.ultimonome). Ao guardar, nasce uma palavra-passe temporária Manso#NNNN, válida 7 dias, mostrada uma só vez.'}
                </p>
                <div className="flex flex-wrap gap-4">
                  <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      className="size-5 accent-pine"
                      checked={editor.workAccess}
                      onChange={(event) => update({ ...editor, workAccess: event.target.checked })}
                    />
                    Área de trabalho
                  </label>
                  <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      className="size-5 accent-pine"
                      checked={editor.personalAccess}
                      onChange={(event) => update({ ...editor, personalAccess: event.target.checked })}
                    />
                    Página pessoal
                  </label>
                </div>
                {editor.id ? (
                  <div className="grid gap-2 rounded-xl border border-line bg-paper p-3">
                    <p className="text-sm font-medium text-ink">Acesso e PIN do PDA</p>
                    <p className="text-sm text-mist">
                      {editor.loginState === 'sem_login'
                        ? 'Sem acesso criado.'
                        : editor.loginState === 'temporaria'
                          ? `Palavra-passe temporária a aguardar troca${editor.temporaryPasswordExpiresAt ? ` (válida até ${formatPtDateTime(editor.temporaryPasswordExpiresAt)})` : ''}.`
                          : 'Palavra-passe já definida pelo colaborador.'}
                    </p>
                    <p className="text-sm text-mist">
                      {editor.pinState === 'por_definir'
                        ? editor.birthDate
                          ? 'PIN do PDA por definir: guarde a ficha para gerar o PIN por defeito (iniciais + ano de nascimento).'
                          : 'PIN do PDA por definir: falta a data de nascimento na ficha para gerar o PIN por defeito.'
                        : editor.pinState === 'por_defeito'
                          ? 'PIN do PDA por defeito (iniciais + ano de nascimento), válido só para a primeira entrada; aí o colaborador escolhe o PIN dele.'
                          : 'PIN do PDA já escolhido pelo colaborador.'}
                    </p>
                    {manage && editor.active ? (
                      <div className="flex flex-wrap gap-2">
                        <Btn
                          type="button"
                          tone="neutral"
                          disabled={pending || editor.id === staffId}
                          onClick={() => {
                            setPending(true)
                            setNotice(null)
                            void issueAccess({ data: { staffId: editor.id! } })
                              .then((result) => {
                                if (!result.ok) {
                                  setNotice({ tone: 'danger', text: result.message })
                                  return
                                }
                                setBoard(result.board)
                                setEditor(null)
                                if (result.board.issuedAccess) setIssuedAccess(result.board.issuedAccess)
                              })
                              .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                              .finally(() => setPending(false))
                          }}
                        >
                          {editor.loginState === 'sem_login'
                            ? 'Criar acesso e gerar temporária'
                            : 'Gerar nova palavra-passe temporária'}
                        </Btn>
                        <Btn
                          type="button"
                          tone="neutral"
                          disabled={pending}
                          onClick={() => {
                            setPending(true)
                            setNotice(null)
                            void resetPin({ data: { staffId: editor.id! } })
                              .then((result) => {
                                if (!result.ok) {
                                  setNotice({ tone: 'danger', text: result.message })
                                  return
                                }
                                setBoard(result.board)
                                update({ ...editor, pinState: 'por_defeito' })
                                setNotice({
                                  tone: 'success',
                                  text: 'PIN do PDA reposto para o por defeito (iniciais + ano de nascimento). Na primeira entrada, o colaborador escolhe o PIN dele.',
                                })
                              })
                              .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                              .finally(() => setPending(false))
                          }}
                        >
                          Repor PIN do PDA por defeito
                        </Btn>
                      </div>
                    ) : null}
                    {editor.id === staffId ? (
                      <p className="text-sm text-mist">A temporária da própria conta não se gera aqui.</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-sm text-mist">
                    {editor.birthDate
                      ? 'Com data de nascimento, o PIN do PDA por defeito (iniciais + ano) fica pronto para a primeira entrada.'
                      : 'Sem data de nascimento, o PIN do PDA fica por definir até a ficha a ter.'}
                  </p>
                )}
                {manage ? (
                  <Btn type="submit" disabled={pending}>
                    Guardar
                  </Btn>
                ) : null}
              </FormStack>
            </form>
            {manage && editor.id && editor.active && editor.id !== staffId ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!editor.terminationReason.trim()) {
                    setNotice({ tone: 'danger', text: 'indique o motivo' })
                    return
                  }
                  setPending(true)
                  setNotice(null)
                  void deactivate({
                    data: { staffId: editor.id!, terminatedOn: editor.terminatedOn, reason: editor.terminationReason },
                  })
                    .then((result) => {
                      if (!result.ok) {
                        setNotice({ tone: 'danger', text: result.message })
                        return
                      }
                      setBoard(result.board)
                      setEditor(null)
                      setNotice({ tone: 'success', text: 'Colaborador desativado. As sessões ativas foram revogadas.' })
                    })
                    .catch(() => setNotice({ tone: 'danger', text: 'dados inválidos' }))
                    .finally(() => setPending(false))
                }}
              >
                <FormStack>
                  <p className="text-sm tabular-nums text-ink">{sessionLabel(editor.activeSessions)}</p>
                  <Field label="Data de saída" type="date" value={editor.terminatedOn} onChange={(event) => update({ ...editor, terminatedOn: event.target.value })} />
                  <Field label="Motivo" value={editor.terminationReason} onChange={(event) => update({ ...editor, terminationReason: event.target.value })} />
                  <Btn type="submit" tone="danger" disabled={pending}>
                    Desativar
                  </Btn>
                </FormStack>
              </form>
            ) : null}
          </div>
        ) : null}
      </Sheet>
      <Sheet
        open={issuedAccess !== null}
        title="Acesso criado — anote agora"
        side="right"
        onClose={() => setIssuedAccess(null)}
      >
        {issuedAccess ? (
          <div className="grid gap-4">
            <Notice tone="warn">
              A palavra-passe temporária é mostrada uma só vez. Entregue-a a {issuedAccess.fullName} e
              feche este ecrã.
            </Notice>
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="text-mist">Utilizador</dt>
                <dd className="text-lg font-semibold text-ink">{issuedAccess.username}</dd>
              </div>
              <div>
                <dt className="text-mist">Palavra-passe temporária</dt>
                <dd className="text-lg font-semibold tracking-wide text-ink tabular-nums">
                  {issuedAccess.temporaryPassword}
                </dd>
              </div>
              <div>
                <dt className="text-mist">Válida até</dt>
                <dd className="font-medium text-ink tabular-nums">
                  {formatPtDateTime(issuedAccess.expiresAt)}
                </dd>
              </div>
            </dl>
            <p className="text-sm text-mist">
              No primeiro acesso, o sistema obriga a trocar esta palavra-passe antes de usar a área
              de trabalho ou a página pessoal. Se expirar, gere uma nova na ficha.
            </p>
            <Btn type="button" onClick={() => setIssuedAccess(null)}>
              Já anotei
            </Btn>
          </div>
        ) : null}
      </Sheet>
    </div>
  )
}
