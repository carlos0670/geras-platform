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
import type { ResidentOwnership, StockBoard, StockItemLine, SupplyCategory, UsageScope } from '../schemas.ts'
import { eurosToCents, formatEuros, formatQty, qtyToMilli } from './display-units.ts'
import { AreaField, FormStack, SelectField } from '../../../ui/fields.tsx'
import { movementLabel, ownershipLabel, scopeLabel } from './labels.ts'
import { adjustStockFn, changeResidentStockFn, consumeStockFn, issueResidentStockFn, loadStockFn, receiveResidentGoodsFn, saveItemFn } from './financeiro-fns.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type Editor = 'artigo' | 'saida' | 'acerto' | 'utente' | 'farmacia' | null
type ScopeFilter = 'todos' | 'interno' | 'utentes'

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
  const issueResident = useServerFn(issueResidentStockFn)
  const receiveGoods = useServerFn(receiveResidentGoodsFn)
  const changePharmacy = useServerFn(changeResidentStockFn)
  const [board, setBoard] = useState<StockBoard | null>(null)
  const [scope, setScope] = useState<ScopeFilter>('todos')
  const [usageScope, setUsageScope] = useState<UsageScope>('interno')
  const [chargeEuros, setChargeEuros] = useState('')
  const [residentId, setResidentId] = useState('')
  const [chargeAccount, setChargeAccount] = useState(false)
  const [ownership, setOwnership] = useState<ResidentOwnership>('familia')
  const [itemName, setItemName] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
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
  type StockTab = 'geral' | 'movimentos' | 'utente'
  const [activeTab, setActiveTab] = useState<StockTab>('geral')
  const [itemSearch, setItemSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'' | SupplyCategory>('')
  const [lowOnly, setLowOnly] = useState(false)
  const [movementSearch, setMovementSearch] = useState('')
  const [pharmacySearch, setPharmacySearch] = useState('')
  const [pharmacyLowOnly, setPharmacyLowOnly] = useState(false)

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
    { key: 'ambito', header: 'Âmbito', cell: (row) => <StatusBadge tone={row.usageScope === 'interno' ? 'neutral' : 'brand'}>{scopeLabel(row.usageScope)}</StatusBadge> },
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
    const defaultChargeCents = chargeEuros.trim() ? eurosToCents(chargeEuros) : null
    if (!name.trim() || minMilli === null || (chargeEuros.trim() && defaultChargeCents === null)) {
      setFormError('Indique o nome, o mínimo e, se houver, o preço em euros.')
      return
    }
    setPending(true)
    void save({ data: { id: null, sku: '', name, category, unit, minMilli, active: true, usageScope, defaultChargeCents } })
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
        {consume ? <Btn tone="neutral" type="button" onClick={() => { setItemId(board?.items.find((item) => item.usageScope !== 'interno')?.id ?? ''); setResidentId(board?.residents[0]?.id ?? ''); setChargeAccount(false); setFormError(null); setEditor('utente') }}>Saída para utente</Btn> : null}
        {manage ? <Btn tone="neutral" type="button" onClick={() => { setItemId(board?.items[0]?.id ?? ''); setFormError(null); setEditor('acerto') }}>Acerto de inventário</Btn> : null}
        {manage ? <Btn tone="neutral" type="button" onClick={() => { setResidentId(board?.residents[0]?.id ?? ''); setOwnership('familia'); setChargeAccount(false); setFormError(null); setEditor('farmacia') }}>Entrada na farmácia do utente</Btn> : null}
      </div>
      <div role="tablist" aria-label="Secções de stock" className="flex gap-1 overflow-x-auto rounded-full bg-sand-muted p-1">
        {([
          ['geral', 'Stock geral'],
          ['movimentos', 'Movimentos'],
          ['utente', 'Stock e farmácia por utente'],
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
      {activeTab === 'geral' ? (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-3">
            <SearchField value={itemSearch} onChange={setItemSearch} placeholder="Pesquisar artigo" ariaLabel="Pesquisar artigos" />
            <SelectField label="Categoria" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as '' | SupplyCategory)}>
              <option value="">Todas</option>
              {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </SelectField>
            <SelectField label="Âmbito" value={scope} onChange={(event) => setScope(event.target.value as ScopeFilter)}>
              <option value="todos">Todos</option>
              <option value="interno">Interno</option>
              <option value="utentes">Consumível de utentes</option>
            </SelectField>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={lowOnly} onChange={(event) => setLowOnly(event.target.checked)} /> Só stock baixo</label>
          <DataTable
            columns={columns}
            rows={(board?.items ?? []).filter((item) => {
              if (scope === 'interno' ? item.usageScope !== 'interno' : scope === 'utentes' ? item.usageScope === 'interno' : false) return false
              if (categoryFilter && item.category !== categoryFilter) return false
              if (lowOnly && !item.low) return false
              const needle = itemSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
              return !needle || item.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
            })}
            loading={board === null}
          />
        </div>
      ) : null}
      {activeTab === 'movimentos' ? (
        <div className="flex flex-col gap-3">
          <SearchField value={movementSearch} onChange={setMovementSearch} placeholder="Pesquisar artigo, motivo ou piso" ariaLabel="Pesquisar movimentos" />
          <DataTable
            density="compact"
            columns={[
              { key: 'artigo', header: 'Artigo', cell: (row) => row.itemName },
              { key: 'mov', header: 'Movimento', cell: (row) => movementLabel(row.movementType) },
              { key: 'qtd', header: 'Quantidade', align: 'right', numeric: true, cell: (row) => formatQty(row.quantityMilli) },
              { key: 'custo', header: 'Custo', align: 'right', numeric: true, cell: (row) => formatEuros(row.unitCostCents) },
              { key: 'motivo', header: 'Motivo', cell: (row) => row.reason ?? '' },
            ]}
            rows={(board?.movements ?? []).filter((row) => {
              const needle = movementSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
              return !needle || `${row.itemName} ${row.reason ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
            })}
            loading={board === null}
            pageSize={25}
          />
        </div>
      ) : null}
      <Sheet open={editor === 'artigo'} title="Artigo de stock" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <Field label="Nome" value={name} onChange={(event) => setName(event.target.value)} />
          <SelectField label="Categoria" value={category} onChange={(event) => setCategory(event.target.value as SupplyCategory)}>
            {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </SelectField>
          <Field label="Unidade" value={unit} onChange={(event) => setUnit(event.target.value)} />
          <SelectField label="Âmbito" value={usageScope} onChange={(event) => setUsageScope(event.target.value as UsageScope)}>
            <option value="interno">Material interno</option>
            <option value="utente">Consumível de utentes</option>
            <option value="misto">Misto</option>
          </SelectField>
          <Field label="Preço ao utente" placeholder="0,00" className="text-right tabular-nums" value={chargeEuros} onChange={(event) => setChargeEuros(event.target.value)} />
          <Field label="Mínimo" className="text-right tabular-nums" value={minQty} onChange={(event) => setMinQty(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitItem}>Gravar</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'saida'} title="Saída de stock" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SearchableSelect label="Artigo" value={itemId} onChange={setItemId} placeholder="Escolher artigo" options={(board?.items ?? []).filter((item) => item.active).map((item) => ({ value: item.id, label: item.name }))} />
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
          <SearchableSelect label="Artigo" value={itemId} onChange={setItemId} placeholder="Escolher artigo" options={(board?.items ?? []).map((item) => ({ value: item.id, label: item.name }))} />
          <Field label="Quantidade" hint="Use um menos à esquerda para reduzir." className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <AreaField label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={submitAdjust}>Registar acerto</Btn>
        </FormStack>
      </Sheet>
      <Sheet open={editor === 'utente'} title="Saída para utente" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SearchableSelect label="Artigo" value={itemId} onChange={setItemId} placeholder="Escolher artigo" options={(board?.items ?? []).filter((item) => item.active && item.usageScope !== 'interno').map((item) => ({ value: item.id, label: item.name }))} />
          <SearchableSelect label="Utente" value={residentId} onChange={setResidentId} placeholder="Escolher utente" options={(board?.residents ?? []).map((resident) => ({ value: resident.id, label: resident.name }))} />
          <Field label="Quantidade" className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={chargeAccount} onChange={(event) => setChargeAccount(event.target.checked)} />
            Lançar na conta do utente
          </label>
          <AreaField label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} />
          <Btn type="button" disabled={pending} onClick={() => {
            const quantityMilli = qtyToMilli(quantity)
            if (!itemId || !residentId || quantityMilli === null || !reason.trim()) {
              setFormError('Indique o artigo, o utente, a quantidade e o motivo.')
              return
            }
            setPending(true)
            void issueResident({ data: { supplyItemId: itemId, residentId, quantityMilli, reason, chargeAccount } })
              .then((result) => apply(result, 'Saída para o utente registada.'))
              .finally(() => setPending(false))
          }}>Registar saída</Btn>
        </FormStack>
      </Sheet>
      {activeTab === 'utente' ? (
      <div className="flex flex-col gap-3">
      <h3 className="text-lg">Stock e farmácia por utente</h3>
      {board?.pharmacy.some((line) => line.low) ? <Notice tone="warn">Há stock de utente no mínimo ou abaixo.</Notice> : null}
      <SearchField value={pharmacySearch} onChange={setPharmacySearch} placeholder="Pesquisar utente ou artigo" ariaLabel="Pesquisar stock por utente" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pharmacyLowOnly} onChange={(event) => setPharmacyLowOnly(event.target.checked)} /> Só stock baixo</label>
      <DataTable
        columns={[
          { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
          { key: 'artigo', header: 'Artigo', cell: (row) => row.itemName },
          { key: 'origem', header: 'Origem', cell: (row) => ownershipLabel(row.ownership) },
          { key: 'qtd', header: 'Quantidade', align: 'right', numeric: true, cell: (row) => `${formatQty(row.quantityMilli)} ${row.unit}` },
          { key: 'estado', header: 'Estado', cell: (row) => row.low ? <StatusBadge tone="warn">Stock baixo</StatusBadge> : <StatusBadge tone="success">Ativo</StatusBadge> },
          { key: 'acoes', header: '', cell: (row) => manage ? <Btn size="sm" tone="neutral" type="button" onClick={() => {
            setPending(true)
            void changePharmacy({ data: { inventoryId: row.id, quantityMilli: 1000, reason: 'Consumo do utente', kind: 'consumo_utente' } })
              .then((result) => apply(result, 'Consumo registado.'))
              .finally(() => setPending(false))
          }}>Consumir 1</Btn> : null },
        ]}
        rows={(board?.pharmacy ?? []).filter((row) => {
          if (pharmacyLowOnly && !row.low) return false
          const needle = pharmacySearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
          return !needle || `${row.residentName} ${row.itemName}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(needle)
        })}
        loading={board === null}
      />
      </div>
      ) : null}
      <Sheet open={editor === 'farmacia'} title="Entrada na farmácia do utente" side="right" onClose={() => setEditor(null)}>
        <FormStack>
          {formError ? <Notice>{formError}</Notice> : null}
          <SearchableSelect label="Utente" value={residentId} onChange={setResidentId} placeholder="Escolher utente" options={(board?.residents ?? []).map((resident) => ({ value: resident.id, label: resident.name }))} />
          <Field label="Artigo" value={itemName} onChange={(event) => setItemName(event.target.value)} />
          <SelectField label="Origem" value={ownership} onChange={(event) => setOwnership(event.target.value as ResidentOwnership)}>
            <option value="familia">Trazido pela família</option>
            <option value="farmacia_utente">Farmácia em nome do utente</option>
            <option value="farmacia_lar">Farmácia em nome do lar</option>
          </SelectField>
          <Field label="Quantidade" className="text-right tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          <Field label="Mínimo" className="text-right tabular-nums" value={minQty} onChange={(event) => setMinQty(event.target.value)} />
          <Field label="Preço" placeholder="0,00" className="text-right tabular-nums" value={chargeEuros} onChange={(event) => setChargeEuros(event.target.value)} />
          {ownership !== 'familia' ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={chargeAccount} onChange={(event) => setChargeAccount(event.target.checked)} />
              Lançar na conta do utente
            </label>
          ) : null}
          {ownership === 'farmacia_lar' ? (
            <>
              <SelectField label="Fornecedor" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
                <option value="">Escolher</option>
                {(board?.suppliers ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
              </SelectField>
              <Field label="Número da fatura" value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} />
            </>
          ) : null}
          <Btn type="button" disabled={pending} onClick={() => {
            const quantityMilli = qtyToMilli(quantity)
            const min = qtyToMilli(minQty)
            const unitCostCents = chargeEuros.trim() ? eurosToCents(chargeEuros) : 0
            if (!residentId || !itemName.trim() || quantityMilli === null || min === null || unitCostCents === null) {
              setFormError('Indique o utente, o artigo, a quantidade e o preço em euros.')
              return
            }
            setPending(true)
            void receiveGoods({
              data: {
                residentId,
                itemName,
                itemKind: 'medicacao',
                ownership,
                unit: 'un',
                quantityMilli,
                minMilli: min,
                expiryDate: '',
                notes: '',
                unitCostCents,
                chargeAccount: ownership !== 'familia' && chargeAccount,
                supplierId: supplierId || null,
                invoiceNumber,
              },
            }).then((result) => apply(result, 'Entrada na farmácia registada.')).finally(() => setPending(false))
          }}>Registar entrada</Btn>
        </FormStack>
      </Sheet>
    </div>
  )
}
