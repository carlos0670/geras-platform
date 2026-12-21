import { useEffect, useMemo, useState, type ReactNode } from 'react'

export type DataTableColumn<T> = {
  key: string
  header: string
  align?: 'left' | 'right'
  numeric?: boolean
  cell: (row: T) => ReactNode
}

const densityClass = {
  standard: 'h-12 px-3 py-3',
  compact: 'h-9 px-2 py-1.5',
} as const

export function DataTable<T>({
  columns,
  rows,
  density = 'standard',
  loading = false,
  emptyMessage = 'Sem registos',
  pageSize,
}: {
  columns: Array<DataTableColumn<T>>
  rows: T[]
  density?: keyof typeof densityClass
  loading?: boolean
  emptyMessage?: string
  pageSize?: number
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

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-sand">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="sticky top-0 z-10">
          <tr className="h-10 border-b border-line bg-sand text-xs font-semibold tracking-wider text-mist uppercase">
            {columns.map((column) => (
              <th
                key={column.key}
                className={`px-3 ${column.align === 'right' ? 'text-right' : 'text-left'} ${column.numeric ? 'tabular-nums' : ''}`}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-3 py-6 text-mist">
                {loading ? 'A carregar…' : emptyMessage}
              </td>
            </tr>
          ) : (
            visibleRows.map((row, index) => (
              <tr key={index} className="border-b border-line last:border-b-0 hover:bg-sand-muted">
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={`${densityClass[density]} ${column.align === 'right' ? 'text-right' : 'text-left'} ${column.numeric ? 'tabular-nums' : ''}`}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {pageSize && pageSize > 0 && rows.length > pageSize ? (
        <div className="print:hidden flex items-center justify-between border-t border-line px-3 py-2 text-xs text-mist tabular-nums">
          <span>A mostrar {rangeStart}–{rangeEnd} de {rows.length}</span>
          <div className="flex items-center gap-2">
            <button type="button" disabled={page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="h-8 rounded-lg border border-line px-2 disabled:opacity-50">
              Anterior
            </button>
            <button type="button" disabled={page === totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} className="h-8 rounded-lg border border-line px-2 disabled:opacity-50">
              Seguinte
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
