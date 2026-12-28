import { useEffect, useState, type ReactNode } from 'react'
import { useServerFn } from '@tanstack/react-start'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { payrollWindow } from '../cycle.ts'
import type { ClinicalNoteMode, ClinicalSettings, OvertimeDestination, OvertimeRole, RhConfig } from '../schemas.ts'
import { celsiusToTenths, formatCelsius } from './display-units.ts'
import { loadClinicalSettingsFn, loadRhConfigFn, saveClinicalSettingsFn, saveRhConfigFn } from './clinical-rh-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string }

type ClinicalDraft = {
  clinicalNoteMode: ClinicalNoteMode
  vitalSysHigh: string
  vitalSysLow: string
  vitalDiaHigh: string
  vitalGlucoseHigh: string
  vitalGlucoseLow: string
  vitalTempHigh: string
}

type RhDraft = {
  payrollCutoffDay: string
  scaleRetroactiveDays: string
  attendanceToleranceMin: string
  nightShiftStart: string
  nightShiftEnd: string
  overtimeDestination: OvertimeDestination
}

function whole(value: string): number | null {
  if (!/^\d{1,4}$/.test(value)) return null
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) return null
  return parsed
}

function clinicalDraft(settings: ClinicalSettings): ClinicalDraft {
  return {
    clinicalNoteMode: settings.clinicalNoteMode,
    vitalSysHigh: String(settings.vitalSysHigh),
    vitalSysLow: String(settings.vitalSysLow),
    vitalDiaHigh: String(settings.vitalDiaHigh),
    vitalGlucoseHigh: String(settings.vitalGlucoseHigh),
    vitalGlucoseLow: String(settings.vitalGlucoseLow),
    vitalTempHigh: formatCelsius(settings.vitalTempHighTenths),
  }
}

function rhDraft(config: RhConfig): RhDraft {
  return {
    payrollCutoffDay: String(config.payrollCutoffDay),
    scaleRetroactiveDays: String(config.scaleRetroactiveDays),
    attendanceToleranceMin: String(config.attendanceToleranceMin),
    nightShiftStart: config.nightShiftStart,
    nightShiftEnd: config.nightShiftEnd,
    overtimeDestination: config.overtimeDestination,
  }
}

function ptDate(iso: string): string {
  const [year, month, day] = iso.split('-')
  return `${day}/${month}/${year}`
}

function SelectField({
  label,
  name,
  value,
  onChange,
  children,
}: {
  label: string
  name: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <label className="block text-sm text-ink">
      <span className="mb-1.5 block font-medium">{label}</span>
      <select
        name={name}
        value={value}
        className="h-10 w-full rounded-lg border border-line bg-sand px-3 text-ink"
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </label>
  )
}

export function ClinicalRhPanel({ permissions }: { permissions: readonly Permission[] }) {
  const canClinical = permissions.includes('config.clinical_mode.manage')
  const canRbac = permissions.includes('config.rbac.manage')
  const loadClinical = useServerFn(loadClinicalSettingsFn)
  const saveClinical = useServerFn(saveClinicalSettingsFn)
  const loadRh = useServerFn(loadRhConfigFn)
  const saveRh = useServerFn(saveRhConfigFn)
  const [clinical, setClinical] = useState<ClinicalDraft | null>(null)
  const [rh, setRh] = useState<RhDraft | null>(null)
  const [roles, setRoles] = useState<OvertimeRole[]>([])
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [selectedSwapViewers, setSelectedSwapViewers] = useState<ReadonlySet<string>>(new Set())
  const [clinicalNotice, setClinicalNotice] = useState<NoticeState | null>(null)
  const [rhNotice, setRhNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)
  const [cycleDay, setCycleDay] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (canClinical) {
        const result = await loadClinical()
        if (cancelled) return
        if (!result.ok) setClinicalNotice({ tone: 'danger', text: result.message })
        else setClinical(clinicalDraft(result.settings))
      }
      if (canRbac) {
        const result = await loadRh()
        if (cancelled) return
        if (!result.ok) setRhNotice({ tone: 'danger', text: result.message })
        else {
          setRh(rhDraft(result.config))
          setRoles(result.config.roles)
          setSelected(new Set(result.config.roles.filter((role) => role.approver).map((role) => role.id)))
          setSelectedSwapViewers(new Set(result.config.roles.filter((role) => role.swapViewer).map((role) => role.id)))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [canClinical, canRbac, loadClinical, loadRh])

  function toggleApprover(id: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSwapViewer(id: string) {
    setSelectedSwapViewers((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function submitClinical() {
    if (!clinical) return
    const vitalSysHigh = whole(clinical.vitalSysHigh)
    const vitalSysLow = whole(clinical.vitalSysLow)
    const vitalDiaHigh = whole(clinical.vitalDiaHigh)
    const vitalGlucoseHigh = whole(clinical.vitalGlucoseHigh)
    const vitalGlucoseLow = whole(clinical.vitalGlucoseLow)
    // O valor em graus vira o inteiro gravado aqui, antes da Server Function.
    const vitalTempHighTenths = celsiusToTenths(clinical.vitalTempHigh)
    if (
      vitalSysHigh === null ||
      vitalSysLow === null ||
      vitalDiaHigh === null ||
      vitalGlucoseHigh === null ||
      vitalGlucoseLow === null ||
      vitalTempHighTenths === null
    ) {
      setClinicalNotice({ tone: 'danger', text: 'dados inválidos' })
      return
    }
    setPending(true)
    setClinicalNotice(null)
    void (async () => {
      try {
        const result = await saveClinical({
          data: {
            clinicalNoteMode: clinical.clinicalNoteMode,
            vitalSysHigh,
            vitalSysLow,
            vitalDiaHigh,
            vitalGlucoseHigh,
            vitalGlucoseLow,
            vitalTempHighTenths,
          },
        })
        if (!result.ok) {
          setClinicalNotice({ tone: 'danger', text: result.message })
          return
        }
        setClinical(clinicalDraft(result.settings))
        setClinicalNotice({ tone: 'success', text: 'Modo SOAP e limiares guardados.' })
      } catch {
        setClinicalNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  function submitRh() {
    if (!rh) return
    const payrollCutoffDay = whole(rh.payrollCutoffDay)
    const scaleRetroactiveDays = whole(rh.scaleRetroactiveDays)
    const attendanceToleranceMin = whole(rh.attendanceToleranceMin)
    if (payrollCutoffDay === null || scaleRetroactiveDays === null || attendanceToleranceMin === null) {
      setRhNotice({ tone: 'danger', text: 'dados inválidos' })
      return
    }
    if (!/^\d{2}:\d{2}$/.test(rh.nightShiftStart) || !/^\d{2}:\d{2}$/.test(rh.nightShiftEnd)) {
      setRhNotice({ tone: 'danger', text: 'janela noturna inválida' })
      return
    }
    setPending(true)
    setRhNotice(null)
    void (async () => {
      try {
        const result = await saveRh({
          data: {
            payrollCutoffDay,
            scaleRetroactiveDays,
            attendanceToleranceMin,
            nightShiftStart: rh.nightShiftStart,
            nightShiftEnd: rh.nightShiftEnd,
            overtimeDestination: rh.overtimeDestination,
            approverRoleIds: [...selected],
            swapViewerRoleIds: [...selectedSwapViewers],
          },
        })
        if (!result.ok) {
          setRhNotice({ tone: 'danger', text: result.message })
          return
        }
        setRh(rhDraft(result.config))
        setRoles(result.config.roles)
        setSelected(new Set(result.config.roles.filter((role) => role.approver).map((role) => role.id)))
        setSelectedSwapViewers(new Set(result.config.roles.filter((role) => role.swapViewer).map((role) => role.id)))
        setRhNotice({ tone: 'success', text: 'RH, aprovadores e visibilidade guardados.' })
      } catch {
        setRhNotice({ tone: 'danger', text: 'dados inválidos' })
      } finally {
        setPending(false)
      }
    })()
  }

  const waiting = (canClinical && !clinical && !clinicalNotice) || (canRbac && !rh && !rhNotice)
  if (waiting) return <p className="mt-6 text-mist">A carregar a clínica e o RH.</p>

  const columns: Array<DataTableColumn<OvertimeRole>> = [
    { key: 'name', header: 'Perfil', cell: (row) => row.name },
    {
      key: 'state',
      header: 'Horas extra',
      cell: (row) => (
        <StatusBadge tone={selected.has(row.id) ? 'success' : 'neutral'}>
          {selected.has(row.id) ? 'Aprovador' : 'Sem aprovação'}
        </StatusBadge>
      ),
    },
    {
      key: 'pick',
      header: 'Selecionar',
      cell: (row) => (
        <input
          type="checkbox"
          className="size-4"
          checked={selected.has(row.id)}
          aria-label={`Aprovador ${row.name}`}
          onChange={() => toggleApprover(row.id)}
        />
      ),
    },
  ]

  const swapViewerColumns: Array<DataTableColumn<OvertimeRole>> = [
    { key: 'name', header: 'Perfil', cell: (row) => row.name },
    {
      key: 'state',
      header: 'Trocas de turno',
      cell: (row) => (
        <StatusBadge tone={selectedSwapViewers.has(row.id) ? 'success' : 'neutral'}>
          {selectedSwapViewers.has(row.id) ? 'Vê todas' : 'Só as próprias'}
        </StatusBadge>
      ),
    },
    {
      key: 'pick',
      header: 'Selecionar',
      cell: (row) => (
        <input
          type="checkbox"
          className="size-4"
          checked={selectedSwapViewers.has(row.id)}
          aria-label={`Ver trocas ${row.name}`}
          onChange={() => toggleSwapViewer(row.id)}
        />
      ),
    },
  ]

  const december = cycleDay === null ? null : payrollWindow(cycleDay, 2026, 12)
  const january = cycleDay === null ? null : payrollWindow(cycleDay, 2026, 1)

  return (
    <div className="mt-6 flex flex-col gap-8">
      {canClinical && !clinical && clinicalNotice ? <Notice tone={clinicalNotice.tone}>{clinicalNotice.text}</Notice> : null}
      {canClinical && clinical ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            submitClinical()
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-lg">Modo SOAP e limiares</h3>
            <StatusBadge tone={clinical.clinicalNoteMode === 'formal' ? 'brand' : 'neutral'}>
              {clinical.clinicalNoteMode === 'formal' ? 'Formal' : 'Simplificado'}
            </StatusBadge>
          </div>
          {clinicalNotice ? <Notice tone={clinicalNotice.tone}>{clinicalNotice.text}</Notice> : null}
          <p className="text-sm text-mist">
            Formal: rascunho, assinatura imutável e validação. Simplificado: rascunho e publicação, com autor e auditoria.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <SelectField
              label="Modo SOAP"
              name="clinicalNoteMode"
              value={clinical.clinicalNoteMode}
              onChange={(value) => {
                if (value === 'formal' || value === 'simplificado') setClinical({ ...clinical, clinicalNoteMode: value })
              }}
            >
              <option value="formal">Formal</option>
              <option value="simplificado">Simplificado</option>
            </SelectField>
            <Field
              label="Tensão sistólica alta"
              name="vitalSysHigh"
              inputMode="numeric"
              className="tabular-nums"
              value={clinical.vitalSysHigh}
              onChange={(event) => setClinical({ ...clinical, vitalSysHigh: event.target.value })}
            />
            <Field
              label="Tensão sistólica baixa"
              name="vitalSysLow"
              inputMode="numeric"
              className="tabular-nums"
              value={clinical.vitalSysLow}
              onChange={(event) => setClinical({ ...clinical, vitalSysLow: event.target.value })}
            />
            <Field
              label="Tensão diastólica alta"
              name="vitalDiaHigh"
              inputMode="numeric"
              className="tabular-nums"
              value={clinical.vitalDiaHigh}
              onChange={(event) => setClinical({ ...clinical, vitalDiaHigh: event.target.value })}
            />
            <Field
              label="Glicemia alta"
              name="vitalGlucoseHigh"
              inputMode="numeric"
              className="tabular-nums"
              value={clinical.vitalGlucoseHigh}
              onChange={(event) => setClinical({ ...clinical, vitalGlucoseHigh: event.target.value })}
            />
            <Field
              label="Glicemia baixa"
              name="vitalGlucoseLow"
              inputMode="numeric"
              className="tabular-nums"
              value={clinical.vitalGlucoseLow}
              onChange={(event) => setClinical({ ...clinical, vitalGlucoseLow: event.target.value })}
            />
            <Field
              label="Temperatura alta (°C)"
              name="vitalTempHigh"
              inputMode="decimal"
              className="tabular-nums text-right"
              placeholder="37,8"
              hint="Exemplo: 37,8."
              value={clinical.vitalTempHigh}
              onChange={(event) => setClinical({ ...clinical, vitalTempHigh: event.target.value })}
              onBlur={(event) => {
                const tenths = celsiusToTenths(event.currentTarget.value)
                if (tenths === null) return
                setClinical({ ...clinical, vitalTempHigh: formatCelsius(tenths) })
              }}
            />
          </div>
          <div>
            <Btn type="submit" disabled={pending}>
              Guardar clínica
            </Btn>
          </div>
        </form>
      ) : null}

      {canRbac && !rh && rhNotice ? <Notice tone={rhNotice.tone}>{rhNotice.text}</Notice> : null}
      {canRbac && rh ? (
        <form
          className="flex flex-col gap-4 border-t border-line pt-6"
          onSubmit={(event) => {
            event.preventDefault()
            submitRh()
          }}
        >
          <h3 className="text-lg">RH, corte e aprovadores</h3>
          {rhNotice ? <Notice tone={rhNotice.tone}>{rhNotice.text}</Notice> : null}
          <p className="text-sm text-mist">
            O colaborador não aprova as próprias horas extra. A exceção do último administrador fica auditada na aprovação.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Dia de corte da folha"
              name="payrollCutoffDay"
              inputMode="numeric"
              className="tabular-nums"
              hint="Padrão 20. Com corte 20, dezembro apura de 21/11 a 20/12."
              value={rh.payrollCutoffDay}
              onChange={(event) => setRh({ ...rh, payrollCutoffDay: event.target.value })}
            />
            <Field
              label="Dias retroativos da escala"
              name="scaleRetroactiveDays"
              inputMode="numeric"
              className="tabular-nums"
              hint="Padrão 3, no ciclo aberto."
              value={rh.scaleRetroactiveDays}
              onChange={(event) => setRh({ ...rh, scaleRetroactiveDays: event.target.value })}
            />
            <Field
              label="Tolerância de presença (minutos)"
              name="attendanceToleranceMin"
              inputMode="numeric"
              className="tabular-nums"
              hint="Padrão 10. Acima disto, a hora extra fica pendente."
              value={rh.attendanceToleranceMin}
              onChange={(event) => setRh({ ...rh, attendanceToleranceMin: event.target.value })}
            />
            <SelectField
              label="Destino das horas extra"
              name="overtimeDestination"
              value={rh.overtimeDestination}
              onChange={(value) => {
                if (value === 'payment' || value === 'hour_bank') setRh({ ...rh, overtimeDestination: value })
              }}
            >
              <option value="payment">Pagamento na folha</option>
              <option value="hour_bank">Banco de horas</option>
            </SelectField>
            <Field
              label="Início do turno noturno"
              name="nightShiftStart"
              type="time"
              className="tabular-nums"
              value={rh.nightShiftStart}
              onChange={(event) => setRh({ ...rh, nightShiftStart: event.target.value.slice(0, 5) })}
            />
            <Field
              label="Fim do turno noturno"
              name="nightShiftEnd"
              type="time"
              className="tabular-nums"
              hint="Pode cruzar a meia-noite. Padrão 22:00–07:00."
              value={rh.nightShiftEnd}
              onChange={(event) => setRh({ ...rh, nightShiftEnd: event.target.value.slice(0, 5) })}
            />
          </div>
          <div>
            <Btn
              type="button"
              tone="neutral"
              disabled={pending}
              onClick={() => {
                const day = whole(rh.payrollCutoffDay)
                if (day === null || day < 1 || day > 31) {
                  setRhNotice({ tone: 'danger', text: 'dia de corte inválido' })
                  return
                }
                setCycleDay(day)
              }}
            >
              Ver ciclo de fecho
            </Btn>
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="text-lg">Aprovadores de horas extra</h3>
            <p className="text-sm text-mist">
              Cada perfil marcado pode aprovar ou rejeitar horas extra pendentes. Sem aprovador, as horas extra ficam pendentes
              e a folha não fecha.
            </p>
            {selected.size === 0 ? (
              <Notice tone="warn">Sem perfil aprovador, as horas extra ficam pendentes e a folha não pode fechar.</Notice>
            ) : null}
            <DataTable columns={columns} rows={roles} />
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="text-lg">Visibilidade de trocas de turno</h3>
            <p className="text-sm text-mist">
              Por defeito, cada troca de turno só é visível para os dois colaboradores envolvidos. Os perfis marcados abaixo podem
              ver todas as trocas do lar.
            </p>
            <DataTable columns={swapViewerColumns} rows={roles} />
          </div>
          <div>
            <Btn type="submit" disabled={pending}>
              Guardar RH
            </Btn>
          </div>
        </form>
      ) : null}

      <Sheet open={cycleDay !== null} title="Ciclo de fecho" side="right" onClose={() => setCycleDay(null)}>
        <div className="flex flex-col gap-4 px-4 pb-6 text-sm text-ink">
          <p>O ciclo segue o dia de corte {cycleDay}. Não é o mês de calendário de dia 1 a 31.</p>
          {december ? (
            <p className="tabular-nums">
              Dezembro de 2026: {ptDate(december.periodStart)} a {ptDate(december.periodEnd)}
            </p>
          ) : null}
          {january ? (
            <p className="tabular-nums">
              Janeiro de 2026: {ptDate(january.periodStart)} a {ptDate(january.periodEnd)}
            </p>
          ) : null}
          <Notice tone="warn">Horas e faltas depois do corte transitam para o ciclo seguinte.</Notice>
        </div>
      </Sheet>
    </div>
  )
}
