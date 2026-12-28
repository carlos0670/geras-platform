import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool, type PoolClient } from 'pg'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL em falta')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = resolve(root, 'db/migrations')

type Migration = { name: string; sql: string; checksum: string }

function readMigrations(): Migration[] {
  return readdirSync(migrationsDir)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const sql = readFileSync(resolve(migrationsDir, name), 'utf8')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    })
}

async function ensureMigrationTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
}

async function markLegacyInitialMigration(client: PoolClient, migrations: Migration[]): Promise<void> {
  const initial = migrations.find((migration) => migration.name.startsWith('0001_'))
  if (!initial) return
  const existing = await client.query<{ reg: string | null }>('SELECT to_regclass($1) AS reg', [
    'public.facilities',
  ])
  if (!existing.rows[0]?.reg) return
  await client.query(
    `INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)
     ON CONFLICT (name) DO NOTHING`,
    [initial.name, initial.checksum],
  )
}

async function applyMigration(client: PoolClient, migration: Migration): Promise<void> {
  await client.query('BEGIN')
  try {
    const applied = await client.query<{ checksum: string }>(
      'SELECT checksum FROM schema_migrations WHERE name = $1 FOR UPDATE',
      [migration.name],
    )
    if (applied.rows[0]) {
      if (applied.rows[0].checksum !== migration.checksum) {
        throw new Error(`Migração ${migration.name} foi alterada depois de aplicada`)
      }
      await client.query('COMMIT')
      console.log(`migração ${migration.name} já aplicada; ignorada`)
      return
    }
    await client.query(migration.sql)
    await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
      migration.name,
      migration.checksum,
    ])
    await client.query('COMMIT')
    console.log(`migração ${migration.name} aplicada`)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

const pool = new Pool({ connectionString: databaseUrl })
const client = await pool.connect()

try {
  // Uma só execução de migrate de cada vez, mesmo com dois deploys em paralelo.
  await client.query('SELECT pg_advisory_lock(hashtext($1))', ['geras-platform:migrations'])
  try {
    const migrations = readMigrations()
    if (migrations.length === 0) throw new Error('Sem migrações em db/migrations')
    await ensureMigrationTable(client)
    await markLegacyInitialMigration(client, migrations)
    for (const migration of migrations) await applyMigration(client, migration)
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', ['geras-platform:migrations'])
  }
} finally {
  client.release()
  await pool.end()
}
