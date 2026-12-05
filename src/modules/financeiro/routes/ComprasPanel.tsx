import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { BillLine, PurchaseBoard, PurchaseLine } from '../schemas.ts'
import { eurosToCents, formatEuros, formatIsoDate, lisbonToday, qtyToMilli } from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import { billLabel, billTone, purchaseLabel, purchaseTone } from './labels.ts'
import {
  approvePurchaseFn,
  createPurchaseFn,
  loadPurchasesFn,
  payBillFn,
  registerBillFn,
  rejectPurchaseFn,
  saveSupplierFn,
  submitPurchaseFn,
} from './financeiro-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Editor = 'fornecedor' | 'pedido' | 'fatura' | 'pagamento' | null

export function ComprasPanel({ request, approve, bills }: { request: boolean; approve: boolean; bills: boolean }) {
  const load = useServerFn(loadPurchasesFn)
  const saveSupplier = useServerFn(saveSupplierFn)
  const create = useServerFn(createPurchaseFn)
  const submit = useServerFn(submitPurchaseFn)
  const approveCall = useServerFn(approvePurchaseFn)
  const reject = useServerFn(rejectPurchaseFn)
  const register = useServerFn(registerBillFn)
  const pay = useServerFn(payBillFn)
  const [board, setBoard] = useState<PurchaseBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [supplierName, setSupplierName] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [itemId, setItemId] = useState('')
  const [description, setDescription] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [price, setPrice] = useState('')
  const [requestId, setRequestId] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [issuedOn, setIssuedOn] = useState(lisbonToday())
  const [dueOn, setDueOn] = useState(lisbonToday())
  const [billId, setBillId] = useState('')
  const [amount, setAmount] = useState('')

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

  function apply(result: { ok: true; board: PurchaseBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setFormError(result.message)
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setEditor(null)
    setFormError(null)
    setNotice({ tone: 'success', text: success })
  }

  function act(work: () => Promise<{ ok: true; board: PurchaseBoard } | { ok: false; message: string }>, success: string) {
    setPending(true)
    void work().then((result) => apply(result, success)).finally(() => setPending(false))
  }

  const requestColumns: Array<DataTableColumn<PurchaseLine>> = [
    { key: 'fornecedor', header: 'Fornecedor', cell: (row) => row.supplierName ?? 'Sem fornecedor' },
    { key: 'itens', header: 'Itens', align: 'right', numeric: true, cell: (row) => String(row.itemCount) },
    { key: 'valor', header: 'Estimativa', align: 'right', numeric: true, cell: (row) => formatEuros(row.estimatedCents) },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={purchaseTone(row.status)}>{purchaseLabel(row.status)}</StatusBadge> },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <div className="flex flex-wrap gap-2">
          {request && row.status === 'rascunho' ? <Btn size="sm" type="button" disabled={pending} onClick={() => act(() => submit({ data: { requestId: row.id, note: '' } }), 'Pedido submetido.')}>Submeter</Btn> : null}
          {approve && row.status === 'pendente_aprovacao' ? <Btn size="sm" type="button" disabled={pending} onClick={() => act(() => approveCall({ data: { requestId: row.id, note: '' } }), 'Pedido aprovado.')}>Aprovar</Btn> : null}
          {approve && row.status === 'pendente_aprovacao' ? <Btn size="sm" tone="danger" type="button" disabled={pending} onClick={() => act(() => reject({ data: { requestId: row.id, note: 'Recusado' } }), 'Pedido recusado.')}>Recusar</Btn> : null}
          {bills && row.status === 'aprovado' ? <Btn size="sm" tone="neutral" type="button" onClick={() => { setRequestId(row.id); setFormError(null); setEditor('fatura') }}>Registar fatura</Btn> : null}
        </div>
      ),
    },
  ]

  const billColumns: Array<DataTableColumn<BillLine>> = [
    { key: 'fornecedor', header: 'Fornecedor', cell: (row) => row.supplierName },
    { key: 'numero', header: 'Fatura', cell: (row) => row.invoiceNumber },
    { key: 'venc', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
    { key: 'total', header: 'Total', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents) },
    { key: 'aberto', header: 'Em aberto', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents - row.paidCents) },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={billTone(row.status)}>{billLabel(row.status)}</StatusBadge> },
    {
      key: 'pagar',
      header: '',
      cell: (row) => bills && row.status !== 'paga' && row.status !== 'anulada' ? (
        <Btn size="sm" type="button" onClick={() => { setBillId(row.id); setAmount(formatEuros(row.totalCents - row.paidCents)); setFormError(null); setEditor('pagamento') }}>Pagar</Btn>
      ) : null,
    },
  ]

  function submitSupplier() {
    if (!supplierName.trim()) {
      setFormError('Indique o nome.')
      return
    }
    act(() => saveSupplier({ data: { name: supplierName, taxId: '', phone: '', email: '', category: 'insumos' } }), 'Fornecedor gravado.')
  }

  function submitRequest() {
    const quantityMilli = qtyToMilli(quantity)
    const estUnitCents = eurosToCents(price)
    if (!description.trim() || quantityMilli === null || estUnitCents === null) {
      setFormError('Confira a descrição, a quantidade e o preço.')
      return
    }
    act(() => create({
      data: {
        supplierId: supplierId || null,
        notes: '',
        items: [{ supplyItemId: itemId || null, description, quantityMilli, estUnitCents }],
      },
    }), 'Pedido criado.')
  }

  function submitBill() {
    if (!requestId || !invoiceNumber.trim()) {
      setFormError('Indique o número da fatura.')
      return
    }
    act(() => register({ data: { requestId, invoiceNumber, issuedOn, dueOn } }), 'Fatura registada e stock atualizado.')
  }

  function submitPay() {
    const amountCents = eurosToCents(amount)
    if (!billId || amountCents === null) {
      setFormError('Indique o valor.')
      return
    }
    act(() => pay({ data: { billId, amountCents } }), 'Pagamento registado.')
  }

  return (
    <div className="flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        {request ? <Btn type="button" onClick={() => { setFormError(null); setEditor('fornecedor') }}>Novo fornecedor</Btn> : null}
        {request ? <Btn tone="neutral" type="button" onClick={() => { setSupplierId(board?.suppliers[0]?.id ?? ''); setItemId(board?.items[0]?.id ?? ''); setFormError(null); setEditor('pedido') }}>Novo pedido</Btn> : null}
      </div>
      <DataTable columns={requestColumns} rows={board?.requests ?? []} />
      <DataTable columns={billColumns} rows={board?.bills ?? []} />
      <Sheet open={editor === 'fornecedor'} title="Fornecedor" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Nome" value={supplierName} onChange={(event) => setSupplierName(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitSupplier}>Gravar</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'pedido'} title="Pedido de compra" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Fornecedor" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            <option value="">Sem fornecedor</option>
            {(board?.suppliers ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </SelectField>
          <SelectField label="Artigo" value={itemId} onChange={(event) => setItemId(event.target.value)}>
            <option value="">Sem artigo de stock</option>
            {(board?.items ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectField>
          <Field label="Descrição" value={description} onChange={(event) => setDescription(event.target.value)} />
          <Field label="Quantidade" className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <Field label="Preço estimado" className="text-right tabular-nums" placeholder="4,50 €" value={price} onChange={(event) => setPrice(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitRequest}>Criar rascunho</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'fatura'} title="Fatura do fornecedor" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Número" value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} />
          <Field label="Data" type="date" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} />
          <Field label="Vencimento" type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitBill}>Dar entrada</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'pagamento'} title="Pagar conta" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Valor" className="text-right tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitPay}>Registar pagamento</Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
