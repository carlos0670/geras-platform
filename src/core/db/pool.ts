import { Pool, type PoolClient } from 'pg'
import { loadEnv } from '../../config/env.ts'

let pool: Pool | undefined

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: loadEnv().databaseUrl })
  }
  return pool
}

export async function closePool(): Promise<void> {
  if (!pool) return
  await pool.end()
  pool = undefined
}

export type { PoolClient }
