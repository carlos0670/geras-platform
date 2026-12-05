import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('ADR-0006: idempotência do PDA e da fila de webhooks', () => {
  // ADR-0006
  const sql = readFileSync('docs/SCHEMA.sql', 'utf8')
  assert.match(
    sql,
    /CREATE UNIQUE INDEX uq_care_events_client_uuid\s+ON care_events \(facility_id, client_event_uuid\) WHERE client_event_uuid IS NOT NULL;/,
  )
  assert.match(sql, /CREATE TABLE webhook_inbound_queue[\s\S]*UNIQUE \(provider, external_id\)/)
})
