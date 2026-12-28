import { useEffect, useMemo, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import {
  billCategories,
  supplierCategories,
  type BillCategory,
  type BillLine,
  type BillStatus,
  type PurchaseBoard,
  type PurchaseLine,
  type SupplierCategory,
} from '../schemas.ts'
import { eurosToCents, formatEuros, formatIsoDate, lisbonToday, qtyToMilli } from './display-units.ts'
import { FormStack, SelectField } from '../../../ui/fields.tsx'
import {
  approvePurchaseFn,
  cancelPurchaseFn,
  createPurchaseFn,
  loadPurchasesFn,
  payBillFn,
  registerBillFn,
  registerDirectBillFn,
  rejectPurchaseFn,
  saveSupplierFn,
  submitPurchaseFn,
} from './financeiro-fns.ts'
import { billLabel, billOriginLabel, billTone, categoryLabel, purchaseLabel, purchaseTone } from './labels.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }

function plusDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function ComprasPanel({ request, approve, bills }: { request: boolean; approve: boolean; bills: boolean }) {
  const load = useServerFn(loadPurchasesFn)
  const addSupplier = useServerFn(saveSupplierFn)
  const create = useServerFn(createPurchaseFn)
  const submit = useServerFn(submitPurchaseFn)
  const approveOne = useServerFn(approvePurchaseFn)
  const reject = useServerFn(rejectPurchaseFn)
  const cancel = useServerFn(cancelPurchaseFn)
  const register = useServerFn(registerBillFn)
  const registerDirect = useServerFn(registerDirectBillFn)
  const pay = useServerFn(payBillFn)
  const [board, setBoard] = useState<PurchaseBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)

  const today = lisbonToday()
  const currentMonthPrefix = today.slice(0, 7)

  const [supplierOpen, setSupplierOpen] = useState(false)
  const [supplierName, setSupplierName] = useState('')
  const [supplierCategory, setSupplierCategory] = useState<SupplierCategory>('insumos')
  const [supplierTaxId, setSupplierTaxId] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [supplierEmail, setSupplierEmail] = useState('')

  const [requestOpen, setRequestOpen] = useState(false)
  const [supplierId, setSupplierId] = useState('')
  const [itemId, setItemId] = useState('')
  const [description, setDescription] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [unitEuros, setUnitEuros] = useState('0,00')
  const [notes, setNotes] = useState('')

  const [billTarget, setBillTarget] = useState<PurchaseLine | null>(null)
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [issuedOn, setIssuedOn] = useState(today)
  const [dueOn, setDueOn] = useState(plusDays(today, 30))
  const [billCategory, setBillCategory] = useState<BillCategory>('insumos')

  const [directOpen, setDirectOpen] = useState(false)
  const [directSupplierId, setDirectSupplierId] = useState('')
  const [directCategory, setDirectCategory] = useState<BillCategory>('energia')
  const [directNumber, setDirectNumber] = useState('')
  const [directIssuedOn, setDirectIssuedOn] = useState(today)
  const [directDueOn, setDirectDueOn] = useState(plusDays(today, 30))
  const [directEuros, setDirectEuros] = useState('')
  const [directNotes, setDirectNotes] = useState('')

  const [payTarget, setPayTarget] = useState<BillLine | null>(null)
  const [payEuros, setPayEuros] = useState('')

  const [billSearch, setBillSearch] = useState('')
  const [billCategoryFilter, setBillCategoryFilter] = useState('')
  const [billStatusFilter, setBillStatusFilter] = useState<'' | BillStatus>('')

  function apply(result: { ok: true; board: PurchaseBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setSupplierOpen(false)
    setRequestOpen(false)
    setBillTarget(null)
    setDirectOpen(false)
    setPayTarget(null)
    setNotice({ tone: 'success', text: success })
  }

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

  const kpis = useMemo(() => {
    const requests = board?.requests ?? []
    const billRows = board?.bills ?? []
    const pendingRequests = requests.filter((row) => row.status === 'pendente_aprovacao').length
    const approvedToBill = requests.filter((row) => row.status === 'aprovado').length
    const openBillsCents = billRows
      .filter((row) => row.status === 'aberta' || row.status === 'paga_parcial' || row.status === 'atrasada')
      .reduce((sum, row) => sum + (row.totalCents - row.paidCents), 0)
    const paidThisMonthCents = billRows
      .filter((row) => row.issuedOn.startsWith(currentMonthPrefix) && row.paidCents > 0)
      .reduce((sum, row) => sum + row.paidCents, 0)
    return { pendingRequests, approvedToBill, openBillsCents, paidThisMonthCents }
  }, [board?.bills, board?.requests, currentMonthPrefix])

  const filteredBills = useMemo(() => {
    const rows = board?.bills ?? []
    const needle = billSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
    return rows.filter((row) => {
      if (billCategoryFilter && row.category !== billCategoryFilter) return false
      if (billStatusFilter && row.status !== billStatusFilter) return false
      if (needle) {
        const hay = `${row.supplierName} ${row.invoiceNumber} ${categoryLabel(row.category)} ${billOriginLabel(row)}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [billCategoryFilter, billSearch, billStatusFilter, board?.bills])

  const requestColumns: Array<DataTableColumn<PurchaseLine>> = [
    { key: 'fornecedor', header: 'Fornecedor / Prestador', cell: (row) => row.supplierName ?? '—' },
    { key: 'itens', header: 'Linhas', align: 'right', numeric: true, cell: (row) => String(row.itemCount) },
    { key: 'estimado', header: 'Estimativa', align: 'right', numeric: true, cell: (row) => formatEuros(row.estimatedCents) },
    {
      key: 'notas',
      header: 'Notas',
      cell: (row) => <span className="text-xs text-mist">{row.notes ?? '—'}</span>,
    },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={purchaseTone(row.status)}>{purchaseLabel(row.status)}</StatusBadge> },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex flex-wrap justify-end gap-2">
          {request && row.status === 'rascunho' ? (
            <Btn
              size="sm"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void submit({ data: { requestId: row.id, note: '' } })
                  .then((result) => apply(result, 'Pedido submetido.'))
                  .finally(() => setPending(false))
              }}
            >
              Submeter
            </Btn>
          ) : null}
          {approve && row.status === 'pendente_aprovacao' ? (
            <Btn
              size="sm"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void approveOne({ data: { requestId: row.id, note: '' } })
                  .then((result) => apply(result, 'Pedido aprovado.'))
                  .finally(() => setPending(false))
              }}
            >
              Aprovar
            </Btn>
          ) : null}
          {approve && row.status === 'pendente_aprovacao' ? (
            <Btn
              size="sm"
              tone="danger"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void reject({ data: { requestId: row.id, note: '' } })
                  .then((result) => apply(result, 'Pedido recusado.'))
                  .finally(() => setPending(false))
              }}
            >
              Recusar
            </Btn>
          ) : null}
          {bills && row.status === 'aprovado' ? (
            <Btn
              size="sm"
              tone="neutral"
              onClick={() => {
                setBillTarget(row)
                setInvoiceNumber('')
                setIssuedOn(today)
                setDueOn(plusDays(today, 30))
                setBillCategory('insumos')
              }}
            >
              Registar fatura
            </Btn>
          ) : null}
          {request && (row.status === 'rascunho' || row.status === 'pendente_aprovacao' || row.status === 'aprovado') ? (
            <Btn
              size="sm"
              tone="danger"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void cancel({ data: { requestId: row.id, note: '' } })
                  .then((result) => apply(result, 'Pedido cancelado.'))
                  .finally(() => setPending(false))
              }}
            >
              Cancelar
            </Btn>
          ) : null}
        </span>
      ),
    },
  ]

  const billColumns: Array<DataTableColumn<BillLine>> = [
    { key: 'fornecedor', header: 'Fornecedor / Prestador', cell: (row) => row.supplierName },
    { key: 'fatura', header: 'Documento', cell: (row) => <span className="tabular-nums">{row.invoiceNumber}</span> },
    {
      key: 'categoria',
      header: 'Categoria / Origem',
      cell: (row) => (
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-ink">{categoryLabel(row.category)}</span>
          <span className="text-xs text-mist">{billOriginLabel(row)}</span>
        </span>
      ),
    },
    { key: 'emissao', header: 'Emissão', numeric: true, cell: (row) => formatIsoDate(row.issuedOn) },
    { key: 'vencimento', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
    { key: 'total', header: 'Total', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents) },
    { key: 'aberto', header: 'Em aberto', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents - row.paidCents) },
    { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={billTone(row.status)}>{billLabel(row.status)}</StatusBadge> },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        bills && (row.status === 'aberta' || row.status === 'paga_parcial' || row.status === 'atrasada') ? (
          <Btn
            size="sm"
            onClick={() => {
              setPayTarget(row)
              setPayEuros(formatEuros(row.totalCents - row.paidCents).replace(' €', ''))
            }}
          >
            Pagar
          </Btn>
        ) : null,
    },
  ]

  return (
    <div className="mt-4 flex flex-col gap-6">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Pedidos pendentes</p>
          <p className="mt-1 text-2xl font-semibold text-warn tabular-nums">{kpis.pendingRequests}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Aprovados por faturar</p>
          <p className="mt-1 text-2xl font-semibold text-pine tabular-nums">{kpis.approvedToBill}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Contas em aberto</p>
          <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{formatEuros(kpis.openBillsCents)}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Pago no mês</p>
          <p className="mt-1 text-2xl font-semibold text-success tabular-nums">{formatEuros(kpis.paidThisMonthCents)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-mist">Pedidos de compra, orçamentos, serviços fixos e contas a pagar.</p>
        <div className="flex flex-wrap gap-2">
          {request ? (
            <Btn
              tone="neutral"
              onClick={() => {
                setSupplierName('')
                setSupplierCategory('insumos')
                setSupplierTaxId('')
                setSupplierPhone('')
                setSupplierEmail('')
                setSupplierOpen(true)
              }}
            >
              + Fornecedor / prestador
            </Btn>
          ) : null}
          {request ? (
            <Btn tone="neutral" onClick={() => setRequestOpen(true)}>
              + Novo pedido
            </Btn>
          ) : null}
          {bills ? (
            <Btn
              onClick={() => {
                setDirectSupplierId(board?.suppliers[0]?.id ?? '')
                setDirectCategory('energia')
                setDirectNumber('')
                setDirectIssuedOn(today)
                setDirectDueOn(plusDays(today, 30))
                setDirectEuros('')
                setDirectNotes('')
                setDirectOpen(true)
              }}
            >
              + Registar serviço / despesa
            </Btn>
          ) : null}
        </div>
      </div>

      {board ? (
        <section aria-labelledby="compras-pedidos-titulo" className="flex flex-col gap-3">
          <h3 id="compras-pedidos-titulo" className="text-lg font-semibold text-ink">
            Pedidos &amp; Orçamentos
          </h3>
          <DataTable columns={requestColumns} rows={board.requests} density="compact" />
        </section>
      ) : (
        <p className="text-mist">A carregar compras e serviços...</p>
      )}

      {board ? (
        <section aria-labelledby="compras-contas-titulo" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="compras-contas-titulo" className="text-lg font-semibold text-ink">
              Contas a Pagar
            </h3>
            <span className="text-xs text-mist tabular-nums">
              {filteredBills.length} {filteredBills.length === 1 ? 'registo' : 'registos'}
            </span>
          </div>
          <search className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-sand-muted p-3" aria-label="Filtrar contas a pagar">
            <div className="min-w-56 flex-1">
              <Field
                id="bill-search"
                label="Pesquisar"
                size="sm"
                placeholder="Fornecedor, documento ou origem..."
                value={billSearch}
                onChange={(event) => setBillSearch(event.target.value)}
              />
            </div>
            <div className="w-44">
              <SelectField
                id="bill-category-filter"
                label="Categoria"
                value={billCategoryFilter}
                onChange={(event) => setBillCategoryFilter(event.target.value)}
              >
                <option value="">Todas</option>
                {billCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryLabel(cat)}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className="w-44">
              <SelectField
                id="bill-status-filter"
                label="Estado"
                value={billStatusFilter}
                onChange={(event) => setBillStatusFilter(event.target.value as '' | BillStatus)}
              >
                <option value="">Todos</option>
                <option value="aberta">Aberta</option>
                <option value="paga_parcial">Paga parcial</option>
                <option value="atrasada">Atrasada</option>
                <option value="paga">Paga</option>
                <option value="anulada">Anulada</option>
              </SelectField>
            </div>
          </search>
          <DataTable columns={billColumns} rows={filteredBills} density="compact" />
        </section>
      ) : null}

      <Sheet open={supplierOpen} title="Novo fornecedor / prestador" side="right" onClose={() => setSupplierOpen(false)}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setPending(true)
            void addSupplier({
              data: {
                name: supplierName,
                taxId: supplierTaxId,
                phone: supplierPhone,
                email: supplierEmail,
                category: supplierCategory,
              },
            })
              .then((result) => apply(result, 'Fornecedor / prestador registado.'))
              .finally(() => setPending(false))
          }}
        >
          <FormStack>
            <Field label="Nome" required value={supplierName} onChange={(event) => setSupplierName(event.target.value)} />
            <SelectField
              label="Categoria"
              value={supplierCategory}
              onChange={(event) => setSupplierCategory(event.target.value as SupplierCategory)}
            >
              {supplierCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {categoryLabel(cat)}
                </option>
              ))}
            </SelectField>
            <Field label="NIF" value={supplierTaxId} onChange={(event) => setSupplierTaxId(event.target.value)} />
            <Field label="Telefone" value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)} />
            <Field label="Email" type="email" value={supplierEmail} onChange={(event) => setSupplierEmail(event.target.value)} />
            <Btn type="submit" disabled={pending}>
              Guardar
            </Btn>
          </FormStack>
        </form>
      </Sheet>

      <Sheet open={requestOpen} title="Novo pedido de compra" side="right" onClose={() => setRequestOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const qty = qtyToMilli(quantity)
              const unit = eurosToCents(unitEuros)
              if (!qty || unit === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              setPending(true)
              void create({
                data: {
                  supplierId: supplierId || null,
                  notes,
                  items: [{ supplyItemId: itemId || null, description, quantityMilli: qty, estUnitCents: unit }],
                },
              })
                .then((result) => apply(result, 'Pedido criado em rascunho.'))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Fornecedor / Prestador" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
                <option value="">Por escolher</option>
                {board.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Artigo de stock (opcional)"
                value={itemId}
                onChange={(event) => {
                  const chosen = board.items.find((item) => item.id === event.target.value)
                  setItemId(event.target.value)
                  if (chosen && !description) setDescription(chosen.name)
                }}
              >
                <option value="">Serviço / fora de stock</option>
                {board.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SelectField>
              <Field label="Descrição" required value={description} onChange={(event) => setDescription(event.target.value)} />
              <Field label="Quantidade" inputMode="decimal" className="tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
              <Field label="Preço unitário estimado (€)" inputMode="decimal" className="tabular-nums" value={unitEuros} onChange={(event) => setUnitEuros(event.target.value)} />
              <Field label="Notas" value={notes} onChange={(event) => setNotes(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar rascunho
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={billTarget !== null} title="Registar fatura do pedido" side="right" onClose={() => setBillTarget(null)}>
        {billTarget ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              setPending(true)
              void register({
                data: {
                  requestId: billTarget.id,
                  invoiceNumber,
                  issuedOn,
                  dueOn,
                  category: billCategory,
                },
              })
                .then((result) => apply(result, 'Fatura registada e stock atualizado (quando aplicável).'))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <p className="text-sm text-mist">
                {billTarget.supplierName ?? 'Fornecedor'} · Estimativa{' '}
                <span className="font-medium text-ink tabular-nums">{formatEuros(billTarget.estimatedCents)}</span>
              </p>
              <SelectField
                label="Categoria"
                value={billCategory}
                onChange={(event) => setBillCategory(event.target.value as BillCategory)}
              >
                {billCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryLabel(cat)}
                  </option>
                ))}
              </SelectField>
              <Field label="Número da fatura" required value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} />
              <Field label="Emissão" type="date" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} />
              <Field label="Vencimento" type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Registar
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={directOpen} title="Registar serviço / despesa" side="right" onClose={() => setDirectOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const totalCents = eurosToCents(directEuros)
              if (!directSupplierId || totalCents === null || totalCents <= 0) {
                setNotice({ tone: 'danger', text: 'indique o fornecedor e um valor válido' })
                return
              }
              setPending(true)
              void registerDirect({
                data: {
                  supplierId: directSupplierId,
                  category: directCategory,
                  invoiceNumber: directNumber,
                  issuedOn: directIssuedOn,
                  dueOn: directDueOn,
                  totalCents,
                  notes: directNotes,
                },
              })
                .then((result) => apply(result, 'Despesa registada em contas a pagar.'))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Fornecedor / Prestador" required value={directSupplierId} onChange={(event) => setDirectSupplierId(event.target.value)}>
                <option value="">Escolha o fornecedor</option>
                {board.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Categoria"
                value={directCategory}
                onChange={(event) => setDirectCategory(event.target.value as BillCategory)}
              >
                {billCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryLabel(cat)}
                  </option>
                ))}
              </SelectField>
              <Field label="Número da fatura" required value={directNumber} onChange={(event) => setDirectNumber(event.target.value)} />
              <Field label="Data de emissão" type="date" value={directIssuedOn} onChange={(event) => setDirectIssuedOn(event.target.value)} />
              <Field label="Vencimento" type="date" value={directDueOn} onChange={(event) => setDirectDueOn(event.target.value)} />
              <Field
                label="Valor total (€)"
                inputMode="decimal"
                required
                className="tabular-nums"
                placeholder="150,00"
                value={directEuros}
                onChange={(event) => setDirectEuros(event.target.value)}
              />
              <Field label="Notas" maxLength={300} value={directNotes} onChange={(event) => setDirectNotes(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Registar despesa
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={payTarget !== null} title="Pagar conta" side="right" onClose={() => setPayTarget(null)}>
        {payTarget ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const cents = eurosToCents(payEuros)
              if (!cents) {
                setNotice({ tone: 'danger', text: 'valor inválido' })
                return
              }
              setPending(true)
              void pay({ data: { billId: payTarget.id, amountCents: cents } })
                .then((result) => apply(result, 'Pagamento registado.'))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <p className="text-sm text-mist">
                {payTarget.supplierName} · <span className="tabular-nums">{payTarget.invoiceNumber}</span>
              </p>
              <Field label="Valor (€)" inputMode="decimal" className="tabular-nums" value={payEuros} onChange={(event) => setPayEuros(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Registar pagamento
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>
    </div>
  )
}
