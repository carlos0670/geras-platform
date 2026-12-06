import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { requireFacilityId } from '../../src/core/db/query.ts'

const schema = readFileSync(resolve('docs/SCHEMA.sql'), 'utf8')

function walk(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry)
    if (statSync(full).isDirectory()) files.push(...walk(full))
    else files.push(full)
  }
  return files
}

test('ADR-0002: facility_id no schema e no helper', () => {
  // ADR-0002
  const tables = [...schema.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)]
  assert.equal(tables.length, 59)
  for (const match of tables) {
    const name = match[1] ?? ''
    const body = match[2] ?? ''
    if (name === 'facilities') {
      assert.equal(body.includes('facility_id'), false)
      continue
    }
    assert.match(body, /facility_id/, `${name} sem facility_id`)
    const column = body.split('\n').find((line) => /^\s+facility_id\b/.test(line)) ?? ''
    const mandatory = column.includes('NOT NULL') || column.includes('PRIMARY KEY')
    if (name === 'webhook_inbound_queue') {
      assert.equal(mandatory, false)
    } else {
      assert.equal(mandatory, true, `${name}.facility_id devia ser obrigatório`)
    }
  }

  assert.throws(() => requireFacilityId(undefined), /facilityId em falta/)
  assert.throws(() => requireFacilityId({ facilityId: '   ' }), /facilityId em falta/)

  for (const file of walk(resolve('src'))) {
    const text = readFileSync(file, 'utf8')
    assert.equal(/facilities[\s\S]{0,160}LIMIT\s+1|LIMIT\s+1[\s\S]{0,160}facilities/i.test(text), false, file)
  }

  const additive = readFileSync(resolve('db/migrations/0002_stock_utentes_baixas.sql'), 'utf8')
  const added = [...additive.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)]
  assert.deepEqual(added.map((match) => match[1]), ['resident_inventory', 'resident_inventory_movements'])
  for (const match of added) {
    const body = match[2] ?? ''
    assert.match(body, /facility_id\s+UUID NOT NULL/, `${match[1]} sem facility_id obrigatório`)
  }

  const ticketsMigration = readFileSync(resolve('db/migrations/0003_tickets.sql'), 'utf8')
  const ticketTables = [...ticketsMigration.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)]
  assert.deepEqual(
    ticketTables.map((match) => match[1]),
    ['ticket_templates', 'tickets', 'ticket_subtasks', 'ticket_comments'],
  )
  for (const match of ticketTables) {
    const body = match[2] ?? ''
    assert.match(body, /facility_id\s+UUID NOT NULL/, `${match[1]} sem facility_id obrigatório`)
  }
})
