import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('ADR-0007: corte da folha e estados de extras', () => {
  // ADR-0007
  const sql = readFileSync('docs/SCHEMA.sql', 'utf8')
  assert.match(sql, /payroll_cutoff_day\s+INTEGER NOT NULL DEFAULT 20 CHECK \(payroll_cutoff_day BETWEEN 1 AND 31\)/)
  assert.match(
    sql,
    /CREATE TABLE overtime_requests[\s\S]*CHECK \(status IN \('pendente_aprovacao', 'aprovada', 'aprovada_parcial', 'rejeitada'\)\)/,
  )
  assert.match(sql, /CREATE TABLE timesheet_closings[\s\S]*CHECK \(status IN \('aberto', 'em_revisao', 'fechado'\)\)/)
  const imports = readFileSync(new URL(import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('import '))
  assert.equal(imports.some((line) => line.includes('modules/rh/rules')), false)
})
