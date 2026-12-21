import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { closePool, getPool, withTransaction } from '../../src/core/db/index.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'

after(async () => {
  await closePool()
})

test('ADR-0004: rollback e CHECKs de férias, trocas e escala', async () => {
  // ADR-0004
  const sql = readFileSync('docs/SCHEMA.sql', 'utf8')
  assert.match(sql, /CREATE TABLE vacation_requests[\s\S]*CHECK \(status IN \('pedido', 'aprovado', 'recusado', 'cancelado'\)\)/)
  assert.match(sql, /CREATE TABLE shift_swaps[\s\S]*CHECK \(status IN \('proposta', 'aceite', 'recusada', 'confirmada'\)\)/)
  assert.match(sql, /CREATE TABLE scale_cells[\s\S]*CHECK \(cell_code IN \('M', 'T', 'N', 'D', 'G', 'DSR', 'DSC', 'FER', 'AUS'\)\)/)
  const imports = readFileSync(new URL(import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('import '))
  assert.equal(imports.some((line) => line.includes('modules/rh/service')), false)

  await assert.rejects(
    () =>
      withTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO audit_log (facility_id, action, entity_type) VALUES ($1, 'adr-0004-probe', 'probe')`,
          [FACILITY_ID],
        )
        throw new Error('recuar')
      }),
    /recuar/,
  )
  const left = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND action = 'adr-0004-probe'`,
    [FACILITY_ID],
  )
  assert.equal(left.rows[0]?.n, '0')
})
