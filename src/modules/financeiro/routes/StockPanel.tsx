import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { StockBoard, StockItemLine, SupplyCategory } from '../schemas.ts'
import { formatEuros, formatQty, qtyToMilli } from './display-units.ts'
import { AreaField, FormStack, SelectField } from './fields.tsx'
import { movementLabel } from './labels.ts'
import { adjustStockFn, consumeStockFn, loadStockFn, saveItemFn } from './financeiro-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Editor = 'artigo' | 'saida' | 'acerto' | null

const CATEGORIES: Array<{ id: SupplyCategory; label: string }> = [
  { id: 'clinico', label: 'Clínico' },
  { id: 'higiene', label: 'Higiene' },
  { id: 'limpeza', label: 'Limpeza' },
  { id: 'alimentacao', label: 'Alimentação' },
  { id: 'manutencao', label: 'Manutenção' },
  { id: 'outros', label: 'Outros' },
]

export function StockPanel({ consume, manage }: { consume: boolean; manage: boolean }) {
  const load = useServerFn(loadStockFn)
  const save = useServerFn(saveItemFn)
  const consumeCall = useServerFn(consumeStockFn)
  const adjust = useServerFn(adjustStockFn)
  const [board, setBoard] = useState<StockBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [name, setName] = useState('')
  const [category, setCategory] = useState<SupplyCategory>('higiene')
  const [unit, setUnit] = useState('un')
  const [minQty, setMinQty] = useState('0')
  const [itemId, setItemId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [floorId, setFloorId] = useState('')
  const [reason, setReason] = useState('')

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

  function apply(result: { ok: true; board: StockBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setFormError(result.message)
      return
    }
    setBoard(result.board)
    setEditor(null)
    setNotice({ tone: 'success', text: success })
  }

  const columns: Array<DataTableColumn<StockItemLine>> = [
    { key: 'nome', header: 'Artigo', cell: (row) => row.name },
    { key: 'cat', header: 'Categoria', cell: (row) => CATEGORIES.find((item) => item.id === row.category)?.label ?? row.category },
    { key: 'qtd', header: 'Quantidade', align: 'right', numeric: true, cell: (row) => `${formatQty(row.quantityMilli)} ${row.unit}` },
    { key: 'custo', header: 'Custo médio', align: 'right', numeric: true, cell: (row) => formatEuros(row.avgUnitCents) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => row.low ? <StatusBadge tone="warn">Stock baixo</StatusBadge> : <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Ativo' : 'Inativo'}</StatusBadge>,
    },
  ]

  function submitItem() {
    const minMilli = qtyToMilli(minQty)
    if (!name.trim() || minMilli === null) {
      setFormError('Indique o nome e o mínimo.')
      return
    }
    setPending(true)
    void save({ data: { id: null, sku: '', name, category, unit, minMilli, active: true } })
      .then((result) => apply(result, 'Artigo gravado.'))
      .finally(() => setPending(false))
  }

  function submitConsume() {
    const quantityMilli = qtyToMilli(quantity)
    if (!itemId || !floorId || quantityMilli === null || !reason.trim()) {
      setFormError('Indique o artigo, a quantidade, o piso e o motivo.')
      return
    }
    setPending(true)
    void consumeCall({ data: { supplyItemId: itemId, quantityMilli, floorId, reason } })
      .then((result) => apply(result, 'Saída registada.'))
      .finally(() => setPending(false))
  }

  function submitAdjust() {
    const quantityMilli = qtyToMilli(quantity.replace(/^-/, ''))
    if (!itemId || quantityMilli === null || !reason.trim()) {
      setFormError('Indique o artigo, a quantidade e o motivo.')
      return
    }
    const quantityDeltaMilli = quantity.trim().startsWith('-') ? -quantityMilli : quantityMilli
    setPending(true)
    void adjust({ data: { supplyItemId: itemId, quantityDeltaMilli, reason } })
      .then((result) => apply(result, 'Acerto registado.'))
      .finally(() => setPending(false))
  }

  return (
    <div className="flex flex-col gap-4">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        {manage ? <Btn type="button" onClick={() => { setFormError(null); setEditor('artigo') }}>Novo artigo</Btn> : null}
        {consume ? <Btn tone="neutral" type="button" onClick={() => { setItemId(board?.items[0]?.id ?? ''); setFloorId(board?.floors[0]?.id ?? ''); setFormError(null); setEditor('saida') }}>Registar saída</Btn> : null}
        {manage ? <Btn tone="neutral" type="button" onClick={() => { setItemId(board?.items[0]?.id ?? ''); setFormError(null); setEditor('acerto') }}>Acerto de inventário</Btn> : null}
      </div>
      <DataTable columns={columns} rows={board?.items ?? []} />
      <DataTable
        density="compact"
        columns={[
          { key: 'artigo', header: 'Artigo', cell: (row) => row.itemName },
          { key: 'mov', header: 'Movimento', cell: (row) => movementLabel(row.movementType) },
          { key: 'qtd', header: 'Quantidade', align: 'right', numeric: true, cell: (row) => formatQty(row.quantityMilli) },
          { key: 'custo', header: 'Custo', align: 'right', numeric: true, cell: (row) => formatEuros(row.unitCostCents) },
          { key: 'motivo', header: 'Motivo', cell: (row) => row.reason ?? '' },
        ]}
        rows={board?.movements ?? []}
      />
      <Sheet open={editor === 'artigo'} title="Artigo de stock" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Nome" value={name} onChange={(event) => setName(event.target.value)} />
          <SelectField label="Categoria" value={category} onChange={(event) => setCategory(event.target.value as SupplyCategory)}>
            {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </SelectField>
          <Field label="Unidade" value={unit} onChange={(event) => setUnit(event.target.value)} />
          <Field label="Mínimo" className="text-right tabular-nums" value={minQty} onChange={(event) => setMinQty(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitItem}>Gravar</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'saida'} title="Saída de stock" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Artigo" value={itemId} onChange={(event) => setItemId(event.target.value)}>
            {(board?.items ?? []).filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectField>
          <Field label="Quantidade" className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <SelectField label="Piso" value={floorId} onChange={(event) => setFloorId(event.target.value)}>
            {(board?.floors ?? []).map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}
          </SelectField>
          <AreaField label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitConsume}>Registar saída</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'acerto'} title="Acerto de inventário" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SelectField label="Artigo" value={itemId} onChange={(event) => setItemId(event.target.value)}>
            {(board?.items ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectField>
          <Field label="Quantidade" hint="Use um menos à esquerda para reduzir." className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <AreaField label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitAdjust}>Registar acerto</Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
