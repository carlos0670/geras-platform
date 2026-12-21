import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { openSecret, sealSecret, secretForUi } from '../../src/core/crypto/secrets.ts'

test('ADR-0005: cêntimos, basis points e cifra sem claro', () => {
  // ADR-0005
  const sql = readFileSync('docs/SCHEMA.sql', 'utf8')
  const tables = [...sql.matchAll(/CREATE TABLE \w+ \(([\s\S]*?)\n\);/g)]
  let cents = 0
  let bps = 0
  for (const match of tables) {
    for (const line of (match[1] ?? '').split('\n')) {
      const column = line.match(/^\s+([a-z_][a-z0-9_]*)\s+([A-Z]+)/)
      if (!column) continue
      const name = column[1] ?? ''
      const type = column[2] ?? ''
      if (name.endsWith('_cents')) {
        cents += 1
        assert.equal(type, 'BIGINT', name)
      }
      if (name.endsWith('_bps')) {
        bps += 1
        assert.equal(type, 'INTEGER', name)
      }
    }
  }
  assert.ok(cents > 0)
  assert.ok(bps > 0)
  assert.equal(sql.includes('FLOAT'), false)
  assert.equal(sql.includes('DOUBLE'), false)
  const initial = readFileSync('db/migrations/0001_initial.sql', 'utf8')
  assert.match(initial, /default_charge_cents BIGINT/)
  assert.match(initial, /unit_cost_cents\s+BIGINT NOT NULL DEFAULT 0/)
  assert.equal(initial.includes('FLOAT'), false)
  assert.equal(initial.includes('DOUBLE'), false)
  assert.equal(/DELETE\s+FROM\s+(stock_movements|resident_inventory_movements|resident_charges|resident_recurring_charges|supplier_bills)/i.test(initial), false)
  const imports = readFileSync(new URL(import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('import '))
  assert.equal(imports.some((line) => line.includes('adapters/')), false)

  const key = Buffer.alloc(32, 3)
  const plaintext = 'segredo-fiscal-WXYZ'
  const sealed = sealSecret(plaintext, key)
  assert.equal(openSecret(sealed, key), plaintext)
  const ui = secretForUi(sealed)
  const dumped = JSON.stringify(ui)
  assert.equal(dumped.includes(plaintext), false)
  assert.equal(dumped.includes(key.toString('base64')), false)
  assert.equal(ui.secrets_hint, 'WXYZ')
  assert.equal('secrets_ciphertext' in ui, false)
})
