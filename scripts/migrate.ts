import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL em falta')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sql = readFileSync(resolve(root, 'db/migrations/0001_initial.sql'), 'utf8')
const pool = new Pool({ connectionString: databaseUrl })
const client = await pool.connect()

try {
  await client.query('BEGIN')
  const existing = await client.query<{ reg: string | null }>(
    "SELECT to_regclass('public.facilities') AS reg",
  )
  if (existing.rows[0]?.reg) {
    await client.query('COMMIT')
    console.log('facilities já existe; migração 0001 ignorada')
  } else {
    await client.query(sql)
    await client.query('COMMIT')
    console.log('migração 0001 aplicada')
  }
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  client.release()
  await pool.end()
}
