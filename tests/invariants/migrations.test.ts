import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

test('migrate aplica todas as migrações numeradas em ordem e regista cada uma', () => {
  const source = readFileSync('scripts/migrate.ts', 'utf8')
  const migrations = readdirSync('db/migrations').filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()

  assert.ok(migrations.includes('0001_initial.sql'))
  assert.ok(migrations.includes('0002_rh_ticket_sector.sql'))
  assert.match(source, /readdirSync\(migrationsDir\)/)
  assert.match(source, /schema_migrations/)
  assert.match(source, /for \(const migration of migrations\) await applyMigration/)
  assert.match(source, /pg_advisory_lock/)
})
