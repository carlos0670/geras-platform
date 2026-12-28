import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { CheckCircle2, ClipboardList, LayoutGrid, Lock, Plus, RotateCcw, Table2, Wrench } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { Btn } from '../../../ui/Btn.tsx'
import { DataTable, type DataTableColumn } from '../../../ui/DataTable.tsx'
import { Field } from '../../../ui/Field.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { Sheet } from '../../../ui/Sheet.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import {
  TICKET_SECTORS,
  TICKET_STATUSES,
  type SubtaskStatus,
  type TicketDetail,
  type TicketListItem,
  type TicketSector,
  type TicketStatus,
  type TicketTemplateSummary,
  type TicketsBoard,
} from '../schemas.ts'
import {
  CLOSURE_MODE_LABEL,
  SECTOR_LABEL,
  SOURCE_LABEL,
  SUBTASK_STATUS_LABEL,
  SUBTASK_STATUS_TONE,
  TICKET_STATUS_LABEL,
  TICKET_STATUS_TONE,
  formatPtDateTime,
} from './labels.ts'
import {
  addTicketCommentFn,
  cancelTicketFn,
  confirmTicketClosureFn,
  createTicketFn,
  loadTicketDetailFn,
  loadTicketsBoardFn,
  reopenTicketFn,
  transitionTicketFn,
  updateSubtaskStatusFn,
} from './tickets-fns.ts'

type NoticeState = { tone: 'danger' | 'success' | 'warn'; text: string } | null

const CARD_COLUMNS: readonly { status: TicketStatus; title: string }[] = [
  { status: 'aberto', title: 'Abertos' },
  { status: 'em_curso', title: 'Em curso' },
  { status: 'aguardando_confirmacao', title: 'A aguardar confirmação' },
  { status: 'concluido', title: 'Concluídos' },
]

export function TicketsPage({ permissions }: { permissions: readonly Permission[] }) {
  const loadBoard = useServerFn(loadTicketsBoardFn)
  const loadDetail = useServerFn(loadTicketDetailFn)
  const createTicket = useServerFn(createTicketFn)
  const updateSubtask = useServerFn(updateSubtaskStatusFn)
  const transitionTicket = useServerFn(transitionTicketFn)
  const confirmClosure = useServerFn(confirmTicketClosureFn)
  const reopenTicket = useServerFn(reopenTicketFn)
  const cancelTicket = useServerFn(cancelTicketFn)
  const addComment = useServerFn(addTicketCommentFn)

  const [board, setBoard] = useState<TicketsBoard | null>(null)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<NoticeState>(null)

  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table')
  const [statusFilter, setStatusFilter] = useState<TicketStatus | ''>('')
  const [sectorFilter, setSectorFilter] = useState<TicketSector | ''>('')
  const [onlyMine, setOnlyMine] = useState(false)

  // Sheet de detalhe
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<TicketDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busyAction, setBusyAction] = useState(false)
  const [commentBody, setCommentBody] = useState('')
  const [commentVisibility, setCommentVisibility] = useState<'general' | 'sector_only'>('general')
  const [commentSector, setCommentSector] = useState<TicketSector | ''>('')
  const [reopenReason, setReopenReason] = useState('')
  const [showReopenBox, setShowReopenBox] = useState(false)
  const [substitutionReason, setSubstitutionReason] = useState('')
  const [showSubstitutionBox, setShowSubstitutionBox] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [showCancelBox, setShowCancelBox] = useState(false)
  const [infoReason, setInfoReason] = useState('')
  const [showInfoBox, setShowInfoBox] = useState(false)

  // Sheet de novo ticket
  const [newOpen, setNewOpen] = useState(false)
  const [selectedTemplate, setSelectedTemplate] = useState<TicketTemplateSummary | null>(null)
  const [avariaCoordinates, setAvariaCoordinates] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newResidentLabel, setNewResidentLabel] = useState('')
  const [newRoomCode, setNewRoomCode] = useState('')
  const [newSectors, setNewSectors] = useState<TicketSector[]>([])
  const [newSectorNotes, setNewSectorNotes] = useState<Partial<Record<TicketSector, string>>>({})
  const [showSectorNotes, setShowSectorNotes] = useState(false)

  const canCreate = permissions.includes('tickets.create')

  const refreshBoard = useCallback(async () => {
    setLoading(true)
    try {
      // Sem filtros no servidor: os contadores e os filtros leem a mesma lista,
      // para o número no cartão bater sempre com as linhas mostradas.
      const res = await loadBoard({ data: {} })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setBoard(res.data)
    } finally {
      setLoading(false)
    }
  }, [loadBoard])

  useEffect(() => {
    void refreshBoard()
  }, [refreshBoard])

  const openDetail = useCallback(
    async (ticketId: string) => {
      setSelectedId(ticketId)
      setDetailLoading(true)
      setShowReopenBox(false)
      setShowSubstitutionBox(false)
      setShowCancelBox(false)
      setShowInfoBox(false)
      setReopenReason('')
      setSubstitutionReason('')
      setCancelReason('')
      setInfoReason('')
      try {
        const res = await loadDetail({ data: { ticketId } })
        if (!res.ok) {
          setNotice({ tone: 'danger', text: res.message })
          setSelectedId(null)
          return
        }
        setDetail(res.data)
      } finally {
        setDetailLoading(false)
      }
    },
    [loadDetail],
  )

  const applyTemplate = (tpl: TicketTemplateSummary | null) => {
    setSelectedTemplate(tpl)
    if (!tpl) {
      setAvariaCoordinates(false)
      return
    }
    setNewTitle(tpl.name)
    setNewDescription('')
    setNewSectors(tpl.defaultSectors.length > 0 ? [...tpl.defaultSectors] : ['manutencao'])
    setAvariaCoordinates(!tpl.isAvaria)
  }

  const toggleSector = (sector: TicketSector) => {
    setNewSectors((prev) => (prev.includes(sector) ? prev.filter((item) => item !== sector) : [...prev, sector]))
  }

  const handleCreate = async () => {
    if (selectedTemplate?.isAvaria && !avariaCoordinates) return
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await createTicket({
        data: {
          templateCode: selectedTemplate?.code,
          title: newTitle,
          description: newDescription,
          sectors: newSectors,
          sectorInstructions: newSectorNotes,
          residentSafeLabel: newResidentLabel.trim() || null,
          roomCode: newRoomCode.trim() || null,
        },
      })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setNewOpen(false)
      setSelectedTemplate(null)
      setNewTitle('')
      setNewDescription('')
      setNewResidentLabel('')
      setNewRoomCode('')
      setNewSectors([])
      setNewSectorNotes({})
      setShowSectorNotes(false)
      setNotice({ tone: 'success', text: `Ticket ${res.data.code} criado com sucesso.` })
      await refreshBoard()
      setSelectedId(res.data.id)
      setDetail(res.data)
    } finally {
      setBusyAction(false)
    }
  }

  const handleSubtaskChange = async (subtaskId: string, status: SubtaskStatus) => {
    if (!detail) return
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await updateSubtask({ data: { ticketId: detail.id, subtaskId, status } })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setDetail(res.data)
      await refreshBoard()
    } finally {
      setBusyAction(false)
    }
  }

  const handleTransition = async (nextStatus: TicketStatus, reason?: string) => {
    if (!detail) return
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await transitionTicket({ data: { ticketId: detail.id, nextStatus, reason } })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setDetail(res.data)
      setShowInfoBox(false)
      setInfoReason('')
      await refreshBoard()
    } finally {
      setBusyAction(false)
    }
  }

  const handleConfirmClosure = async () => {
    if (!detail) return
    if (!detail.isRequester && !showSubstitutionBox) {
      setShowSubstitutionBox(true)
      return
    }
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await confirmClosure({
        data: {
          ticketId: detail.id,
          substitutionReason: detail.isRequester ? undefined : substitutionReason,
        },
      })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setDetail(res.data)
      setShowSubstitutionBox(false)
      setSubstitutionReason('')
      setNotice({ tone: 'success', text: `Ticket ${res.data.code} confirmado e concluído.` })
      await refreshBoard()
    } finally {
      setBusyAction(false)
    }
  }

  const handleReopen = async () => {
    if (!detail) return
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await reopenTicket({ data: { ticketId: detail.id, reason: reopenReason } })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setDetail(res.data)
      setShowReopenBox(false)
      setReopenReason('')
      setNotice({ tone: 'warn', text: `Ticket ${res.data.code} devolvido para execução.` })
      await refreshBoard()
    } finally {
      setBusyAction(false)
    }
  }

  const handleCancel = async () => {
    if (!detail) return
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await cancelTicket({ data: { ticketId: detail.id, reason: cancelReason } })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setDetail(res.data)
      setShowCancelBox(false)
      setCancelReason('')
      setNotice({ tone: 'warn', text: `Ticket ${res.data.code} cancelado.` })
      await refreshBoard()
    } finally {
      setBusyAction(false)
    }
  }

  const handleAddComment = async () => {
    if (!detail || !commentBody.trim()) return
    setBusyAction(true)
    setNotice(null)
    try {
      const res = await addComment({
        data: {
          ticketId: detail.id,
          visibility: commentVisibility,
          sector: commentVisibility === 'sector_only' ? (commentSector || undefined) : undefined,
          body: commentBody,
        },
      })
      if (!res.ok) {
        setNotice({ tone: 'danger', text: res.message })
        return
      }
      setDetail(res.data)
      setCommentBody('')
    } finally {
      setBusyAction(false)
    }
  }

  const columns = useMemo<Array<DataTableColumn<TicketListItem>>>(
    () => [
      {
        key: 'ticket',
        header: 'Ticket',
        cell: (row) => (
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <button
                type="button"
                onClick={() => void openDetail(row.id)}
                className="text-left font-medium text-ink hover:underline"
              >
                <span className="mr-2 font-mono text-xs text-mist tabular-nums">{row.code}</span>
                {row.title}
              </button>
              <div className="flex flex-wrap items-center gap-2 text-xs text-mist">
                {row.residentSafeLabel ? <span>{row.residentSafeLabel}</span> : null}
                {row.roomCode ? <span>Quarto {row.roomCode}</span> : null}
                <span>Aberto por {row.requesterName}</span>
              </div>
            </div>
            <Btn size="sm" tone={row.canConfirmOrReopen ? 'primary' : 'ghost'} onClick={() => void openDetail(row.id)}>
              {row.canConfirmOrReopen ? 'Confirmar' : 'Abrir'}
            </Btn>
          </div>
        ),
      },
      {
        key: 'sectors',
        header: 'Responsável',
        cell: (row) => (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap gap-1">
              {row.sectors.map((sector) => (
                <StatusBadge key={sector} tone="neutral">
                  {SECTOR_LABEL[sector]}
                </StatusBadge>
              ))}
            </div>
            {row.requiredTotal > 0 ? (
              <span className="text-xs text-mist tabular-nums">
                Sub-tarefas {row.requiredDone}/{row.requiredTotal} concluídas
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Estado',
        cell: (row) => (
          <StatusBadge tone={TICKET_STATUS_TONE[row.status]}>{TICKET_STATUS_LABEL[row.status]}</StatusBadge>
        ),
      },
      {
        key: 'age',
        header: 'Idade / prazo',
        numeric: true,
        cell: (row) => {
          const days = Math.max(0, Math.floor((Date.now() - new Date(row.createdAt).getTime()) / 86400000))
          const open = row.status !== 'concluido' && row.status !== 'cancelado'
          return (
            <span className="flex flex-col text-xs">
              <span className={open && days >= 3 ? 'font-semibold text-warn tabular-nums' : 'tabular-nums'}>
                {open ? (days === 0 ? 'Aberto hoje' : `${days} d em aberto`) : 'Fechado'}
              </span>
              <span className="text-mist">Sem prazo registado</span>
              <span className="text-mist tabular-nums">Atualizado {formatPtDateTime(row.updatedAt)}</span>
            </span>
          )
        },
      },
    ],
    [openDetail],
  )

  const allTickets = [...(board?.tickets ?? [])].sort((a, b) => ((a.status === 'concluido' || a.status === 'cancelado' ? 1 : 0) - (b.status === 'concluido' || b.status === 'cancelado' ? 1 : 0)) || a.createdAt.localeCompare(b.createdAt))
  const tickets = allTickets.filter(
    (item) =>
      (!statusFilter || item.status === statusFilter) &&
      (!sectorFilter || item.sectors.includes(sectorFilter)) &&
      (!onlyMine || item.isRequester),
  )
  const countByStatus = (status: TicketStatus) => allTickets.filter((item) => item.status === status).length
  const openTotal = allTickets.filter((item) => item.status !== 'concluido' && item.status !== 'cancelado').length

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Tickets e Coordenação</h1>
          <p className="mt-1 text-sm text-mist">
            Pedidos internos entre setores, acompanhamento multi-setor e confirmação de fecho.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-line bg-sand p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
                viewMode === 'table' ? 'bg-pine text-sand' : 'text-ink hover:bg-sand-muted'
              }`}
            >
              <Table2 className="size-4" />
              Tabela
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
                viewMode === 'cards' ? 'bg-pine text-sand' : 'text-ink hover:bg-sand-muted'
              }`}
            >
              <LayoutGrid className="size-4" />
              Cartões
            </button>
          </div>
          {canCreate ? (
            <Btn
              tone="primary"
              onClick={() => {
                setSelectedTemplate(null)
                setAvariaCoordinates(false)
                setNewTitle('')
                setNewDescription('')
                setNewSectors(board?.viewerSectors.length ? [board.viewerSectors[0]!] : ['manutencao'])
                setNewOpen(true)
              }}
            >
              <Plus className="size-4" />
              Novo Ticket
            </Btn>
          ) : null}
        </div>
      </div>

      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-line bg-sand px-4 py-2.5 text-sm">
        <span><strong className="tabular-nums">{openTotal}</strong> em aberto</span>
        <span><strong className="tabular-nums">{countByStatus('aguardando_confirmacao')}</strong> a aguardar confirmação</span>
        <span className="text-mist">
          {board?.canViewAll
            ? 'Todos os setores do lar'
            : board?.viewerSectors.length
              ? board.viewerSectors.map((sector) => SECTOR_LABEL[sector]).join(' · ')
              : 'Apenas pedidos próprios'}
        </span>
        <span className="ml-auto text-mist tabular-nums">
          A mostrar {tickets.length} de {allTickets.length}
        </span>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-sand p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setStatusFilter('')}
            className={`min-h-11 rounded-lg px-3 py-2 text-xs font-medium ${
              statusFilter === '' ? 'bg-pine text-sand' : 'bg-sand-muted text-ink'
            }`}
          >
            Todos os estados ({allTickets.length})
          </button>
          {TICKET_STATUSES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-11 rounded-lg px-3 py-2 text-xs font-medium ${
                statusFilter === st ? 'bg-pine text-sand' : 'bg-sand-muted text-ink'
              }`}
            >
              {TICKET_STATUS_LABEL[st]} ({countByStatus(st)})
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {board?.canViewAll ? (
            <label className="flex items-center gap-2 text-xs font-medium text-ink">
              Setor responsável
            <select
              aria-label="Filtrar por setor responsável"
              value={sectorFilter}
              onChange={(event) => setSectorFilter(event.target.value as TicketSector | '')}
              className="min-h-11 rounded-lg border border-line bg-paper px-2.5 text-sm text-ink"
            >
              <option value="">Todos os setores</option>
              {TICKET_SECTORS.map((sector) => (
                <option key={sector} value={sector}>
                  {SECTOR_LABEL[sector]}
                </option>
              ))}
            </select>
            </label>
          ) : null}
          <label className="inline-flex items-center gap-1.5 text-xs text-ink">
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(event) => setOnlyMine(event.target.checked)}
              className="size-4 rounded border-line"
            />
            Apenas os meus pedidos
          </label>
        </div>
      </div>

      {/* Conteúdo: Tabela ou Cartões */}
      {loading && !board ? (
        <div className="rounded-xl border border-line bg-sand p-6 text-sm text-mist">A carregar tickets…</div>
      ) : viewMode === 'table' ? (
        <DataTable columns={columns} rows={tickets} density="compact" emptyMessage="Nenhum ticket neste filtro." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
          {CARD_COLUMNS.filter((col) => tickets.some((item) => item.status === col.status)).map((col) => {
            const colItems = tickets.filter((item) => item.status === col.status)
            return (
              <section key={col.status} className="flex flex-col gap-3 rounded-xl border border-line bg-sand p-3">
                <header className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink">{col.title}</h2>
                  <StatusBadge tone={TICKET_STATUS_TONE[col.status]}>{colItems.length}</StatusBadge>
                </header>
                <div className="flex flex-col gap-2">
                  {colItems.length === 0 ? (
                    <p className="rounded-lg bg-paper p-3 text-xs text-mist">Sem tickets neste estado.</p>
                  ) : (
                    colItems.map((item) => (
                      <article
                        key={item.id}
                        className="flex flex-col gap-2 rounded-lg border border-line bg-paper p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-mono text-xs text-mist tabular-nums">{item.code}</span>
                          {item.requiredTotal > 0 ? (
                            <span className="text-xs font-medium text-pine tabular-nums">
                              {item.requiredDone}/{item.requiredTotal}
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => void openDetail(item.id)}
                          className="text-left text-sm font-medium text-ink hover:underline"
                        >
                          {item.title}
                        </button>
                        {item.residentSafeLabel || item.roomCode ? (
                          <p className="text-xs text-mist">
                            {[item.residentSafeLabel, item.roomCode ? `Quarto ${item.roomCode}` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        ) : null}
                        <p className="text-xs text-mist">Responsável: {item.sectors.map((sector) => SECTOR_LABEL[sector]).join(' · ')} · {Math.max(0, Math.floor((Date.now() - new Date(item.createdAt).getTime()) / 86400000))} d em aberto · sem prazo registado</p>
                        <div className="flex flex-wrap gap-1">
                          {item.sectors.map((sector) => (
                            <StatusBadge key={sector} tone="neutral">
                              {SECTOR_LABEL[sector]}
                            </StatusBadge>
                          ))}
                        </div>
                        <div className="mt-1 flex justify-end">
                          <Btn
                            size="sm"
                            tone={item.canConfirmOrReopen ? 'primary' : 'ghost'}
                            onClick={() => void openDetail(item.id)}
                          >
                            {item.canConfirmOrReopen ? 'Confirmar / Devolver' : 'Abrir detalhe'}
                          </Btn>
                        </div>
                      </article>
                    ))
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {/* Sheet de Detalhe do Ticket */}
      <Sheet
        open={selectedId !== null}
        title={detail ? `${detail.code} · ${detail.title}` : 'Detalhe do Ticket'}
        side="right"
        onClose={() => {
          setSelectedId(null)
          setDetail(null)
        }}
      >
        {detailLoading || !detail ? (
          <div className="p-4 text-sm text-mist">A carregar detalhe…</div>
        ) : (
          <div className="flex flex-col gap-5 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={TICKET_STATUS_TONE[detail.status]}>
                {TICKET_STATUS_LABEL[detail.status]}
              </StatusBadge>
              <StatusBadge tone="neutral">{CLOSURE_MODE_LABEL[detail.closureMode]}</StatusBadge>
              <StatusBadge tone="neutral">{SOURCE_LABEL[detail.source]}</StatusBadge>
            </div>

            {detail.residentSafeLabel || detail.roomCode ? (
              <div className="rounded-xl border border-line bg-paper p-3 text-sm">
                <span className="text-xs font-medium tracking-wider text-mist uppercase">Utente / Local</span>
                <p className="mt-0.5 font-medium text-ink">
                  {[detail.residentSafeLabel, detail.roomCode ? `Quarto ${detail.roomCode}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            ) : null}

            {detail.description ? (
              <div className="rounded-xl border border-line bg-paper p-3 text-sm text-ink">
                <span className="mb-1 block text-xs font-medium tracking-wider text-mist uppercase">
                  Descrição Geral
                </span>
                <p className="whitespace-pre-wrap">{detail.description}</p>
              </div>
            ) : null}

            {/* Banner de Fecho Duplo (A aguardar confirmação) */}
            {detail.status === 'aguardando_confirmacao' && detail.canConfirmOrReopen ? (
              <div className="flex flex-col gap-3 rounded-xl border border-line bg-pine-subtle p-4">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-pine" />
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Confirmação de Fecho Pendente</h3>
                    <p className="text-xs text-mist">
                      {detail.isRequester
                        ? 'O setor executor terminou o trabalho. Confirme o fecho ou devolva com motivo.'
                        : 'Pode confirmar em substituição de quem abriu, registando o motivo em auditoria.'}
                    </p>
                  </div>
                </div>
                {showSubstitutionBox && !detail.isRequester ? (
                  <Field
                    label="Motivo da confirmação em substituição"
                    name="substitutionReason"
                    value={substitutionReason}
                    onChange={(event) => setSubstitutionReason(event.target.value)}
                    placeholder="Ex.: Requerente ausente em férias; validado pela Direção."
                  />
                ) : null}
                {showReopenBox ? (
                  <div className="flex flex-col gap-2">
                    <Field
                      label="Motivo para devolver / reabrir"
                      name="reopenReason"
                      value={reopenReason}
                      onChange={(event) => setReopenReason(event.target.value)}
                      placeholder="Indique o que falta corrigir ou confirmar."
                    />
                    <div className="flex gap-2">
                      <Btn size="sm" tone="danger" disabled={busyAction} onClick={() => void handleReopen()}>
                        Confirmar devolução
                      </Btn>
                      <Btn size="sm" tone="neutral" onClick={() => setShowReopenBox(false)}>
                        Cancelar
                      </Btn>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Btn size="sm" tone="primary" disabled={busyAction} onClick={() => void handleConfirmClosure()}>
                      <CheckCircle2 className="size-4" />
                      Confirmar Fecho
                    </Btn>
                    <Btn size="sm" tone="neutral" disabled={busyAction} onClick={() => setShowReopenBox(true)}>
                      <RotateCcw className="size-4" />
                      Devolver / Reabrir
                    </Btn>
                  </div>
                )}
              </div>
            ) : null}

            {/* Ações de transição do ticket */}
            {detail.status !== 'concluido' && detail.status !== 'cancelado' ? (
              <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3">
                <span className="text-xs font-medium tracking-wider text-mist uppercase">Ações do Ticket</span>
                <div className="flex flex-wrap gap-2">
                  {detail.status === 'aberto' && detail.canManageAnySubtask ? (
                    <Btn
                      size="sm"
                      tone="primary"
                      disabled={busyAction}
                      onClick={() => void handleTransition('em_curso')}
                    >
                      Iniciar execução
                    </Btn>
                  ) : null}
                  {detail.status === 'em_curso' && detail.canManageAnySubtask ? (
                    <>
                      <Btn
                        size="sm"
                        tone="primary"
                        disabled={
                          busyAction || (detail.requiredTotal > 0 && detail.requiredDone < detail.requiredTotal)
                        }
                        onClick={() =>
                          void handleTransition(
                            detail.closureMode === 'internal' ? 'concluido' : 'aguardando_confirmacao',
                          )
                        }
                      >
                        {detail.closureMode === 'internal' ? 'Concluir ticket' : 'Enviar para confirmação'}
                      </Btn>
                      <Btn size="sm" tone="neutral" disabled={busyAction} onClick={() => setShowInfoBox(true)}>
                        Pedir informação
                      </Btn>
                    </>
                  ) : null}
                  {detail.status === 'aguardando_info' ? (
                    <Btn
                      size="sm"
                      tone="primary"
                      disabled={busyAction}
                      onClick={() => void handleTransition('em_curso')}
                    >
                      Retomar execução
                    </Btn>
                  ) : null}
                  {detail.canCancel ? (
                    <Btn size="sm" tone="danger" disabled={busyAction} onClick={() => setShowCancelBox(true)}>
                      Cancelar ticket
                    </Btn>
                  ) : null}
                </div>
                {detail.status === 'em_curso' &&
                detail.requiredTotal > 0 &&
                detail.requiredDone < detail.requiredTotal ? (
                  <p className="text-xs text-mist">
                    Conclua todas as sub-tarefas obrigatórias ({detail.requiredDone}/{detail.requiredTotal}) antes de
                    fechar ou enviar para confirmação.
                  </p>
                ) : null}
                {showInfoBox ? (
                  <div className="mt-2 flex flex-col gap-2">
                    <Field
                      label="Que informação é necessária?"
                      name="infoReason"
                      value={infoReason}
                      onChange={(event) => setInfoReason(event.target.value)}
                    />
                    <div className="flex gap-2">
                      <Btn
                        size="sm"
                        tone="primary"
                        disabled={busyAction}
                        onClick={() => void handleTransition('aguardando_info', infoReason)}
                      >
                        Pausar e pedir info
                      </Btn>
                      <Btn size="sm" tone="neutral" onClick={() => setShowInfoBox(false)}>
                        Fechar
                      </Btn>
                    </div>
                  </div>
                ) : null}
                {showCancelBox ? (
                  <div className="mt-2 flex flex-col gap-2">
                    <Field
                      label="Motivo obrigatório do cancelamento"
                      name="cancelReason"
                      value={cancelReason}
                      onChange={(event) => setCancelReason(event.target.value)}
                    />
                    <div className="flex gap-2">
                      <Btn size="sm" tone="danger" disabled={busyAction} onClick={() => void handleCancel()}>
                        Confirmar cancelamento
                      </Btn>
                      <Btn size="sm" tone="neutral" onClick={() => setShowCancelBox(false)}>
                        Voltar
                      </Btn>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Sub-tarefas por setor */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-ink">Sub-tarefas por Setor</h3>
                <span className="text-xs font-medium text-mist tabular-nums">
                  {detail.requiredDone}/{detail.requiredTotal} concluídas
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {detail.subtasks.map((st) => (
                  <div key={st.id} className="rounded-xl border border-line bg-paper p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StatusBadge tone="neutral">{SECTOR_LABEL[st.sector]}</StatusBadge>
                        <StatusBadge tone={SUBTASK_STATUS_TONE[st.status]}>
                          {SUBTASK_STATUS_LABEL[st.status]}
                        </StatusBadge>
                      </div>
                      {st.canManage && detail.status !== 'concluido' && detail.status !== 'cancelado' ? (
                        <div className="flex gap-1">
                          {st.status !== 'em_curso' && st.status !== 'concluida' ? (
                            <Btn
                              size="sm"
                              tone="neutral"
                              disabled={busyAction}
                              onClick={() => void handleSubtaskChange(st.id, 'em_curso')}
                            >
                              Em curso
                            </Btn>
                          ) : null}
                          {st.status !== 'concluida' ? (
                            <Btn
                              size="sm"
                              tone="primary"
                              disabled={busyAction}
                              onClick={() => void handleSubtaskChange(st.id, 'concluida')}
                            >
                              Concluir
                            </Btn>
                          ) : (
                            <Btn
                              size="sm"
                              tone="neutral"
                              disabled={busyAction}
                              onClick={() => void handleSubtaskChange(st.id, 'em_curso')}
                            >
                              Reabrir
                            </Btn>
                          )}
                        </div>
                      ) : null}
                    </div>
                    <p className="mt-2 flex items-center gap-1 text-sm font-medium text-ink">
                      {st.titleRedacted ? <Lock className="size-3.5 shrink-0 text-mist" /> : null}
                      {st.title}
                    </p>
                    {st.titleRedacted ? (
                      <p className="mt-1 text-xs text-mist">
                        Título e indicações visíveis apenas para {SECTOR_LABEL[st.sector]} e Direção.
                      </p>
                    ) : null}
                    {st.sectorInstructions ? (
                      <div className="mt-2 rounded-lg border border-line bg-sand p-2.5 text-xs text-ink">
                        <span className="mb-1 flex items-center gap-1 font-medium text-mist">
                          <Lock className="size-3.5" />
                          Indicações restritas a {SECTOR_LABEL[st.sector]} e Direção
                        </span>
                        <p className="whitespace-pre-wrap">{st.sectorInstructions}</p>
                      </div>
                    ) : st.instructionsRedacted ? (
                      <p className="mt-2 flex items-center gap-1 text-xs text-mist">
                        <Lock className="size-3.5" />
                        Indicações privadas visíveis apenas para {SECTOR_LABEL[st.sector]} e Direção.
                      </p>
                    ) : null}
                    {st.completedByName ? (
                      <p className="mt-1.5 text-xs text-mist">
                        Concluída por {st.completedByName} em {formatPtDateTime(st.completedAt)}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>

            {/* Histórico e Comentários */}
            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-ink">Histórico e Comentários</h3>
              <div className="flex flex-col gap-2">
                {detail.comments.length === 0 ? (
                  <p className="text-xs text-mist">Sem comentários registados.</p>
                ) : (
                  detail.comments.map((c) => (
                    <div key={c.id} className="rounded-lg border border-line bg-paper p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-mist">
                        <span className="font-medium text-ink">{c.authorName}</span>
                        <div className="flex items-center gap-1.5">
                          {c.visibility === 'sector_only' && c.sector ? (
                            <StatusBadge tone="neutral">Privado · {SECTOR_LABEL[c.sector]}</StatusBadge>
                          ) : null}
                          {c.kind === 'reopen' ? <StatusBadge tone="warn">Devolvido</StatusBadge> : null}
                          <span className="tabular-nums">{formatPtDateTime(c.createdAt)}</span>
                        </div>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm text-ink">{c.body}</p>
                    </div>
                  ))
                )}
              </div>

              {detail.status !== 'concluido' && detail.status !== 'cancelado' ? (
                <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3">
                  <textarea
                    rows={3}
                    value={commentBody}
                    onChange={(event) => setCommentBody(event.target.value)}
                    placeholder="Escreva uma atualização ou observação…"
                    className="w-full rounded-lg border border-line bg-sand p-2.5 text-sm text-ink"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Visibilidade do comentário"
                        value={commentVisibility}
                        onChange={(event) => setCommentVisibility(event.target.value as 'general' | 'sector_only')}
                        className="h-9 rounded-lg border border-line bg-sand px-2.5 text-xs text-ink"
                      >
                        <option value="general">Visível a todos os envolvidos</option>
                        <option value="sector_only">Privado do setor</option>
                      </select>
                      {commentVisibility === 'sector_only' && board?.canViewAll ? (
                        <select
                          aria-label="Setor do comentário privado"
                          value={commentSector}
                          onChange={(event) => setCommentSector(event.target.value as TicketSector | '')}
                          className="h-9 rounded-lg border border-line bg-sand px-2.5 text-xs text-ink"
                        >
                          <option value="">Direção</option>
                          {TICKET_SECTORS.map((s) => (
                            <option key={s} value={s}>
                              {SECTOR_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                    <Btn size="sm" tone="primary" disabled={busyAction || !commentBody.trim()} onClick={() => void handleAddComment()}>
                      Publicar
                    </Btn>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        )}
      </Sheet>

      {/* Sheet de Novo Ticket */}
      <Sheet open={newOpen} title="Novo Ticket Interno" side="right" onClose={() => setNewOpen(false)}>
        <div className="flex flex-col gap-4 p-4">
          <div>
            <span className="mb-2 block text-xs font-medium tracking-wider text-mist uppercase">
              Modelos mais usados (últimos 90 dias)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(board?.templates ?? []).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    selectedTemplate?.id === tpl.id
                      ? 'border-pine bg-pine text-sand'
                      : 'border-line bg-paper text-ink hover:bg-sand-muted'
                  }`}
                >
                  {tpl.isAvaria ? <Wrench className="size-3.5" /> : <ClipboardList className="size-3.5" />}
                  {tpl.name}
                  {tpl.usage90d > 0 ? <span className="opacity-75 tabular-nums">({tpl.usage90d})</span> : null}
                </button>
              ))}
            </div>
          </div>

          {selectedTemplate?.isAvaria ? (
            <div className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-3">
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={avariaCoordinates}
                  onChange={(event) => setAvariaCoordinates(event.target.checked)}
                  className="mt-1 size-4 rounded border-line"
                />
                <span>
                  <strong>Afeta outros setores / exige coordenação</strong>
                  <span className="mt-0.5 block text-xs text-mist">
                    Ative se for necessário interditar quarto ou alinhar Enfermagem, Cuidados ou Receção.
                  </span>
                </span>
              </label>
              {!avariaCoordinates ? (
                <div className="flex flex-col gap-2">
                  <Notice tone="warn">
                    Para avarias simples sem impacto noutros setores, abra diretamente uma Ordem de Manutenção para
                    manter stock e custos integrados.
                  </Notice>
                  <Link
                    to="/estrutura"
                    search={{ tab: 'ordens' }}
                    onClick={() => setNewOpen(false)}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-pine px-4 text-sm font-medium text-sand"
                  >
                    <Wrench className="size-4" />
                    Ir para Ordens de Manutenção
                  </Link>
                </div>
              ) : null}
            </div>
          ) : null}

          {!selectedTemplate?.isAvaria || avariaCoordinates ? (
            <>
              <Field
                label="Título do pedido"
                name="title"
                value={newTitle}
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder="Ex.: Preparação de quarto para nova admissão"
              />
              <label className="block text-sm text-ink">
                <span className="mb-1.5 block font-medium">Descrição geral (neutra — sem dados clínicos sensíveis)</span>
                <textarea
                  rows={3}
                  value={newDescription}
                  onChange={(event) => setNewDescription(event.target.value)}
                  placeholder="Resumo operacional visível a todos os setores envolvidos."
                  className="w-full rounded-lg border border-line bg-paper p-2.5 text-sm text-ink"
                />
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label="Utente (Pronome + Último Nome)"
                  name="residentSafeLabel"
                  value={newResidentLabel}
                  onChange={(event) => setNewResidentLabel(event.target.value)}
                  placeholder="Ex.: Sr. Ferreira"
                />
                <Field
                  label="Quarto"
                  name="roomCode"
                  value={newRoomCode}
                  onChange={(event) => setNewRoomCode(event.target.value)}
                  placeholder="Ex.: Q-104"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-sm font-medium text-ink">Setores destinatários</span>
                <div className="grid grid-cols-2 gap-2">
                  {TICKET_SECTORS.map((sector) => (
                    <label
                      key={sector}
                      className="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-sm text-ink"
                    >
                      <input
                        type="checkbox"
                        checked={newSectors.includes(sector)}
                        onChange={() => toggleSector(sector)}
                        className="size-4 rounded border-line"
                      />
                      {SECTOR_LABEL[sector]}
                    </label>
                  ))}
                </div>
              </div>

              {newSectors.length > 0 ? (
                <div className="rounded-xl border border-line bg-paper p-3">
                  <button
                    type="button"
                    onClick={() => setShowSectorNotes((prev) => !prev)}
                    className="flex w-full items-center justify-between text-left text-sm font-medium text-ink"
                  >
                    <span>Indicações privadas por setor (opcional)</span>
                    <span className="text-xs text-mist">{showSectorNotes ? 'Ocultar' : 'Mostrar'}</span>
                  </button>
                  {showSectorNotes ? (
                    <div className="mt-3 flex flex-col gap-3">
                      {newSectors.map((sector) => (
                        <label key={sector} className="block text-xs text-ink">
                          <span className="mb-1 block font-medium text-mist">
                            Só {SECTOR_LABEL[sector]} e Direção veem:
                          </span>
                          <textarea
                            rows={2}
                            value={newSectorNotes[sector] ?? ''}
                            onChange={(event) =>
                              setNewSectorNotes((prev) => ({ ...prev, [sector]: event.target.value }))
                            }
                            className="w-full rounded-lg border border-line bg-sand p-2 text-sm text-ink"
                          />
                        </label>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <Btn tone="neutral" onClick={() => setNewOpen(false)}>
                  Cancelar
                </Btn>
                <Btn
                  tone="primary"
                  disabled={busyAction || !newTitle.trim() || newSectors.length === 0}
                  onClick={() => void handleCreate()}
                >
                  Criar Ticket
                </Btn>
              </div>
            </>
          ) : null}
        </div>
      </Sheet>
    </div>
  )
}
