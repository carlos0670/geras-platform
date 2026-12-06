import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { ContractType, ShiftCode, StaffBoard, StaffMember } from '../schemas.ts'
import { todayLisbon } from '../rules.ts'
import { readDraft, writeDraft } from './draft.ts'
import { eurosToCents, formatEuros, formatIsoDate, parseWhole } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { CELL_LABEL, CONTRACT_LABEL, sessionLabel } from './labels.ts'
import { deactivateStaffFn, loadStaffFn, saveStaffFn } from './rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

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
    terminatedOn: todayLisbon(),
    terminationReason: '',
    active: member.active,
    activeSessions: member.activeSessions,
  }
}

export function StaffPanel({ staffId, manage, salary }: { staffId: string; manage: boolean; salary: boolean }) {
  const load = useServerFn(loadStaffFn)
  const save = useServerFn(saveStaffFn)
  const deactivate = useServerFn(deactivateStaffFn)
  const [board, setBoard] = useState<StaffBoard | null>(null)
  const [editor, setEditor] = useState<StaffDraft | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)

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

  function openNew() {
    const saved = readDraft(staffId, DRAFT_SLOT)
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as StaffDraft
        if (!SHIFT_HOURS.some((item) => item.minutes === parsed.dailyShiftMinutes)) parsed.dailyShiftMinutes = 480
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
            header: 'Salário',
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
        <Btn size="sm" tone="neutral" onClick={() => setEditor(draftFrom(row))}>
          Ficha
        </Btn>
      ),
    },
  ]

  return (
    <div className="mt-6 flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-mist">Fichas, saldo de férias e sessões do lar.</p>
        {manage ? <Btn onClick={openNew}>Admitir colaborador</Btn> : null}
      </div>
      {board ? <DataTable columns={columns} rows={board.staff} /> : <p className="text-mist">A carregar colaboradores.</p>}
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
                  setNotice({ tone: 'danger', text: 'salário inválido' })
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
                    setNotice({ tone: 'success', text: 'Ficha guardada.' })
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
                    label="Salário base"
                    inputMode="decimal"
                    value={editor.salary}
                    placeholder="1 200,00"
                    onChange={(event) => update({ ...editor, salary: event.target.value })}
                  />
                ) : null}
                <Field label="Utilizador" value={editor.username} onChange={(event) => update({ ...editor, username: event.target.value })} />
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
    </div>
  )
}
