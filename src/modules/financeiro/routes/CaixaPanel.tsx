import { useEffect, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Link } from '@tanstack/react-router'
import { DataTable } from '../../../ui/DataTable.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { StatusBadge } from '../../../ui/StatusBadge.tsx'
import type { CashBoard } from '../schemas.ts'
import { formatEuros, formatIsoDate, lisbonToday } from './display-units.ts'
import { billLabel, billTone, invoiceLabel, invoiceTone } from './labels.ts'
import { loadCashFn } from './financeiro-fns.ts'

export function CaixaPanel() {
  const load = useServerFn(loadCashFn)
  const [board, setBoard] = useState<CashBoard | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const today = lisbonToday()

  useEffect(() => {
    let active = true
    void load().then((result) => {
      if (!active) return
      if (!result.ok) setMessage(result.message)
      else setBoard(result.board)
    })
    return () => {
      active = false
    }
  }, [load])

  return (
    <div className="flex flex-col gap-6">
      {message ? <Notice>{message}</Notice> : null}
      <p className="text-sm text-mist">Reconciliação: fechos fechados/exportados + faturas antigas em aberto − contas a pagar. Fechos em revisão não entram como recebível.</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          ['A receber (total)', board?.receivableCents ?? 0],
          ['Fechos por receber', board?.closingReceivableCents ?? 0],
          ['Faturas antigas por receber', board?.legacyReceivableCents ?? 0],
          ['A pagar', board?.payableCents ?? 0],
          ['Saldo em aberto', board?.netOpenCents ?? 0],
          ['Stock', board?.stockCents ?? 0],
        ].map(([label, value]) => (
          <article key={String(label)} className="rounded-xl border border-line bg-sand-muted p-4">
            <p className="text-sm text-mist">{label}</p>
            <p className="text-right text-2xl font-semibold tabular-nums">{formatEuros(Number(value))}</p>
          </article>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Fechos por receber</h3>
          <Link to="/financeiro" search={{ tab: 'faturacao' }} className="text-sm text-pine underline-offset-2 hover:underline">Gerir fechos</Link>
        </div>
        <DataTable
          columns={[
            { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
            { key: 'responsavel', header: 'Responsável', cell: (row) => row.responsibleName },
            { key: 'periodo', header: 'Período', numeric: true, cell: (row) => row.period },
            { key: 'venc', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
            { key: 'aberto', header: 'Em aberto', align: 'right', numeric: true, cell: (row) => formatEuros(row.openCents) },
            { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={row.status === 'exportado' ? 'brand' : 'warn'}>{row.status === 'exportado' ? 'Exportado' : 'Fechado'}</StatusBadge> },
          ]}
          rows={board?.closings ?? []}
          loading={board === null}
          emptyMessage="Sem fechos fechados por receber."
        />
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Faturas antigas a receber</h3>
          <Link to="/financeiro" search={{ tab: 'faturacao' }} className="text-sm text-pine underline-offset-2 hover:underline">Gerir fechos</Link>
        </div>
      <DataTable
        columns={[
          { key: 'doc', header: 'Fatura antiga', cell: (row) => row.number },
          { key: 'utente', header: 'Utente', cell: (row) => row.residentName },
          { key: 'venc', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
          { key: 'aberto', header: 'Em aberto', align: 'right', numeric: true, cell: (row) => formatEuros(row.openCents) },
          { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={invoiceTone(row.status)}>{invoiceLabel(row.status, row.dueOn, today)}</StatusBadge> },
        ]}
        rows={board?.invoices ?? []}
        loading={board === null}
        emptyMessage="Sem registos em aberto."
      />
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg">Contas a pagar</h3>
          <Link to="/financeiro" search={{ tab: 'compras' }} className="text-sm text-pine underline-offset-2 hover:underline">Gerir compras e serviços</Link>
        </div>
      <DataTable
        columns={[
          { key: 'fornecedor', header: 'Fornecedor', cell: (row) => row.supplierName },
          { key: 'doc', header: 'Fatura', cell: (row) => row.invoiceNumber },
          { key: 'venc', header: 'Vencimento', numeric: true, cell: (row) => formatIsoDate(row.dueOn) },
          { key: 'aberto', header: 'Em aberto', align: 'right', numeric: true, cell: (row) => formatEuros(row.openCents) },
          { key: 'estado', header: 'Estado', cell: (row) => <StatusBadge tone={billTone(row.status)}>{billLabel(row.status)}</StatusBadge> },
        ]}
        rows={board?.bills ?? []}
        loading={board === null}
        emptyMessage="Sem registos em aberto."
      />
      </div>
    </div>
  )
}
