import type { ReactNode } from 'react'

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
}: {
  columns: Array<DataTableColumn<T>>
  rows: T[]
  density?: keyof typeof densityClass
}) {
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
                Sem registos
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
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
    </div>
  )
}
