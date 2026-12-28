import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Inbox, LoaderCircle } from 'lucide-react'

export type DataTableColumn<T> = {
  key: string
  header: string
  align?: 'left' | 'right'
  numeric?: boolean
  cell: (row: T) => ReactNode
}

const densityClass = {
  standard: 'px-3 py-3 sm:h-12',
  compact: 'px-3 py-2.5 sm:h-9 sm:px-2 sm:py-1.5',
  comfortable: 'px-4 py-4 text-base sm:h-14',
  large: 'px-4 py-5 text-lg sm:h-16 [&_button]:min-h-12 [&_button]:px-5 [&_button]:text-base',
} as const

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-sand-muted px-4 py-8 text-center text-sm text-mist">
      <Inbox className="size-6 text-pine" aria-hidden="true" />
      <p>{children}</p>
    </div>
  )
}

export function LoadingState({ children = 'A carregar…' }: { children?: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-xl border border-line bg-sand-muted px-4 py-6 text-sm text-mist">
      <LoaderCircle className="size-5 animate-spin text-pine" aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}

export function DataTable<T>({
  columns,
  rows,
  density = 'standard',
  loading = false,
  emptyMessage = 'Sem registos.',
  pageSize,
  caption,
  rowKey,
}: {
  columns: Array<DataTableColumn<T>>
  rows: T[]
  density?: keyof typeof densityClass
  loading?: boolean
  emptyMessage?: string
  pageSize?: number
  caption?: string
  rowKey?: (row: T, index: number) => string
}) {
  const [page, setPage] = useState(1)
  const [printing, setPrinting] = useState(false)
  const totalPages = pageSize && pageSize > 0 ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1

  useEffect(() => {
    setPage((current) => Math.min(current, totalPages))
  }, [rows.length, totalPages])

  useEffect(() => {
    const beforePrint = () => setPrinting(true)
    const afterPrint = () => setPrinting(false)
    window.addEventListener('beforeprint', beforePrint)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('beforeprint', beforePrint)
      window.removeEventListener('afterprint', afterPrint)
    }
  }, [])

  const visibleRows = useMemo(() => {
    if (printing || !pageSize || pageSize <= 0) return rows
    const start = (page - 1) * pageSize
    return rows.slice(start, start + pageSize)
  }, [page, pageSize, printing, rows])

  const rangeStart = rows.length === 0 ? 0 : (page - 1) * (pageSize ?? rows.length) + 1
  const rangeEnd = rows.length === 0 ? 0 : Math.min(page * (pageSize ?? rows.length), rows.length)

  if (loading && rows.length === 0) return <LoadingState />
  if (rows.length === 0) return <EmptyState>{emptyMessage}</EmptyState>

  return (
    <div className="responsive-table-wrap overflow-hidden rounded-xl border border-line bg-sand sm:overflow-x-auto">
      <table className="responsive-table w-full border-collapse text-left text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="sticky top-0 z-10">
          <tr className="h-10 border-b border-line bg-sand text-xs font-semibold tracking-wider text-mist uppercase">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`px-3 ${column.align === 'right' ? 'text-right' : 'text-left'} ${column.numeric ? 'tabular-nums' : ''}`}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row, index) => (
            <tr key={rowKey?.(row, index) ?? index} className="border-b border-line last:border-b-0 hover:bg-sand-muted">
              {columns.map((column) => (
                <td
                  key={column.key}
                  data-label={column.header || 'Ações'}
                  className={`${densityClass[density]} align-top ${column.align === 'right' ? 'text-right' : 'text-left'} ${column.numeric ? 'tabular-nums' : ''}`}
                >
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-mist tabular-nums print:hidden">
        <span aria-live="polite">
          {rows.length} {rows.length === 1 ? 'registo' : 'registos'}
          {pageSize && rows.length > pageSize ? ` · a mostrar ${rangeStart}–${rangeEnd}` : ''}
        </span>
        {pageSize && pageSize > 0 && rows.length > pageSize ? (
          <div className="flex items-center gap-2">
            <button type="button" disabled={page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="min-h-11 rounded-lg border border-line px-3 disabled:opacity-50 sm:min-h-9">
              Anterior
            </button>
            <button type="button" disabled={page === totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} className="min-h-11 rounded-lg border border-line px-3 disabled:opacity-50 sm:min-h-9">
              Seguinte
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
