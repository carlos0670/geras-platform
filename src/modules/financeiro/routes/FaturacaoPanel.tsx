import { useEffect, useMemo, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import { monthChargeCents, taxCents } from '../rules.ts'
import type {
  BillingBoard,
  CatalogExtra,
  ChargeLine,
  ChargeStatus,
  InvoicePreview,
  InvoiceStatus,
  InvoiceView,
  PaymentMethod,
  RecurringChargeLine,
} from '../schemas.ts'
import {
  eurosToCents,
  formatEuros,
  formatIsoDate,
  formatPercent,
  formatQty,
  lisbonMonth,
  lisbonToday,
  lisbonYear,
  percentToBps,
  qtyToMilli,
} from './display-units.ts'
import { FormStack, SelectField } from './fields.tsx'
import {
  cancelChargeFn,
  createResidentInvoiceFn,
  creditNoteFn,
  issueInvoiceFn,
  loadBillingFn,
  notifyInvoiceFn,
  previewResidentInvoiceFn,
  registerPaymentFn,
  saveBillingCatalogExtraFn,
  saveChargeFn,
  saveRecurringChargeFn,
  syncOverdueFn,
  toggleRecurringChargeFn,
} from './financeiro-fns.ts'
import { fullMonthLabel, invoiceLabel, invoiceTone, stayRegimeLabel } from './labels.ts'

type NoticeState = { tone: 'danger' | 'success'; text: string }
type SubTab = 'a_faturar' | 'emitidas' | 'extras'

type PendingBillingRow = {
  id: string
  residentName: string
  responsibleName: string | null
  stayRegime: 'permanente' | 'centro_dia' | 'fim_de_semana'
  baseCents: number
  baseInvoiced: boolean
  hasActiveContract: boolean
  recurringCents: number
  recurringCount: number
  extrasCents: number
  extrasCount: number
  totalEstimatedCents: number
}

function monthBounds(year: number, month: number): { start: string; end: string } {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const ym = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
  return { start: `${ym}-01`, end: `${ym}-${String(lastDay).padStart(2, '0')}` }
}

function plain(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

export function FaturacaoPanel({
  issue,
  charges,
  notify,
  manageCatalog = false,
}: {
  issue: boolean
  charges: boolean
  notify: boolean
  manageCatalog?: boolean
}) {
  const load = useServerFn(loadBillingFn)
  const addCharge = useServerFn(saveChargeFn)
  const cancelOne = useServerFn(cancelChargeFn)
  const saveRecurring = useServerFn(saveRecurringChargeFn)
  const toggleRecurring = useServerFn(toggleRecurringChargeFn)
  const loadPreview = useServerFn(previewResidentInvoiceFn)
  const createInvoice = useServerFn(createResidentInvoiceFn)
  const issueOne = useServerFn(issueInvoiceFn)
  const pay = useServerFn(registerPaymentFn)
  const credit = useServerFn(creditNoteFn)
  const warn = useServerFn(notifyInvoiceFn)
  const overdue = useServerFn(syncOverdueFn)
  const saveCatalogExtra = useServerFn(saveBillingCatalogExtraFn)

  const today = lisbonToday()
  const [refYear, setRefYear] = useState(() => lisbonYear())
  const [refMonth, setRefMonth] = useState(() => lisbonMonth())
  const [subTab, setSubTab] = useState<SubTab>('a_faturar')
  const [board, setBoard] = useState<BillingBoard | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  const [pending, setPending] = useState(false)

  // Filter state — Faturas emitidas
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'' | InvoiceStatus>('')

  // Filter state — Extras avulsos
  const [chargeResidentFilter, setChargeResidentFilter] = useState('')
  const [chargeStatusFilter, setChargeStatusFilter] = useState<'' | ChargeStatus>('')

  // Sheet: Lançar extra avulso
  const [extraOpen, setExtraOpen] = useState(false)
  const [residentId, setResidentId] = useState('')
  const [catalogItemId, setCatalogItemId] = useState('')
  const [chargeDate, setChargeDate] = useState(today)
  const [description, setDescription] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [unitEuros, setUnitEuros] = useState('')
  const [taxPercent, setTaxPercent] = useState('0')
  const [exemption, setExemption] = useState('')

  // Sheet: Cobrança recorrente
  const [recurringOpen, setRecurringOpen] = useState(false)
  const [recResidentId, setRecResidentId] = useState('')
  const [recCatalogId, setRecCatalogId] = useState('')
  const [recDescription, setRecDescription] = useState('')
  const [recQuantity, setRecQuantity] = useState('1')
  const [recUnitEuros, setRecUnitEuros] = useState('')
  const [recTaxPercent, setRecTaxPercent] = useState('0')
  const [recExemption, setRecExemption] = useState('')
  const [recStartsOn, setRecStartsOn] = useState(today)

  // Sheet: Preview / Emitir fatura por utente
  const [preview, setPreview] = useState<InvoicePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [includeBase, setIncludeBase] = useState(true)
  const [selectedRecurringIds, setSelectedRecurringIds] = useState<string[]>([])
  const [selectedChargeIds, setSelectedChargeIds] = useState<string[]>([])

  // Sheet: Receber / Nota de crédito
  const [payTarget, setPayTarget] = useState<InvoiceView | null>(null)
  const [payEuros, setPayEuros] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('transferencia')
  const [creditReason, setCreditReason] = useState('')

  // Sheet: Item do catálogo do lar (requer permissão de preçário)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catId, setCatId] = useState<string | null>(null)
  const [catName, setCatName] = useState('')
  const [catEuros, setCatEuros] = useState('')
  const [catTax, setCatTax] = useState('0%')
  const [catExemption, setCatExemption] = useState('')
  const [catRecurring, setCatRecurring] = useState(false)

  function apply(result: { ok: true; board: BillingBoard } | { ok: false; message: string }, success: string) {
    if (!result.ok) {
      setNotice({ tone: 'danger', text: result.message })
      return
    }
    setBoard(result.board)
    setExtraOpen(false)
    setRecurringOpen(false)
    setPreview(null)
    setPayTarget(null)
    setCatalogOpen(false)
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

  function stepMonth(delta: -1 | 1) {
    const nextMonth = refMonth + delta
    if (nextMonth < 1) {
      setRefYear(refYear - 1)
      setRefMonth(12)
      return
    }
    if (nextMonth > 12) {
      setRefYear(refYear + 1)
      setRefMonth(1)
      return
    }
    setRefMonth(nextMonth)
  }

  function openExtraModal(targetResidentId?: string) {
    setResidentId(targetResidentId ?? board?.residents[0]?.id ?? '')
    setCatalogItemId('')
    setChargeDate(today)
    setDescription('')
    setQuantity('1')
    setUnitEuros('')
    setTaxPercent('0')
    setExemption('')
    setExtraOpen(true)
  }

  function openRecurringModal(targetResidentId?: string) {
    setRecResidentId(targetResidentId ?? board?.residents[0]?.id ?? '')
    setRecCatalogId('')
    setRecDescription('')
    setRecQuantity('1')
    setRecUnitEuros('')
    setRecTaxPercent('0')
    setRecExemption('')
    setRecStartsOn(monthBounds(refYear, refMonth).start)
    setRecurringOpen(true)
  }

  function openInvoicePreview(targetResidentId: string) {
    setPreviewLoading(true)
    setNotice(null)
    void loadPreview({ data: { residentId: targetResidentId, refYear, refMonth } })
      .then((result) => {
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.message })
          return
        }
        setPreview(result.board)
        setIncludeBase(Boolean(result.board.baseItem && !result.board.alreadyInvoicedBase))
        setSelectedRecurringIds(result.board.recurringItems.map((item) => item.id))
        setSelectedChargeIds(result.board.extraItems.map((item) => item.id))
      })
      .finally(() => setPreviewLoading(false))
  }

  function openCatalogEditor(item: CatalogExtra | null) {
    setCatId(item?.id ?? null)
    setCatName(item?.name ?? '')
    setCatEuros(item ? formatEuros(item.defaultCents).replace(' €', '') : '')
    setCatTax(item ? formatPercent(item.taxRateBps) : '0%')
    setCatExemption(item?.exemptionReason ?? '')
    setCatRecurring(item?.isRecurringDefault ?? false)
    setCatalogOpen(true)
  }

  const bounds = monthBounds(refYear, refMonth)

  const pendingRows = useMemo<PendingBillingRow[]>(() => {
    if (!board) return []
    const rows: PendingBillingRow[] = []
    for (const resident of board.residents) {
      const contract = board.contracts.find((item) => item.residentId === resident.id && item.status === 'ativo') ?? null
      const baseInvoiced = board.invoices.some(
        (inv) =>
          inv.residentId === resident.id &&
          inv.refYear === refYear &&
          inv.refMonth === refMonth &&
          inv.docType === 'fatura' &&
          inv.status !== 'anulada' &&
          inv.hasBaseLine,
      )
      const baseNet =
        contract && !baseInvoiced
          ? monthChargeCents(contract.monthlyCents, refYear, refMonth, contract.startsOn, contract.endsOn, contract.midMonthRule)
          : 0
      const baseGross =
        baseNet > 0 ? baseNet + (contract?.exemptionReason ? 0 : taxCents(baseNet, contract?.taxRateBps ?? 0)) : 0
      const activeRec = board.recurringCharges.filter(
        (item) =>
          item.residentId === resident.id &&
          item.active &&
          item.startsOn <= bounds.end &&
          (item.endsOn === null || item.endsOn >= bounds.start),
      )
      const recurringCents = activeRec.reduce(
        (sum, item) => sum + item.totalCents + (item.exemptionReason ? 0 : taxCents(item.totalCents, item.taxRateBps)),
        0,
      )
      const pendingExtras = board.charges.filter((item) => item.residentId === resident.id && item.status === 'pendente')
      const extrasCents = pendingExtras.reduce((sum, item) => sum + item.totalCents + taxCents(item.totalCents, item.taxRateBps), 0)
      if (!contract && activeRec.length === 0 && pendingExtras.length === 0) continue
      rows.push({
        id: resident.id,
        residentName: resident.name,
        responsibleName: resident.financialResponsibleName,
        stayRegime: resident.stayRegime,
        baseCents: baseGross,
        baseInvoiced,
        hasActiveContract: contract !== null,
        recurringCents,
        recurringCount: activeRec.length,
        extrasCents,
        extrasCount: pendingExtras.length,
        totalEstimatedCents: baseGross + recurringCents + extrasCents,
      })
    }
    return rows.sort((a, b) => a.residentName.localeCompare(b.residentName, 'pt'))
  }, [board, bounds.end, bounds.start, refMonth, refYear])

  const kpis = useMemo(() => {
    const invoices = board?.invoices ?? []
    const toBillCents = pendingRows.reduce((sum, row) => sum + row.totalEstimatedCents, 0)
    const openIssuedCents = invoices
      .filter((inv) => inv.docType === 'fatura' && (inv.status === 'emitida' || inv.status === 'paga_parcial'))
      .reduce((sum, inv) => sum + (inv.totalCents - inv.paidCents), 0)
    const overdueCents = invoices
      .filter(
        (inv) =>
          inv.docType === 'fatura' &&
          (inv.status === 'em_atraso' || ((inv.status === 'emitida' || inv.status === 'paga_parcial') && inv.dueOn < today)),
      )
      .reduce((sum, inv) => sum + (inv.totalCents - inv.paidCents), 0)
    const receivedMonthCents = invoices
      .filter((inv) => inv.docType === 'fatura' && inv.refYear === refYear && inv.refMonth === refMonth && inv.status !== 'anulada')
      .reduce((sum, inv) => sum + inv.paidCents, 0)
    return { toBillCents, openIssuedCents, overdueCents, receivedMonthCents }
  }, [board?.invoices, pendingRows, refMonth, refYear, today])

  const filteredInvoices = useMemo(() => {
    const rows = board?.invoices ?? []
    const needle = plain(invoiceSearch)
    return rows.filter((row) => {
      if (invoiceStatusFilter && row.status !== invoiceStatusFilter) return false
      if (needle) {
        const hay = plain(`${row.number ?? 'rascunho'} ${row.residentName} ${row.familyName}`)
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [board?.invoices, invoiceSearch, invoiceStatusFilter])

  const filteredCharges = useMemo(() => {
    const rows = board?.charges ?? []
    return rows.filter((row) => {
      if (chargeResidentFilter && row.residentId !== chargeResidentFilter) return false
      if (chargeStatusFilter && row.status !== chargeStatusFilter) return false
      return true
    })
  }, [board?.charges, chargeResidentFilter, chargeStatusFilter])

  const previewTotals = useMemo(() => {
    if (!preview) return { subtotalCents: 0, taxCents: 0, totalCents: 0, count: 0 }
    let subtotalCents = 0
    let taxTotalCents = 0
    let count = 0
    if (includeBase && preview.baseItem) {
      subtotalCents += preview.baseItem.netCents
      taxTotalCents += preview.baseItem.taxCents
      count += 1
    }
    for (const item of preview.recurringItems) {
      if (!selectedRecurringIds.includes(item.id)) continue
      subtotalCents += item.netCents
      taxTotalCents += item.taxCents
      count += 1
    }
    for (const item of preview.extraItems) {
      if (!selectedChargeIds.includes(item.id)) continue
      subtotalCents += item.netCents
      taxTotalCents += item.taxCents
      count += 1
    }
    return { subtotalCents, taxCents: taxTotalCents, totalCents: subtotalCents + taxTotalCents, count }
  }, [includeBase, preview, selectedChargeIds, selectedRecurringIds])

  const pendingColumns: Array<DataTableColumn<PendingBillingRow>> = [
    {
      key: 'utente',
      header: 'Utente / Responsável financeiro',
      cell: (row) => (
        <span className="flex flex-col">
          <span className="font-medium text-ink">{row.residentName}</span>
          <span className="text-xs text-mist">{row.responsibleName ?? 'Sem responsável financeiro'}</span>
        </span>
      ),
    },
    { key: 'regime', header: 'Regime', cell: (row) => stayRegimeLabel(row.stayRegime) },
    {
      key: 'base',
      header: 'Mensalidade base',
      align: 'right',
      numeric: true,
      cell: (row) => {
        if (row.baseInvoiced) return <StatusBadge tone="success">Faturada</StatusBadge>
        if (!row.hasActiveContract) return <span className="text-mist">—</span>
        return formatEuros(row.baseCents)
      },
    },
    {
      key: 'recorrentes',
      header: 'Recorrentes ativos',
      align: 'right',
      numeric: true,
      cell: (row) =>
        row.recurringCount > 0 ? (
          <span className="flex flex-col items-end">
            <span>{formatEuros(row.recurringCents)}</span>
            <span className="text-xs text-mist">{row.recurringCount} ativo(s)</span>
          </span>
        ) : (
          <span className="text-mist">—</span>
        ),
    },
    {
      key: 'extras',
      header: 'Extras pendentes',
      align: 'right',
      numeric: true,
      cell: (row) =>
        row.extrasCount > 0 ? (
          <span className="flex flex-col items-end">
            <span>{formatEuros(row.extrasCents)}</span>
            <span className="text-xs text-mist">{row.extrasCount} pendente(s)</span>
          </span>
        ) : (
          <span className="text-mist">—</span>
        ),
    },
    {
      key: 'total',
      header: 'Total previsto',
      align: 'right',
      numeric: true,
      cell: (row) => <strong className="font-semibold text-ink">{formatEuros(row.totalEstimatedCents)}</strong>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex flex-wrap justify-end gap-2">
          {charges ? (
            <Btn size="sm" tone="neutral" disabled={pending} onClick={() => openExtraModal(row.id)}>
              + Extra
            </Btn>
          ) : null}
          {issue ? (
            <Btn size="sm" disabled={pending || previewLoading} onClick={() => openInvoicePreview(row.id)}>
              Emitir fatura
            </Btn>
          ) : null}
        </span>
      ),
    },
  ]

  const invoiceColumns: Array<DataTableColumn<InvoiceView>> = [
    {
      key: 'numero',
      header: 'Documento',
      cell: (row) => <span className="tabular-nums">{row.number ?? 'Rascunho'}</span>,
    },
    {
      key: 'utente',
      header: 'Utente',
      cell: (row) => (
        <span className="flex flex-col">
          <span>{row.residentName}</span>
          <span className="text-xs text-mist">{row.familyName}</span>
        </span>
      ),
    },
    {
      key: 'periodo',
      header: 'Período',
      numeric: true,
      cell: (row) => `${String(row.refMonth).padStart(2, '0')}/${row.refYear}`,
    },
    { key: 'vencimento', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
    {
      key: 'iva',
      header: 'IVA',
      align: 'right',
      numeric: true,
      cell: (row) => (row.taxRateBps === null ? '—' : formatPercent(row.taxRateBps)),
    },
    { key: 'total', header: 'Total', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents) },
    {
      key: 'aberto',
      header: 'Em aberto',
      align: 'right',
      numeric: true,
      cell: (row) => (row.docType === 'fatura' && row.status !== 'anulada' ? formatEuros(row.totalCents - row.paidCents) : '—'),
    },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => <StatusBadge tone={invoiceTone(row.status)}>{invoiceLabel(row.status, row.dueOn, today)}</StatusBadge>,
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) => (
        <span className="flex flex-wrap justify-end gap-2">
          {issue && row.status === 'rascunho' ? (
            <Btn
              size="sm"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void issueOne({ data: { invoiceId: row.id } })
                  .then((result) => apply(result, 'Fatura emitida.'))
                  .finally(() => setPending(false))
              }}
            >
              Emitir
            </Btn>
          ) : null}
          {issue && row.docType === 'fatura' && (row.status === 'emitida' || row.status === 'paga_parcial' || row.status === 'em_atraso') ? (
            <Btn
              size="sm"
              tone="neutral"
              onClick={() => {
                setPayTarget(row)
                setPayEuros(formatEuros(row.totalCents - row.paidCents).replace(' €', ''))
                setCreditReason('')
              }}
            >
              Receber
            </Btn>
          ) : null}
          {notify && row.number && row.status !== 'rascunho' && row.status !== 'anulada' && row.phone ? (
            <Btn
              size="sm"
              tone="neutral"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void warn({ data: { invoiceId: row.id } })
                  .then((result) => apply(result, 'Aviso colocado na fila.'))
                  .finally(() => setPending(false))
              }}
            >
              Avisar
            </Btn>
          ) : null}
        </span>
      ),
    },
  ]

  const recurringColumns: Array<DataTableColumn<RecurringChargeLine>> = [
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'descricao', header: 'Descrição', cell: (row) => row.description },
    { key: 'qtd', header: 'Qtd.', align: 'right', numeric: true, cell: (row) => formatQty(row.quantityMilli) },
    { key: 'valor', header: 'Valor unit.', align: 'right', numeric: true, cell: (row) => formatEuros(row.unitCents) },
    { key: 'iva', header: 'IVA', align: 'right', numeric: true, cell: (row) => formatPercent(row.taxRateBps) },
    { key: 'inicio', header: 'Início', numeric: true, cell: (row) => formatIsoDate(row.startsOn) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => (
        <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Ativo' : 'Pausado'}</StatusBadge>
      ),
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        charges ? (
          <Btn
            size="sm"
            tone="neutral"
            disabled={pending}
            onClick={() => {
              setPending(true)
              void toggleRecurring({
                data: {
                  recurringChargeId: row.id,
                  active: !row.active,
                  ...(row.active ? { endsOn: today } : { endsOn: '' }),
                },
              })
                .then((result) => apply(result, row.active ? 'Cobrança recorrente pausada.' : 'Cobrança recorrente ativada.'))
                .finally(() => setPending(false))
            }}
          >
            {row.active ? 'Pausar' : 'Ativar'}
          </Btn>
        ) : null,
    },
  ]

  const chargeColumns: Array<DataTableColumn<ChargeLine>> = [
    { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
    { key: 'data', header: 'Data', numeric: true, cell: (row) => formatIsoDate(row.chargeDate) },
    { key: 'descricao', header: 'Descrição', cell: (row) => row.description },
    { key: 'total', header: 'Total', align: 'right', numeric: true, cell: (row) => formatEuros(row.totalCents) },
    {
      key: 'estado',
      header: 'Estado',
      cell: (row) => (
        <StatusBadge tone={row.status === 'faturado' ? 'brand' : row.status === 'cancelado' ? 'neutral' : 'warn'}>
          {row.status === 'faturado' ? 'Faturado' : row.status === 'cancelado' ? 'Cancelado' : 'Pendente'}
        </StatusBadge>
      ),
    },
    {
      key: 'acoes',
      header: '',
      cell: (row) =>
        charges && row.status === 'pendente' ? (
          <Btn
            size="sm"
            tone="neutral"
            disabled={pending}
            onClick={() => {
              setPending(true)
              void cancelOne({ data: { chargeId: row.id } })
                .then((result) => apply(result, 'Extra cancelado.'))
                .finally(() => setPending(false))
            }}
          >
            Cancelar
          </Btn>
        ) : null,
    },
  ]

  return (
    <div className="mt-4 flex flex-col gap-5">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-sand p-1">
          <button
            type="button"
            aria-label="Mês anterior"
            className="inline-flex size-8 items-center justify-center rounded-md text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine"
            onClick={() => stepMonth(-1)}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Voltar ao mês atual"
            aria-live="polite"
            className="min-w-36 rounded-md px-3 py-1 text-center text-sm font-medium text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine tabular-nums"
            onClick={() => {
              setRefYear(lisbonYear())
              setRefMonth(lisbonMonth())
            }}
          >
            {fullMonthLabel(refYear, refMonth)}
          </button>
          <button
            type="button"
            aria-label="Mês seguinte"
            className="inline-flex size-8 items-center justify-center rounded-md text-ink transition hover:bg-sand-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pine"
            onClick={() => stepMonth(1)}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {charges ? (
            <Btn tone="neutral" onClick={() => openExtraModal()}>
              + Lançar extra
            </Btn>
          ) : null}
          {issue ? (
            <Btn
              tone="neutral"
              disabled={pending}
              onClick={() => {
                setPending(true)
                void overdue()
                  .then((result) => apply(result, 'Atrasos atualizados.'))
                  .finally(() => setPending(false))
              }}
            >
              Marcar atrasos
            </Btn>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Por faturar</p>
          <p className="mt-1 text-2xl font-semibold text-pine tabular-nums">{formatEuros(kpis.toBillCents)}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Emitido em aberto</p>
          <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{formatEuros(kpis.openIssuedCents)}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Em atraso</p>
          <p className="mt-1 text-2xl font-semibold text-danger tabular-nums">{formatEuros(kpis.overdueCents)}</p>
        </div>
        <div className="rounded-xl border border-line bg-sand-muted p-4">
          <p className="text-xs font-medium text-mist">Recebido no mês</p>
          <p className="mt-1 text-2xl font-semibold text-success tabular-nums">{formatEuros(kpis.receivedMonthCents)}</p>
        </div>
      </div>

      <div role="tablist" aria-label="Secções de faturação" className="flex flex-wrap gap-2 border-b border-line pb-3">
        {([
          { id: 'a_faturar', label: 'A faturar' },
          { id: 'emitidas', label: 'Faturas emitidas' },
          { id: 'extras', label: 'Extras e recorrentes' },
        ] as const).map((tab) => {
          const active = subTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`h-9 rounded-lg px-3 text-sm font-medium ${active ? 'bg-pine text-sand' : 'border border-line bg-sand text-ink'}`}
              onClick={() => setSubTab(tab.id)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {!board ? (
        <p className="text-mist">A carregar faturação...</p>
      ) : null}

      {board && subTab === 'a_faturar' ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-mist">
            Resumo mensal por utente para <strong className="font-medium text-ink">{fullMonthLabel(refYear, refMonth)}</strong>.
          </p>
          <DataTable columns={pendingColumns} rows={pendingRows} density="compact" />
        </div>
      ) : null}

      {board && subTab === 'emitidas' ? (
        <div className="flex flex-col gap-3">
          <search className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-sand-muted p-3" aria-label="Filtrar faturas emitidas">
            <div className="min-w-60 flex-1">
              <Field
                id="invoice-search"
                label="Pesquisar"
                size="sm"
                placeholder="Documento, utente ou responsável..."
                value={invoiceSearch}
                onChange={(event) => setInvoiceSearch(event.target.value)}
              />
            </div>
            <div className="w-48">
              <SelectField
                id="invoice-status-filter"
                label="Estado"
                value={invoiceStatusFilter}
                onChange={(event) => setInvoiceStatusFilter(event.target.value as '' | InvoiceStatus)}
              >
                <option value="">Todas</option>
                <option value="rascunho">Rascunho</option>
                <option value="emitida">Emitida</option>
                <option value="paga_parcial">Paga parcial</option>
                <option value="em_atraso">Em atraso</option>
                <option value="paga">Paga</option>
                <option value="anulada">Anulada</option>
              </SelectField>
            </div>
          </search>
          <DataTable columns={invoiceColumns} rows={filteredInvoices} density="compact" />
        </div>
      ) : null}

      {board && subTab === 'extras' ? (
        <div className="flex flex-col gap-6">
          <section aria-labelledby="faturacao-recorrentes" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="faturacao-recorrentes" className="text-lg font-semibold text-ink">
                Cobranças recorrentes por utente
              </h3>
              {charges ? (
                <Btn size="sm" onClick={() => openRecurringModal()}>
                  + Adicionar recorrente
                </Btn>
              ) : null}
            </div>
            <DataTable columns={recurringColumns} rows={board.recurringCharges} density="compact" />
          </section>

          <section aria-labelledby="faturacao-extras-avulsos" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="faturacao-extras-avulsos" className="text-lg font-semibold text-ink">
                Extras avulsos
              </h3>
              {charges ? (
                <Btn size="sm" tone="neutral" onClick={() => openExtraModal()}>
                  + Lançar extra
                </Btn>
              ) : null}
            </div>
            <search className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-sand-muted p-3" aria-label="Filtrar extras avulsos">
              <div className="w-60">
                <SelectField
                  id="charge-resident-filter"
                  label="Utente"
                  value={chargeResidentFilter}
                  onChange={(event) => setChargeResidentFilter(event.target.value)}
                >
                  <option value="">Todos os utentes</option>
                  {board.residents.map((resident) => (
                    <option key={resident.id} value={resident.id}>
                      {resident.name}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="w-44">
                <SelectField
                  id="charge-status-filter"
                  label="Estado"
                  value={chargeStatusFilter}
                  onChange={(event) => setChargeStatusFilter(event.target.value as '' | ChargeStatus)}
                >
                  <option value="">Todos</option>
                  <option value="pendente">Pendente</option>
                  <option value="faturado">Faturado</option>
                  <option value="cancelado">Cancelado</option>
                </SelectField>
              </div>
            </search>
            <DataTable columns={chargeColumns} rows={filteredCharges} density="compact" />
          </section>

          <section aria-labelledby="faturacao-catalogo" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="faturacao-catalogo" className="text-lg font-semibold text-ink">
                  Catálogo do lar
                </h3>
                {!manageCatalog ? (
                  <p className="text-xs text-mist">A gestão do catálogo faz-se em Configuração → Preçário.</p>
                ) : null}
              </div>
              {manageCatalog ? (
                <Btn size="sm" tone="neutral" onClick={() => openCatalogEditor(null)}>
                  + Novo item no catálogo
                </Btn>
              ) : null}
            </div>
            <DataTable
              density="compact"
              rows={board.extras}
              columns={[
                { key: 'nome', header: 'Serviço / Extra', cell: (row: CatalogExtra) => row.name },
                {
                  key: 'valor',
                  header: 'Valor padrão',
                  align: 'right',
                  numeric: true,
                  cell: (row: CatalogExtra) => formatEuros(row.defaultCents),
                },
                {
                  key: 'iva',
                  header: 'IVA',
                  align: 'right',
                  numeric: true,
                  cell: (row: CatalogExtra) => formatPercent(row.taxRateBps),
                },
                {
                  key: 'tipo',
                  header: 'Tipo',
                  cell: (row: CatalogExtra) =>
                    row.isRecurringDefault ? (
                      <StatusBadge tone="brand">Recorrente</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Avulso</StatusBadge>
                    ),
                },
                ...(manageCatalog
                  ? [
                      {
                        key: 'editar',
                        header: '',
                        cell: (row: CatalogExtra) => (
                          <Btn size="sm" tone="neutral" onClick={() => openCatalogEditor(row)}>
                            Editar
                          </Btn>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </section>
        </div>
      ) : null}

      <Sheet open={preview !== null} title="Emitir fatura" side="right" onClose={() => setPreview(null)}>
        {preview ? (
          <FormStack>
            <div className="rounded-lg border border-line bg-sand-muted p-3 text-sm">
              <p className="font-semibold text-ink">{preview.residentName}</p>
              <p className="text-xs text-mist">{stayRegimeLabel(preview.stayRegime)}</p>
              <p className="mt-2 text-xs text-ink">
                Responsável financeiro:{' '}
                <strong>{preview.responsible?.name ?? 'Em falta'}</strong>
                {preview.responsible?.taxId ? <span className="tabular-nums"> · NIF {preview.responsible.taxId}</span> : null}
              </p>
              {preview.responsible?.billingAddress ? (
                <p className="text-xs text-mist">{preview.responsible.billingAddress}</p>
              ) : null}
              <p className="mt-1 text-xs text-mist tabular-nums">
                Período: {fullMonthLabel(preview.refYear, preview.refMonth)} · Vencimento: {formatIsoDate(preview.dueOn)}
              </p>
            </div>

            {!preview.responsible ? (
              <Notice tone="danger">Registe primeiro o responsável financeiro na ficha do utente.</Notice>
            ) : null}

            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-semibold tracking-wider text-mist uppercase">Mensalidade base</h4>
              {preview.alreadyInvoicedBase ? (
                <p className="text-xs text-mist">A mensalidade deste período já foi faturada.</p>
              ) : preview.baseItem ? (
                <label className="flex items-start justify-between gap-3 rounded-lg border border-line bg-sand p-2.5 text-sm">
                  <span className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={includeBase}
                      onChange={(event) => setIncludeBase(event.target.checked)}
                    />
                    <span>
                      <span className="block font-medium text-ink">{preview.baseItem.description}</span>
                      <span className="text-xs text-mist">
                        IVA {formatPercent(preview.baseItem.taxRateBps)}
                        {preview.baseItem.exemptionReason ? ` (${preview.baseItem.exemptionReason})` : ''}
                      </span>
                    </span>
                  </span>
                  <span className="whitespace-nowrap font-medium tabular-nums">{formatEuros(preview.baseItem.totalCents)}</span>
                </label>
              ) : (
                <p className="text-xs text-mist">Sem mensalidade base aplicável neste mês.</p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-semibold tracking-wider text-mist uppercase">Recorrentes ativos</h4>
              {preview.recurringItems.length === 0 ? (
                <p className="text-xs text-mist">Sem cobranças recorrentes ativas neste período.</p>
              ) : (
                preview.recurringItems.map((item) => {
                  const checked = selectedRecurringIds.includes(item.id)
                  return (
                    <label key={item.id} className="flex items-start justify-between gap-3 rounded-lg border border-line bg-sand p-2.5 text-sm">
                      <span className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(event) =>
                            setSelectedRecurringIds((prev) =>
                              event.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                            )
                          }
                        />
                        <span>
                          <span className="block font-medium text-ink">{item.description}</span>
                          <span className="text-xs text-mist tabular-nums">
                            {formatQty(item.quantityMilli)} × {formatEuros(item.unitCents)} · IVA {formatPercent(item.taxRateBps)}
                          </span>
                        </span>
                      </span>
                      <span className="whitespace-nowrap font-medium tabular-nums">{formatEuros(item.totalCents)}</span>
                    </label>
                  )
                })
              )}
            </div>

            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-semibold tracking-wider text-mist uppercase">Extras pendentes</h4>
              {preview.extraItems.length === 0 ? (
                <p className="text-xs text-mist">Sem extras avulsos pendentes.</p>
              ) : (
                preview.extraItems.map((item) => {
                  const checked = selectedChargeIds.includes(item.id)
                  return (
                    <label key={item.id} className="flex items-start justify-between gap-3 rounded-lg border border-line bg-sand p-2.5 text-sm">
                      <span className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(event) =>
                            setSelectedChargeIds((prev) =>
                              event.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                            )
                          }
                        />
                        <span>
                          <span className="block font-medium text-ink">{item.description}</span>
                          <span className="text-xs text-mist tabular-nums">
                            {formatIsoDate(item.chargeDate)} · IVA {formatPercent(item.taxRateBps)}
                          </span>
                        </span>
                      </span>
                      <span className="whitespace-nowrap font-medium tabular-nums">{formatEuros(item.totalCents)}</span>
                    </label>
                  )
                })
              )}
            </div>

            <div className="rounded-lg border border-line bg-sand-muted p-3 text-sm tabular-nums">
              <div className="flex justify-between">
                <span className="text-mist">Subtotal</span>
                <span>{formatEuros(previewTotals.subtotalCents)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-mist">IVA</span>
                <span>{formatEuros(previewTotals.taxCents)}</span>
              </div>
              <div className="mt-2 flex justify-between border-t border-line pt-2 text-base font-semibold">
                <span>Total final</span>
                <span>{formatEuros(previewTotals.totalCents)}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Btn
                tone="neutral"
                disabled={pending || !preview.responsible || previewTotals.count === 0}
                onClick={() => {
                  setPending(true)
                  void createInvoice({
                    data: {
                      residentId: preview.residentId,
                      refYear: preview.refYear,
                      refMonth: preview.refMonth,
                      includeBase: Boolean(includeBase && preview.baseItem),
                      recurringChargeIds: selectedRecurringIds,
                      chargeIds: selectedChargeIds,
                      mode: 'rascunho',
                    },
                  })
                    .then((result) => apply(result, 'Rascunho guardado.'))
                    .finally(() => setPending(false))
                }}
              >
                Guardar rascunho
              </Btn>
              <Btn
                disabled={pending || !preview.responsible || previewTotals.count === 0}
                onClick={() => {
                  setPending(true)
                  void createInvoice({
                    data: {
                      residentId: preview.residentId,
                      refYear: preview.refYear,
                      refMonth: preview.refMonth,
                      includeBase: Boolean(includeBase && preview.baseItem),
                      recurringChargeIds: selectedRecurringIds,
                      chargeIds: selectedChargeIds,
                      mode: 'emitida',
                    },
                  })
                    .then((result) => apply(result, 'Fatura emitida.'))
                    .finally(() => setPending(false))
                }}
              >
                Emitir fatura
              </Btn>
            </div>
          </FormStack>
        ) : null}
      </Sheet>

      <Sheet open={extraOpen} title="Lançar extra avulso" side="right" onClose={() => setExtraOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const qty = qtyToMilli(quantity)
              const unit = eurosToCents(unitEuros)
              const bps = percentToBps(taxPercent)
              if (!residentId || !qty || unit === null || bps === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              setPending(true)
              void addCharge({
                data: {
                  residentId,
                  catalogItemId: catalogItemId || null,
                  chargeDate,
                  description,
                  quantityMilli: qty,
                  unitCents: unit,
                  taxRateBps: bps,
                  exemptionReason: exemption,
                },
              })
                .then((result) => apply(result, 'Extra lançado na conta do utente.'))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Utente" required value={residentId} onChange={(event) => setResidentId(event.target.value)}>
                <option value="">Escolha o utente</option>
                {board.residents.map((resident) => (
                  <option key={resident.id} value={resident.id}>
                    {resident.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Item do catálogo (opcional)"
                value={catalogItemId}
                onChange={(event) => {
                  const id = event.target.value
                  setCatalogItemId(id)
                  const item = board.extras.find((extra) => extra.id === id)
                  if (item) {
                    setDescription(item.name)
                    setUnitEuros(formatEuros(item.defaultCents).replace(' €', ''))
                    setTaxPercent(formatPercent(item.taxRateBps).replace('%', ''))
                    setExemption(item.exemptionReason ?? '')
                  }
                }}
              >
                <option value="">Escrever manualmente</option>
                {board.extras.map((extra) => (
                  <option key={extra.id} value={extra.id}>
                    {extra.name} ({formatEuros(extra.defaultCents)})
                  </option>
                ))}
              </SelectField>
              <Field label="Data" type="date" value={chargeDate} onChange={(event) => setChargeDate(event.target.value)} />
              <Field label="Descrição" required value={description} onChange={(event) => setDescription(event.target.value)} />
              <Field label="Quantidade" inputMode="decimal" className="tabular-nums" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
              <Field label="Preço unitário (€)" inputMode="decimal" required className="tabular-nums" value={unitEuros} onChange={(event) => setUnitEuros(event.target.value)} />
              <Field label="IVA (%)" inputMode="decimal" className="tabular-nums" value={taxPercent} onChange={(event) => setTaxPercent(event.target.value)} />
              <Field label="Isenção" value={exemption} onChange={(event) => setExemption(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar extra
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={recurringOpen} title="Adicionar cobrança recorrente" side="right" onClose={() => setRecurringOpen(false)}>
        {board ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const qty = qtyToMilli(recQuantity)
              const unit = eurosToCents(recUnitEuros)
              const bps = percentToBps(recTaxPercent)
              if (!recResidentId || !qty || unit === null || bps === null) {
                setNotice({ tone: 'danger', text: 'dados inválidos' })
                return
              }
              setPending(true)
              void saveRecurring({
                data: {
                  id: null,
                  residentId: recResidentId,
                  catalogItemId: recCatalogId || null,
                  description: recDescription,
                  quantityMilli: qty,
                  unitCents: unit,
                  taxRateBps: bps,
                  exemptionReason: recExemption,
                  startsOn: recStartsOn,
                  endsOn: '',
                },
              })
                .then((result) => apply(result, 'Cobrança recorrente registada.'))
                .finally(() => setPending(false))
            }}
          >
            <FormStack>
              <SelectField label="Utente" required value={recResidentId} onChange={(event) => setRecResidentId(event.target.value)}>
                <option value="">Escolha o utente</option>
                {board.residents.map((resident) => (
                  <option key={resident.id} value={resident.id}>
                    {resident.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Item do catálogo (opcional)"
                value={recCatalogId}
                onChange={(event) => {
                  const id = event.target.value
                  setRecCatalogId(id)
                  const item = board.extras.find((extra) => extra.id === id)
                  if (item) {
                    setRecDescription(item.name)
                    setRecUnitEuros(formatEuros(item.defaultCents).replace(' €', ''))
                    setRecTaxPercent(formatPercent(item.taxRateBps).replace('%', ''))
                    setRecExemption(item.exemptionReason ?? '')
                  }
                }}
              >
                <option value="">Escrever descrição livre</option>
                {board.extras.map((extra) => (
                  <option key={extra.id} value={extra.id}>
                    {extra.name} ({formatEuros(extra.defaultCents)}){extra.isRecurringDefault ? ' · Recorrente' : ''}
                  </option>
                ))}
              </SelectField>
              <Field label="Descrição" required value={recDescription} onChange={(event) => setRecDescription(event.target.value)} />
              <Field label="Quantidade" inputMode="decimal" className="tabular-nums" value={recQuantity} onChange={(event) => setRecQuantity(event.target.value)} />
              <Field label="Valor unitário (€)" inputMode="decimal" required className="tabular-nums" value={recUnitEuros} onChange={(event) => setRecUnitEuros(event.target.value)} />
              <Field label="IVA (%)" inputMode="decimal" className="tabular-nums" value={recTaxPercent} onChange={(event) => setRecTaxPercent(event.target.value)} />
              <Field label="Isenção" value={recExemption} onChange={(event) => setRecExemption(event.target.value)} />
              <Field label="Início" type="date" required value={recStartsOn} onChange={(event) => setRecStartsOn(event.target.value)} />
              <Btn type="submit" disabled={pending}>
                Guardar recorrente
              </Btn>
            </FormStack>
          </form>
        ) : null}
      </Sheet>

      <Sheet open={payTarget !== null} title="Receber e acerto" side="right" onClose={() => setPayTarget(null)}>
        {payTarget ? (
          <FormStack>
            <p className="text-sm text-mist tabular-nums">
              {payTarget.number} · Em aberto {formatEuros(payTarget.totalCents - payTarget.paidCents)}
            </p>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                const cents = eurosToCents(payEuros)
                if (!cents) {
                  setNotice({ tone: 'danger', text: 'valor inválido' })
                  return
                }
                setPending(true)
                void pay({ data: { invoiceId: payTarget.id, amountCents: cents, method, notes: '' } })
                  .then((result) => apply(result, 'Pagamento registado.'))
                  .finally(() => setPending(false))
              }}
            >
              <Field label="Valor (€)" inputMode="decimal" className="tabular-nums" value={payEuros} onChange={(event) => setPayEuros(event.target.value)} />
              <SelectField label="Método" value={method} onChange={(event) => setMethod(event.target.value as PaymentMethod)}>
                <option value="transferencia">Transferência</option>
                <option value="mbway">MB Way</option>
                <option value="multibanco">Multibanco</option>
                <option value="numerario">Numerário</option>
                <option value="debito_direto">Débito direto</option>
                <option value="cartao">Cartão</option>
              </SelectField>
              <Btn type="submit" disabled={pending}>
                Registar pagamento
              </Btn>
            </form>
            <form
              className="flex flex-col gap-3 border-t border-line pt-4"
              onSubmit={(event) => {
                event.preventDefault()
                if (!creditReason.trim()) {
                  setNotice({ tone: 'danger', text: 'indique o motivo da nota de crédito' })
                  return
                }
                setPending(true)
                void credit({ data: { invoiceId: payTarget.id, reason: creditReason } })
                  .then((result) => apply(result, 'Nota de crédito emitida.'))
                  .finally(() => setPending(false))
              }}
            >
              <Field label="Motivo da nota de crédito" value={creditReason} onChange={(event) => setCreditReason(event.target.value)} />
              <Btn type="submit" tone="danger" disabled={pending}>
                Emitir nota de crédito
              </Btn>
            </form>
          </FormStack>
        ) : null}
      </Sheet>

      <Sheet
        open={catalogOpen}
        title={catId ? 'Editar item do catálogo' : 'Novo item no catálogo'}
        side="right"
        onClose={() => setCatalogOpen(false)}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const defaultCents = eurosToCents(catEuros)
            const taxRateBps = percentToBps(catTax)
            if (defaultCents === null || taxRateBps === null) {
              setNotice({ tone: 'danger', text: 'dados inválidos' })
              return
            }
            setPending(true)
            void saveCatalogExtra({
              data: {
                id: catId,
                name: catName,
                defaultCents,
                taxRateBps,
                exemptionReason: catExemption,
                isRecurringDefault: catRecurring,
                active: true,
              },
            })
              .then((result) => apply(result, 'Catálogo atualizado.'))
              .finally(() => setPending(false))
          }}
        >
          <FormStack>
            <Field label="Nome" required value={catName} onChange={(event) => setCatName(event.target.value)} />
            <Field label="Valor padrão (€)" inputMode="decimal" required className="tabular-nums" value={catEuros} onChange={(event) => setCatEuros(event.target.value)} />
            <Field label="IVA (%)" inputMode="decimal" className="tabular-nums" value={catTax} onChange={(event) => setCatTax(event.target.value)} />
            <Field label="Motivo de isenção" value={catExemption} onChange={(event) => setCatExemption(event.target.value)} />
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={catRecurring}
                onChange={(event) => setCatRecurring(event.target.checked)}
              />
              Recorrente por omissão
            </label>
            <Btn type="submit" disabled={pending}>
              Guardar item
            </Btn>
          </FormStack>
        </form>
      </Sheet>
    </div>
  )
}
