import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (path: string) => readFileSync(path, 'utf8')

test('transversal mobile: menu inferior, tabelas em cartões e pesquisa etiquetada', () => {
  const shell = source('src/ui/AppShell.tsx')
  const table = source('src/ui/DataTable.tsx')
  const search = source('src/ui/SearchField.tsx')
  const tokens = source('src/ui/tokens.css')

  assert.match(shell, /Navegação móvel/)
  assert.match(shell, /Enfermaria/)
  assert.match(shell, /Presenças/)
  assert.match(table, /data-label=\{column\.header \|\| 'Ações'\}/)
  assert.match(table, /EmptyState/)
  assert.match(table, /LoadingState/)
  assert.match(search, /visibleLabel/)
  assert.match(tokens, /@media screen and \(max-width: 767px\)/)
  assert.match(tokens, /\.responsive-table td::before/)
})

test('abas principais sublinhadas e subabas em pílula têm níveis distintos', () => {
  assert.match(source('src/modules/rh/routes/RhPage.tsx'), /border-b-\[3px\]/)
  assert.match(source('src/modules/rh/routes/AttendancePanel.tsx'), /rounded-full bg-sand-muted/)
  assert.doesNotMatch(source('src/modules/rh/routes/RhPage.tsx'), /<h2[^>]*>\{current\.title\}<\/h2>/)
})
