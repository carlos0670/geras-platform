import { randomBytes } from 'node:crypto'
import { hashToken } from '../src/core/auth/token.ts'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const STAFF_ID = '00000000-0000-4000-8000-000000000020'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL em falta')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sql = readFileSync(resolve(root, 'db/seed/0001_minimo.sql'), 'utf8')
const pool = new Pool({ connectionString: databaseUrl })
const client = await pool.connect()
let refused = false

try {
  const existing = await client.query<{ n: string }>(
    'SELECT count(*)::text AS n FROM facilities',
  )
  if (Number(existing.rows[0]?.n) > 0) {
    console.error('já existe uma facility; seed recusado')
    refused = true
  } else {
    await client.query('BEGIN')
    await client.query(sql)
    if (process.argv.includes('--issue-password-link')) {
      const token = randomBytes(32).toString('base64url')
      const tokenHash = hashToken(token)
      await client.query(
        `INSERT INTO password_links (facility_id, staff_id, token_hash, purpose, expires_at)
         VALUES ($1, $2, $3, 'initial_setup', now() + interval '7 days')`,
        [FACILITY_ID, STAFF_ID, tokenHash],
      )
      console.log(`password_link token (uma vez): ${token}`)
    }
    await client.query('COMMIT')
    console.log('seed mínimo aplicado')
  }
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  client.release()
  await pool.end()
}

if (refused) process.exit(1)
