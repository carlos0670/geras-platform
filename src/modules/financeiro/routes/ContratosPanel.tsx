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
import type { ContractBoard, ContractLine, TemplateLine } from '../schemas.ts'
import { eurosToCents, formatEuros, formatIsoDate, formatPercent, lisbonToday, percentToBps } from './display-units.ts'
import { FormStack, SelectField } from '../../../ui/fields.tsx'
import { contractLabel, contractTone, timingLabel } from './labels.ts'
import { loadContractsFn, loadTemplatesFn, saveContractFn, saveTemplateFn } from './financeiro-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Editor = 'modelo' | 'contrato' | null

type TemplateDraft = {
  name: string
  billingTiming: 'antecipada' | 'vencida'
  extrasBillingMode: 'mes_seguinte' | 'fatura_separada'
  midMonthRule: 'pro_rata_diario' | 'quinzenal' | 'mes_inteiro'
  dueDay: string
  taxPercent: string
  exemption: string
  active: boolean
}

type ContractDraft = TemplateDraft & {
  residentId: string
  templateId: string
  startsOn: string
  endsOn: string
  monthlyEuros: string
  manual: boolean
  reason: string
  status: 'ativo' | 'suspenso' | 'encerrado'
}

const emptyTemplate: TemplateDraft = {
  name: '',
  billingTiming: 'antecipada',
  extrasBillingMode: 'mes_seguinte',
  midMonthRule: 'pro_rata_diario',
  dueDay: '8',
  taxPercent: '0%',
  exemption: '',
  active: true,
}

function contractDraft(residentId: string): ContractDraft {
  return { ...emptyTemplate, residentId, templateId: '', startsOn: lisbonToday(), endsOn: '', monthlyEuros: '', manual: false, reason: '', status: 'ativo' }
}

export function ContratosPanel({ templates, contracts }: { templates: boolean; contracts: boolean }) {
  const loadTemplates = useServerFn(loadTemplatesFn)
  const saveTemplate = useServerFn(saveTemplateFn)
  const loadContracts = useServerFn(loadContractsFn)
  const saveContract = useServerFn(saveContractFn)
  const [templateRows, setTemplateRows] = useState<TemplateLine[]>([])
  const [board, setBoard] = useState<ContractBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [templateDraftState, setTemplateDraft] = useState<TemplateDraft>(emptyTemplate)
  const [contractState, setContractState] = useState<ContractDraft>(contractDraft(''))
  const [contractSearch, setContractSearch] = useState('')
  const [contractStatus, setContractStatus] = useState<'' | ContractLine['status']>('')

  useEffect(() => {
    let active = true
    if (templates) {
      void loadTemplates().then((result) => {
        if (!active) return
        if (!result.ok) setNotice({ tone: 'danger', text: result.message })
        else setTemplateRows(result.board)
      })
    }
    if (contracts) {
      void loadContracts().then((result) => {
        if (!active) return
        if (!result.ok) setNotice({ tone: 'danger', text: result.message })
        else {
          setBoard(result.board)
          setTemplateRows(result.board.templates)
        }
      })
    }
    return () => {
      active = false
    }
  }, [contracts, loadContracts, loadTemplates, templates])

  const resident = board?.residents.find((item) => item.id === contractState.residentId)
  const templateColumns: Array<DataTableColumn<TemplateLine>> = [
    { key: 'nome', header: 'Modelo', cell: (row) => row.name },
    { key: 'quando', header: 'Mensalidade', cell: (row) => timingLabel(row.billingTiming) },
    { key: 'iva', header: 'IVA', align: 'right', numeric: true, cell: (row) => formatPercent(row.defaultTaxRateBps) },
    { key: 'dia', header: 'Vencimento', align: 'right', numeric: true, cell: (row) => String(row.defaultDueDay) },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Ativo' : 'Inativo'}</StatusBadge> },
  ]
  const contractColumns: Array<DataTableColumn<ContractLine>> = [
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'familiar', header: 'Responsável', cell: (row) => row.familyName },
    { key: 'inicio', header: 'Início', numeric: true, cell: (row) => formatIsoDate(row.startsOn) },
    { key: 'mensal', header: 'Mensalidade', align: 'right', numeric: true, cell: (row) => formatEuros(row.monthlyCents) },
    { key: 'iva', header: 'IVA', align: 'right', numeric: true, cell: (row) => formatPercent(row.taxRateBps) },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={contractTone(row.status)}>{contractLabel(row.status)}</StatusBadge> },
  ]

  function applyResident(residentId: string, manual: boolean) {
    const next = board?.residents.find((item) => item.id === residentId)
    setContractState((current) => ({
      ...current,
      residentId,
      manual,
      monthlyEuros: !manual && next?.suggestedCents !== null && next?.suggestedCents !== undefined ? formatEuros(next.suggestedCents) : current.monthlyEuros,
      taxPercent: !manual && next?.suggestedBps !== null && next?.suggestedBps !== undefined ? formatPercent(next.suggestedBps) : current.taxPercent,
    }))
  }

  function submitTemplate() {
    const dueDay = Number(templateDraftState.dueDay)
    const taxRateBps = percentToBps(templateDraftState.taxPercent)
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28 || taxRateBps === null) {
      setFormError('Confira o dia e a percentagem de IVA.')
      return
    }
    setPending(true)
    setFormError(null)
    void saveTemplate({
      data: {
        id: null,
        name: templateDraftState.name,
        billingTiming: templateDraftState.billingTiming,
        extrasBillingMode: templateDraftState.extrasBillingMode,
        midMonthRule: templateDraftState.midMonthRule,
        defaultDueDay: dueDay,
        defaultTaxRateBps: taxRateBps,
        defaultExemptionCode: templateDraftState.exemption,
        active: templateDraftState.active,
      },
    })
      .then((result) => {
        if (!result.ok) {
          setFormError(result.message)
          return
        }
        setTemplateRows(result.board)
        setBoard((current) => (current ? { ...current, templates: result.board } : current))
        setEditor(null)
        setNotice({ tone: 'success', text: 'Modelo gravado.' })
      })
      .finally(() => setPending(false))
  }

  function submitContract() {
    const dueDay = Number(contractState.dueDay)
    const taxRateBps = percentToBps(contractState.taxPercent)
    const monthlyCents = eurosToCents(contractState.monthlyEuros)
    if (!contractState.residentId || !Number.isInteger(dueDay) || taxRateBps === null || monthlyCents === null) {
      setFormError('Confira o utente, o valor e o IVA.')
      return
    }
    setPending(true)
    setFormError(null)
    void saveContract({
      data: {
        id: null,
        residentId: contractState.residentId,
        templateId: contractState.templateId || null,
        startsOn: contractState.startsOn,
        endsOn: contractState.endsOn,
        monthlyCents,
        manualOverride: contractState.manual,
        overrideReason: contractState.reason,
        billingTiming: contractState.billingTiming,
        extrasBillingMode: contractState.extrasBillingMode,
        midMonthRule: contractState.midMonthRule,
        dueDay,
        taxRateBps,
        exemptionReason: contractState.exemption,
        status: contractState.status,
      },
    })
      .then((result) => {
        if (!result.ok) {
          setFormError(result.message)
          return
        }
        setBoard(result.board)
        setTemplateRows(result.board.templates)
        setEditor(null)
        setNotice({ tone: 'success', text: 'Contrato gravado.' })
      })
      .finally(() => setPending(false))
  }

  return (
    <div className="flex flex-col gap-6">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {templates ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base">Modelos de contrato</h3>
            <Btn type="button" onClick={() => { setFormError(null); setTemplateDraft(emptyTemplate); setEditor('modelo') }}>Novo modelo</Btn>
          </div>
          <DataTable columns={templateColumns} rows={templateRows} loading={templateRows.length === 0} />
        </div>
      ) : null}
      {contracts ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base">Contratos de utentes</h3>
            <Btn
              type="button"
              onClick={() => {
                const residentId = board?.residents[0]?.id ?? ''
                const chosen = board?.residents.find((item) => item.id === residentId)
                setFormError(null)
                setContractState({
                  ...contractDraft(residentId),
                  monthlyEuros: chosen?.suggestedCents != null ? formatEuros(chosen.suggestedCents) : '',
                  taxPercent: chosen?.suggestedBps != null ? formatPercent(chosen.suggestedBps) : '0%',
                })
                setEditor('contrato')
              }}
            >
              Novo contrato
            </Btn>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <SearchField value={contractSearch} onChange={setContractSearch} placeholder="Pesquisar utente ou modelo" ariaLabel="Pesquisar contratos" />
            <SelectField label="Estado" value={contractStatus} onChange={(event) => setContractStatus(event.target.value as '' | ContractLine['status'])}>
              <option value="">Todos</option>
              <option value="ativo">Ativo</option>
              <option value="suspenso">Suspenso</option>
              <option value="encerrado">Terminado</option>
            </SelectField>
          </div>
          <DataTable
            columns={contractColumns}
            rows={(board?.contracts ?? []).filter((row) => {
              if (contractStatus && row.status !== contractStatus) return false
              const needle = contractSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
              return !needle || `${row.residentName} ${row.templateName ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
            })}
            loading={board === null}
          />
        </div>
      ) : null}
      <Sheet open={editor === 'modelo'} title="Modelo de contrato" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Nome" value={templateDraftState.name} onChange={(event) => setTemplateDraft({ ...templateDraftState, name: event.target.value })} />
          <SelectField label="Mensalidade" value={templateDraftState.billingTiming} onChange={(event) => setTemplateDraft({ ...templateDraftState, billingTiming: event.target.value as TemplateDraft['billingTiming'] })}>
            <option value="antecipada">Antecipada</option>
            <option value="vencida">Vencida</option>
          </SelectField>
          <SelectField label="Extras" value={templateDraftState.extrasBillingMode} onChange={(event) => setTemplateDraft({ ...templateDraftState, extrasBillingMode: event.target.value as TemplateDraft['extrasBillingMode'] })}>
            <option value="mes_seguinte">No mês seguinte</option>
            <option value="fatura_separada">Fatura separada</option>
          </SelectField>
          <SelectField label="Meio do mês" value={templateDraftState.midMonthRule} onChange={(event) => setTemplateDraft({ ...templateDraftState, midMonthRule: event.target.value as TemplateDraft['midMonthRule'] })}>
            <option value="pro_rata_diario">Pró-rata diário</option>
            <option value="quinzenal">Quinzenal</option>
            <option value="mes_inteiro">Mês inteiro</option>
          </SelectField>
          <Field label="Dia de vencimento" inputMode="numeric" value={templateDraftState.dueDay} onChange={(event) => setTemplateDraft({ ...templateDraftState, dueDay: event.target.value })} />
          <Field label="IVA" value={templateDraftState.taxPercent} placeholder="23%" onChange={(event) => setTemplateDraft({ ...templateDraftState, taxPercent: event.target.value })} />
          <Field label="Isenção" value={templateDraftState.exemption} onChange={(event) => setTemplateDraft({ ...templateDraftState, exemption: event.target.value })} />
          <Btn type="button" disabled={pending} onClick={submitTemplate}>Gravar modelo</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'contrato'} title="Contrato do utente" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SearchableSelect
            label="Utente"
            value={contractState.residentId}
            onChange={(residentId) => applyResident(residentId, contractState.manual)}
            placeholder="Escolher"
            options={(board?.residents ?? []).map((item) => ({ value: item.id, label: item.name }))}
          />
          {resident ? (
            <p className="text-sm text-mist">
              {resident.roomLabel} · {resident.typeName}
              {resident.stayRegime === 'centro_dia' || resident.stayRegime === 'fim_de_semana'
                ? ' · mensalidade indicada no contrato'
                : resident.suggestedCents !== null
                  ? ` · ${formatEuros(resident.suggestedCents)}`
                  : ' · sem preço na matriz'}
              {resident.suggestedBps !== null && resident.stayRegime === 'permanente' ? ` · IVA ${formatPercent(resident.suggestedBps)}` : ''}
            </p>
          ) : null}
          <SelectField
            label="Modelo"
            value={contractState.templateId}
            onChange={(event) => {
              const chosen = (board?.templates ?? templateRows).find((item) => item.id === event.target.value)
              setContractState({
                ...contractState,
                templateId: event.target.value,
                billingTiming: chosen?.billingTiming ?? contractState.billingTiming,
                extrasBillingMode: chosen?.extrasBillingMode ?? contractState.extrasBillingMode,
                midMonthRule: chosen?.midMonthRule ?? contractState.midMonthRule,
                dueDay: chosen ? String(chosen.defaultDueDay) : contractState.dueDay,
                taxPercent: chosen ? formatPercent(chosen.defaultTaxRateBps) : contractState.taxPercent,
                exemption: chosen?.defaultExemptionCode ?? contractState.exemption,
              })
            }}
          >
            <option value="">Sem modelo</option>
            {(board?.templates ?? templateRows).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </SelectField>
          <Field label="Início" type="date" value={contractState.startsOn} onChange={(event) => setContractState({ ...contractState, startsOn: event.target.value })} />
          <Field label="Fim" type="date" value={contractState.endsOn} onChange={(event) => setContractState({ ...contractState, endsOn: event.target.value })} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={contractState.manual} onChange={(event) => applyResident(contractState.residentId, event.target.checked)} />
            Valor manual
          </label>
          <Field
            label="Mensalidade"
            className="text-right tabular-nums"
            value={contractState.monthlyEuros}
            placeholder="1 850,00 €"
            onChange={(event) =>
              setContractState({
                ...contractState,
                monthlyEuros: event.target.value,
                manual: resident?.stayRegime === 'centro_dia' || resident?.stayRegime === 'fim_de_semana' ? contractState.manual : true,
              })
            }
          />
          <Field label="Motivo do valor manual" value={contractState.reason} onChange={(event) => setContractState({ ...contractState, reason: event.target.value })} />
          <Field label="IVA" className="text-right tabular-nums" value={contractState.taxPercent} placeholder="23%" onChange={(event) => setContractState({ ...contractState, taxPercent: event.target.value })} />
          <Field label="Dia de vencimento" inputMode="numeric" value={contractState.dueDay} onChange={(event) => setContractState({ ...contractState, dueDay: event.target.value })} />
          <SelectField label="Estado" value={contractState.status} onChange={(event) => setContractState({ ...contractState, status: event.target.value as ContractDraft['status'] })}>
            <option value="ativo">Ativo</option>
            <option value="suspenso">Suspenso</option>
            <option value="encerrado">Encerrado</option>
          </SelectField>
          <Btn type="button" disabled={pending} onClick={submitContract}>Gravar contrato</Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
