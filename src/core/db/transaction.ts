import type { QueryResultRow } from 'pg'
import { getPool } from './pool.ts'

const transactionBrand: unique symbol = Symbol('geras.transaction')

export type Transaction = {
  readonly [transactionBrand]: true
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>
}

export function isTransaction(value: unknown): value is Transaction {
  return (
    typeof value === 'object' &&
    value !== null &&
    transactionBrand in value &&
    (value as Transaction)[transactionBrand] === true
  )
}

export async function withTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  const tx: Transaction = {
    [transactionBrand]: true,
    async query<T extends QueryResultRow = QueryResultRow>(sql: string, params: readonly unknown[] = []) {
      const result = await client.query<T>(sql, params as unknown[])
      return result.rows
    },
  }
  try {
    await client.query('BEGIN')
    const value = await fn(tx)
    await client.query('COMMIT')
    return value
  } catch (error) {
    // ADR-0004: vários efeitos ou nenhum. Se a função lançar, a transação recua.
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
