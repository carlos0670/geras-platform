import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { SearchField } from '../../../ui/SearchField.tsx'
import type { OrderBoard, OrderLine, OrderPriority, OrderStatus } from '../schemas.ts'
import { eurosToCents, formatEuros, formatLisbonDateTime, formatQty, lisbonToday, qtyToMilli } from './display-units.ts'
import { AreaField, FormStack, SelectField } from '../../../ui/fields.tsx'
import { orderStatusLabel, orderStatusTone, priorityLabel } from './labels.ts'
import {
  cancelOrderFn,
  completeOrderFn,
  escalateOrderToTicketFn,
  issueOrderStockFn,
  loadOrdersFn,
  openOrderFn,
  openOrderPayableFn,
  startOrderFn,
} from './estrutura-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Editor = 'nova' | 'tratar' | 'insumo' | 'prestador' | null
type Target = 'piso' | 'quarto' | 'equipamento'

const PRIORITIES: OrderPriority[] = ['baixa', 'normal', 'alta', 'urgente']

export function OrdensPanel({
  create,
  manage,
  viewValues = false,
  initialFloorId,
  initialStatus,
}: {
  create: boolean
  manage: boolean
  viewValues?: boolean
  initialFloorId?: string
  initialStatus?: OrderStatus
}) {
  const load = useServerFn(loadOrdersFn)
  const openOrder = useServerFn(openOrderFn)
  const start = useServerFn(startOrderFn)
  const cancel = useServerFn(cancelOrderFn)
  const issue = useServerFn(issueOrderStockFn)
  const payable = useServerFn(openOrderPayableFn)
  const complete = useServerFn(completeOrderFn)
  const escalate = useServerFn(escalateOrderToTicketFn)
  const [board, setBoard] = useState<OrderBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<OrderPriority>('normal')
  const [target, setTarget] = useState<Target>('piso')
  const [floorId, setFloorId] = useState('')
  const [roomId, setRoomId] = useState('')
  const [equipmentId, setEquipmentId] = useState('')
  const [itemId, setItemId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [reason, setReason] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [issuedOn, setIssuedOn] = useState(lisbonToday())
  const [dueOn, setDueOn] = useState(lisbonToday())
  const [amount, setAmount] = useState('')
  const [search, setSearch] = useState('')
  const [floorFilter, setFloorFilter] = useState(initialFloorId ?? '')
  const [statusFilter, setStatusFilter] = useState<'' | OrderStatus>(initialStatus ?? '')
  const [priorityFilter, setPriorityFilter] = useState<'' | OrderPriority>('')

  useEffect(() => {
    setFloorFilter(initialFloorId ?? '')
  }, [initialFloorId])

  useEffect(() => {
    setStatusFilter(initialStatus ?? '')
  }, [initialStatus])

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

  const selected = board?.orders.find((order) => order.id === selectedId) ?? null

  function apply(result: { ok: true; board: OrderBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setFormError(result.message)
      return
    }
    setBoard(result.board)
    setEditor(null)
    setNotice({ tone: 'success', text: success })
  }

  function openTreat(row: OrderLine) {
    setSelectedId(row.id)
    setFormError(null)
    setEditor('tratar')
  }

  const columns: Array<DataTableColumn<OrderLine>> = [
    { key: 'titulo', header: 'Ordem', cell: (row) => row.title },
    { key: 'local', header: 'Local', cell: (row) => row.place },
    { key: 'prestadorNome', header: 'Prestador', cell: (row) => row.providerName ?? 'Por atribuir' },
    { key: 'prioridade', header: 'Prioridade', cell: (row) => priorityLabel(row.priority) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={orderStatusTone(row.status)}>{orderStatusLabel(row.status)}</StatusBadge>,
    },
    ...(viewValues
      ? [
          { key: 'insumos', header: 'Insumos', align: 'right' as const, numeric: true, cell: (row: OrderLine) => formatEuros(row.stockCostCents) },
          { key: 'prestador', header: 'Custo prestador', align: 'right' as const, numeric: true, cell: (row: OrderLine) => formatEuros(row.externalCostCents) },
          { key: 'total', header: 'Total', align: 'right' as const, numeric: true, cell: (row: OrderLine) => formatEuros(row.totalCents) },
        ]
      : []),
    { key: 'idade', header: 'Idade', numeric: true, cell: (row) => { const days = Math.max(0, Math.floor((Date.now() - new Date(row.openedAt).getTime()) / 86400000)); return row.status === 'aberta' || row.status === 'em_curso' ? `${days} d` : '—' } },
    { key: 'aberta', header: 'Aberta', numeric: true, cell: (row) => formatLisbonDateTime(row.openedAt) },
    {
      key: 'acao',
      header: '',
      align: 'right',
      cell: (row) => (
        <Btn size="sm" tone="ghost" type="button" onClick={() => openTreat(row)}>
          Abrir
        </Btn>
      ),
    },
  ]

  function submitOpen() {
    const floor = target === 'piso' ? floorId || null : null
    const room = target === 'quarto' ? roomId || null : null
    const piece = target === 'equipamento' ? equipmentId || null : null
    if (!title.trim() || (!floor && !room && !piece)) {
      setFormError('Indique o título e o piso, o quarto ou o equipamento.')
      return
    }
    setPending(true)
    void openOrder({
      data: { title, description, priority, floorId: floor, roomId: room, equipmentId: piece },
    })
      .then((result) => apply(result, 'Ordem aberta.'))
      .finally(() => setPending(false))
  }

  function run(work: Promise<{ ok: true; board: OrderBoard } | { ok: false; message: string }>, success: string) {
    setPending(true)
    void work.then((result) => apply(result, success)).finally(() => setPending(false))
  }

  function submitStock() {
    const quantityMilli = qtyToMilli(quantity)
    if (!selected || !itemId || quantityMilli === null || !reason.trim()) {
      setFormError('Indique o artigo, a quantidade e o motivo.')
      return
    }
    run(issue({ data: { orderId: selected.id, supplyItemId: itemId, quantityMilli, reason } }), 'Insumo registado.')
  }

  function submitPayable() {
    const totalCents = eurosToCents(amount)
    if (!selected || !supplierId || !invoiceNumber.trim() || !issuedOn || !dueOn || totalCents === null || totalCents <= 0) {
      setFormError('Indique o prestador, a fatura, as datas e o valor.')
      return
    }
    run(
      payable({
        data: { orderId: selected.id, supplierId, invoiceNumber, issuedOn, dueOn, totalCents },
      }),
      'Conta a pagar registada.',
    )
  }

  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const needle = normalize(search)
  const filteredOrders = [...(board?.orders ?? [])].sort((a, b) => ((a.status === 'aberta' || a.status === 'em_curso' ? 0 : 1) - (b.status === 'aberta' || b.status === 'em_curso' ? 0 : 1)) || ({ urgente: 0, alta: 1, normal: 2, baixa: 3 }[a.priority] - { urgente: 0, alta: 1, normal: 2, baixa: 3 }[b.priority]) || a.openedAt.localeCompare(b.openedAt)).filter((row) => {
    if (floorFilter && row.floorId !== floorFilter) return false
    if (statusFilter && row.status !== statusFilter) return false
    if (priorityFilter && row.priority !== priorityFilter) return false
    if (needle && !normalize(`${row.title} ${row.description} ${row.place} ${row.providerName ?? ''}`).includes(needle)) return false
    return true
  })

  return (
    <div className="flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {create ? (
        <div>
          <Btn
            type="button"
            onClick={() => {
              setFormError(null)
              setTitle('')
              setDescription('')
              setPriority('normal')
              setTarget('piso')
              setFloorId(board?.floors[0]?.id ?? '')
              setRoomId(board?.rooms[0]?.id ?? '')
              setEquipmentId(board?.equipment[0]?.id ?? '')
              setEditor('nova')
            }}
          >
            Nova ordem
          </Btn>
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <SearchField value={search} onChange={setSearch} placeholder="Pesquisar título, descrição ou local" ariaLabel="Pesquisar ordens" />
        <SelectField label="Estado" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as '' | OrderStatus)}>
          <option value="">Todos os estados</option>
          {(['aberta', 'em_curso', 'concluida', 'cancelada'] as OrderStatus[]).map((item) => (
            <option key={item} value={item}>{orderStatusLabel(item)}</option>
          ))}
        </SelectField>
        <SelectField label="Prioridade" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as '' | OrderPriority)}>
          <option value="">Todas as prioridades</option>
          {PRIORITIES.map((item) => <option key={item} value={item}>{priorityLabel(item)}</option>)}
        </SelectField>
        <SelectField label="Piso" value={floorFilter} onChange={(event) => setFloorFilter(event.target.value)}>
          <option value="">Todos os pisos</option>
          {(board?.floors ?? []).map((floor) => <option key={floor.id} value={floor.id}>{floor.label}</option>)}
        </SelectField>
      </div>
      <DataTable
        columns={columns}
        rows={filteredOrders}
        loading={board === null}
        emptyMessage="Sem ordens para este filtro."
      />
      <Sheet open={editor === 'nova'} title="Nova ordem" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Título" value={title} onChange={(event) => setTitle(event.target.value)} />
          <AreaField label="Descrição" value={description} onChange={(event) => setDescription(event.target.value)} />
          <SelectField label="Prioridade" value={priority} onChange={(event) => setPriority(event.target.value as OrderPriority)}>
            {PRIORITIES.map((item) => (
              <option key={item} value={item}>
                {priorityLabel(item)}
              </option>
            ))}
          </SelectField>
          <SelectField label="Vínculo" value={target} onChange={(event) => setTarget(event.target.value as Target)}>
            <option value="piso">Piso</option>
            <option value="quarto">Quarto</option>
            <option value="equipamento">Equipamento</option>
          </SelectField>
          {target === 'piso' ? (
            <SelectField label="Piso" value={floorId} onChange={(event) => setFloorId(event.target.value)}>
              {(board?.floors ?? []).map((floor) => (
                <option key={floor.id} value={floor.id}>
                  {floor.label}
                </option>
              ))}
            </SelectField>
          ) : null}
          {target === 'quarto' ? (
            <SelectField label="Quarto" value={roomId} onChange={(event) => setRoomId(event.target.value)}>
              {(board?.rooms ?? []).map((room) => (
                <option key={room.id} value={room.id}>
                  {room.label}
                </option>
              ))}
            </SelectField>
          ) : null}
          {target === 'equipamento' ? (
            <SelectField label="Equipamento" value={equipmentId} onChange={(event) => setEquipmentId(event.target.value)}>
              {(board?.equipment ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </SelectField>
          ) : null}
          <Btn type="button" disabled={pending} onClick={submitOpen}>
            Abrir ordem
          </Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'tratar' && selected !== null} title={selected?.title ?? 'Ordem'} side="right" onClose={() => setEditor(null)}>
        {selected ? (
          <FormStack>
            {formError ? <Notice>{formError}</Notice> : null}
            <p className="text-sm">{selected.place}</p>
            <p className="text-sm text-mist">{selected.description}</p>
            <p>
              <StatusBadge tone={orderStatusTone(selected.status)}>{orderStatusLabel(selected.status)}</StatusBadge>
            </p>
            <p className="text-sm tabular-nums">Prioridade {priorityLabel(selected.priority)}</p>
            <p className="text-sm tabular-nums">Aberta em {formatLisbonDateTime(selected.openedAt)}</p>
            {selected.closedAt ? <p className="text-sm tabular-nums">Fecho {formatLisbonDateTime(selected.closedAt)}</p> : null}
            {viewValues ? (
              <>
                <p className="text-right text-sm tabular-nums">Insumos {formatEuros(selected.stockCostCents)}</p>
                <p className="text-right text-sm tabular-nums">Prestador {formatEuros(selected.externalCostCents)}</p>
                <p className="text-right text-sm font-semibold tabular-nums">Total {formatEuros(selected.totalCents)}</p>
              </>
            ) : null}
            {manage && selected.status === 'aberta' ? (
              <Btn type="button" disabled={pending} onClick={() => run(start({ data: { orderId: selected.id } }), 'Ordem em curso.')}>
                Assumir
              </Btn>
            ) : null}
            {manage && selected.status === 'em_curso' ? (
              <>
                <Btn
                  type="button"
                  tone="neutral"
                  onClick={() => {
                    setFormError(null)
                    setItemId(board?.catalog.items[0]?.id ?? '')
                    setQuantity('1')
                    setReason('')
                    setEditor('insumo')
                  }}
                >
                  Registar insumo
                </Btn>
                <Btn
                  type="button"
                  tone="neutral"
                  onClick={() => {
                    setFormError(null)
                    setSupplierId(board?.catalog.suppliers[0]?.id ?? '')
                    setInvoiceNumber('')
                    setIssuedOn(lisbonToday())
                    setDueOn(lisbonToday())
                    setAmount('')
                    setEditor('prestador')
                  }}
                >
                  Conta do prestador
                </Btn>
                <Btn type="button" disabled={pending} onClick={() => run(complete({ data: { orderId: selected.id } }), 'Ordem concluída.')}>
                  Concluir
                </Btn>
              </>
            ) : null}
            {manage && (selected.status === 'aberta' || selected.status === 'em_curso') ? (
              <>
                <Btn
                  type="button"
                  tone="neutral"
                  disabled={pending}
                  onClick={async () => {
                    setPending(true)
                    setFormError(null)
                    try {
                      const res = await escalate({ data: { orderId: selected.id } })
                      if (!res.ok) {
                        setFormError(res.message)
                        return
                      }
                      setEditor(null)
                      setNotice({
                        tone: 'success',
                        text: `Ordem escalada para o Ticket ${res.board.ticketCode}.`,
                      })
                    } finally {
                      setPending(false)
                    }
                  }}
                >
                  Escalar para Ticket
                </Btn>
                <Btn
                  type="button"
                  tone="danger"
                  disabled={pending}
                  onClick={() => run(cancel({ data: { orderId: selected.id } }), 'Ordem cancelada.')}
                >
                  Cancelar ordem
                </Btn>
              </>
            ) : null}
          </FormStack>
        ) : null}
      </Sheet>
      <Sheet open={editor === 'insumo'} title="Insumo da ordem" side="right" onClose={() => setEditor('tratar')}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Artigo" value={itemId} onChange={(event) => setItemId(event.target.value)}>
            {(board?.catalog.items ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {formatQty(item.quantityMilli)} {item.unit}
              </option>
            ))}
          </SelectField>
          <Field label="Quantidade" className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <AreaField label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitStock}>
            Registar insumo
          </Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'prestador'} title="Conta do prestador" side="right" onClose={() => setEditor('tratar')}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Prestador" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            {(board?.catalog.suppliers ?? []).map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </SelectField>
          <Field label="Número da fatura" value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} />
          <Field label="Data" type="date" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} />
          <Field label="Vencimento" type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} />
          <Field label="Valor" className="text-right tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitPayable}>
            Registar conta
          </Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
