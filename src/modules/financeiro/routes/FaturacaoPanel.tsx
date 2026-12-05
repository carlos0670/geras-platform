import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { BillingBoard, InvoiceView, PaymentMethod } from '../schemas.ts'
import { eurosToCents, formatEuros, formatIsoDate, formatPercent, lisbonMonth, lisbonToday, lisbonYear, percentToBps, qtyToMilli } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { invoiceLabel, invoiceTone, monthLabel } from './labels.ts'
import {
  cancelChargeFn,
  creditNoteFn,
  issueFromContractFn,
  issueInvoiceFn,
  loadBillingFn,
  notifyInvoiceFn,
  registerPaymentFn,
  saveChargeFn,
  syncOverdueFn,
} from './financeiro-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Editor = 'emitir' | 'receber' | 'nota' | 'extra' | null

export function FaturacaoPanel({ issue, charges, notify }: { issue: boolean; charges: boolean; notify: boolean }) {
  const load = useServerFn(loadBillingFn)
  const issueFrom = useServerFn(issueFromContractFn)
  const issueDraft = useServerFn(issueInvoiceFn)
  const pay = useServerFn(registerPaymentFn)
  const credit = useServerFn(creditNoteFn)
  const notifyCall = useServerFn(notifyInvoiceFn)
  const saveCharge = useServerFn(saveChargeFn)
  const cancelCharge = useServerFn(cancelChargeFn)
  const sync = useServerFn(syncOverdueFn)
  const [board, setBoard] = useState<BillingBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [contractId, setContractId] = useState('')
  const [year, setYear] = useState(String(lisbonYear()))
  const [month, setMonth] = useState(String(lisbonMonth()))
  const [kind, setKind] = useState<'mensalidade' | 'extras'>('mensalidade')
  const [invoiceId, setInvoiceId] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('transferencia')
  const [reason, setReason] = useState('')
  const [residentId, setResidentId] = useState('')
  const [description, setDescription] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [unit, setUnit] = useState('')
  const [tax, setTax] = useState('23%')
  const [chargeDate, setChargeDate] = useState(lisbonToday())
  const today = lisbonToday()

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) setNotice({ tone: 'danger', text: result.message })
      else setBoard(result.board)
    })
    return () => {
      active = false
    }
  }, [load])

  function apply(result: { ok: true; board: BillingBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setFormError(result.message)
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setEditor(null)
    setNotice({ tone: 'success', text: success })
  }

  const columns: Array<DataTableColumn<InvoiceView>> = [
    { key: 'doc', header: 'Documento', cell: (row) => row.number ?? 'Rascunho' },
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'periodo', header: 'Período', cell: (row) => `${monthLabel(row.refMonth)} ${row.refYear}` },
    { key: 'venc', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
    { key: 'total', header: 'Total', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents) },
    { key: 'iva', header: 'IVA', align: 'right', numeric: true, cell: (row) => formatPercent(row.taxRateBps ?? 0) },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={invoiceTone(row.status)}>{invoiceLabel(row.status, row.dueOn, today)}</StatusBadge> },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <div className="flex flex-wrap gap-2">
          {issue && row.status === 'rascunho' ? (
            <Btn size="sm" type="button" disabled={pending} onClick={() => act(() => issueDraft({ data: { invoiceId: row.id } }), 'Fatura emitida.')}>Emitir</Btn>
          ) : null}
          {issue && (row.status === 'emitida' || row.status === 'paga_parcial' || row.status === 'em_atraso') ? (
            <Btn size="sm" tone="neutral" type="button" onClick={() => { setInvoiceId(row.id); setAmount(formatEuros(row.totalCents - row.paidCents)); setEditor('receber'); setFormError(null) }}>Receber</Btn>
          ) : null}
          {notify && row.number && row.status !== 'anulada' && row.status !== 'rascunho' ? (
            <Btn size="sm" tone="neutral" type="button" disabled={pending} onClick={() => act(() => notifyCall({ data: { invoiceId: row.id } }), 'Aviso enviado.')}>Avisar</Btn>
          ) : null}
        </div>
      ),
    },
  ]

  function act(work: () => Promise<{ ok: true; board: BillingBoard } | { ok: false; message: string }>, success: string) {
    setPending(true)
    setNotice(null)
    void work().then((result) => apply(result, success)).finally(() => setPending(false))
  }

  function submitIssue() {
    const refYear = Number(year)
    const refMonth = Number(month)
    if (!contractId || !Number.isInteger(refYear) || !Number.isInteger(refMonth)) {
      setFormError('Escolha o contrato e o período.')
      return
    }
    act(() => issueFrom({ data: { contractId, refYear, refMonth, kind } }), 'Fatura emitida.')
  }

  function submitPay() {
    const amountCents = eurosToCents(amount)
    if (!invoiceId || amountCents === null || amountCents <= 0) {
      setFormError('Indique o valor recebido.')
      return
    }
    act(() => pay({ data: { invoiceId, amountCents, method, notes: '' } }), 'Recebimento registado.')
  }

  function submitCredit() {
    if (!invoiceId || !reason.trim()) {
      setFormError('Indique o motivo da nota de crédito.')
      return
    }
    act(() => credit({ data: { invoiceId, reason } }), 'Nota de crédito emitida.')
  }

  function submitCharge() {
    const quantityMilli = qtyToMilli(quantity)
    const unitCents = eurosToCents(unit)
    const taxRateBps = percentToBps(tax)
    if (!residentId || quantityMilli === null || unitCents === null || taxRateBps === null) {
      setFormError('Confira a quantidade, o valor e o IVA.')
      return
    }
    act(
      () => saveCharge({
        data: {
          residentId,
          catalogItemId: null,
          chargeDate,
          description,
          quantityMilli,
          unitCents,
          taxRateBps,
          exemptionReason: '',
        },
      }),
      'Extra lançado.',
    )
  }

  const activeContracts = (board?.contracts ?? []).filter((contract) => contract.status === 'ativo')

  return (
    <div className="flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        {issue ? <Btn type="button" onClick={() => { setContractId(activeContracts[0]?.id ?? ''); setFormError(null); setEditor('emitir') }}>Emitir fatura</Btn> : null}
        {issue ? <Btn tone="neutral" type="button" disabled={pending} onClick={() => act(() => sync(), 'Atrasos atualizados.')}>Marcar atrasos</Btn> : null}
        {charges ? <Btn tone="neutral" type="button" onClick={() => { setResidentId(board?.residents[0]?.id ?? ''); setFormError(null); setEditor('extra') }}>Lançar extra</Btn> : null}
      </div>
      <DataTable columns={columns} rows={board?.invoices ?? []} />
      {charges ? (
        <DataTable
          columns={[
            { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
            { key: 'desc', header: 'Extra', cell: (row) => row.description },
            { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.chargeDate) },
            { key: 'total', header: 'Valor', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents) },
            { key: 'iva', header: 'IVA', align: 'right', numeric: true, cell: (row) => formatPercent(row.taxRateBps) },
            { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={row.status === 'pendente' ? 'warn' : row.status === 'faturado' ? 'brand' : 'neutral'}>{row.status === 'pendente' ? 'Pendente' : row.status === 'faturado' ? 'Faturado' : 'Cancelado'}</StatusBadge> },
            {
              key: 'acao',
              header: '',
              cell: (row) => row.status === 'pendente' ? (
                <Btn size="sm" tone="danger" type="button" disabled={pending} onClick={() => act(() => cancelCharge({ data: { chargeId: row.id } }), 'Extra cancelado.')}>Cancelar</Btn>
              ) : null,
            },
          ]}
          rows={board?.charges ?? []}
        />
      ) : null}
      <Sheet open={editor === 'emitir'} title="Emitir fatura" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Contrato" value={contractId} onChange={(event) => setContractId(event.target.value)}>
            <option value="">Escolher</option>
            {activeContracts.map((contract) => (
              <option key={contract.id} value={contract.id}>
                {contract.residentName} · {formatEuros(contract.monthlyCents)} · IVA {formatPercent(contract.taxRateBps)}
              </option>
            ))}
          </SelectField>
          <Field label="Ano" inputMode="numeric" value={year} onChange={(event) => setYear(event.target.value)} />
          <Field label="Mês" inputMode="numeric" value={month} onChange={(event) => setMonth(event.target.value)} />
          <SelectField label="Conteúdo" value={kind} onChange={(event) => setKind(event.target.value as 'mensalidade' | 'extras')}>
            <option value="mensalidade">Mensalidade</option>
            <option value="extras">Extras</option>
          </SelectField>
          <Btn type="button" disabled={pending} onClick={submitIssue}>Emitir</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'receber'} title="Registar recebimento" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Valor" className="text-right tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <SelectField label="Meio" value={method} onChange={(event) => setMethod(event.target.value as PaymentMethod)}>
            <option value="transferencia">Transferência</option>
            <option value="mbway">MB Way</option>
            <option value="multibanco">Multibanco</option>
            <option value="numerario">Numerário</option>
            <option value="debito_direto">Débito direto</option>
            <option value="cartao">Cartão</option>
          </SelectField>
          <Btn type="button" disabled={pending} onClick={submitPay}>Registar</Btn>
          <Btn tone="neutral" type="button" onClick={() => { setEditor('nota'); setFormError(null) }}>Emitir nota de crédito</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'nota'} title="Nota de crédito" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Btn tone="danger" type="button" disabled={pending} onClick={submitCredit}>Anular com nota de crédito</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'extra'} title="Lançar extra" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Utente" value={residentId} onChange={(event) => setResidentId(event.target.value)}>
            {(board?.residents ?? []).map((resident) => (
              <option key={resident.id} value={resident.id}>{resident.name}</option>
            ))}
          </SelectField>
          <Field label="Descrição" value={description} onChange={(event) => setDescription(event.target.value)} />
          <Field label="Data" type="date" value={chargeDate} onChange={(event) => setChargeDate(event.target.value)} />
          <Field label="Quantidade" className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <Field label="Preço" className="text-right tabular-nums" placeholder="12,50 €" value={unit} onChange={(event) => setUnit(event.target.value)} />
          <Field label="IVA" className="text-right tabular-nums" placeholder="23%" value={tax} onChange={(event) => setTax(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitCharge}>Lançar</Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
