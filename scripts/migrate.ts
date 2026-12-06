import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool, type PoolClient } from 'pg'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL em falta')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function applyColumnStep(
  client: PoolClient,
  label: string,
  file: string,
  tableName: string,
  columnName: string,
): Promise<void> {
  const sql = readFileSync(resolve(root, file), 'utf8')
  await client.query('BEGIN')
  try {
    const existing = await client.query<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
       ) AS present`,
      [tableName, columnName],
    )
    if (existing.rows[0]?.present) {
      await client.query('COMMIT')
      console.log(`${label} já existe; migração ignorada`)
      return
    }
    await client.query(sql)
    await client.query('COMMIT')
    console.log(`${label} aplicada`)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

async function applyStep(client: PoolClient, label: string, file: string, marker: string): Promise<void> {
  const sql = readFileSync(resolve(root, file), 'utf8')
  await client.query('BEGIN')
  try {
    const existing = await client.query<{ reg: string | null }>(
      'SELECT to_regclass($1) AS reg',
      [marker],
    )
    if (existing.rows[0]?.reg) {
      await client.query('COMMIT')
      console.log(`${label} já existe; migração ignorada`)
      return
    }
    await client.query(sql)
    await client.query('COMMIT')
    console.log(`${label} aplicada`)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

const pool = new Pool({ connectionString: databaseUrl })
const client = await pool.connect()

try {
  await applyStep(client, 'migração 0001', 'db/migrations/0001_initial.sql', 'public.facilities')
  await applyStep(client, 'migração 0002', 'db/migrations/0002_stock_utentes_baixas.sql', 'public.resident_inventory')
  await applyStep(client, 'migração 0003', 'db/migrations/0003_tickets.sql', 'public.tickets')
  await applyColumnStep(client, 'migração 0004', 'db/migrations/0004_staff_shift_duration.sql', 'staff', 'daily_shift_minutes')
  await applyColumnStep(client, 'migração 0005', 'db/migrations/0005_stay_regime.sql', 'residents', 'stay_regime')
} finally {
  client.release()
  await pool.end()
}
