import type { QueryResultRow } from 'pg'
import { getPool } from './pool.ts'
import type { Transaction } from './transaction.ts'

export type TenantContext = {
  facilityId: string
}

export function requireFacilityId(ctx: Partial<TenantContext> | undefined): string {
  // ADR-0002: o facility_id sai do contexto autenticado, nunca de um id solto no body.
  const facilityId = ctx?.facilityId?.trim()
  if (!facilityId) {
    throw new Error('facilityId em falta no contexto')
  }
  return facilityId
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  ctx: TenantContext,
  sql: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const facilityId = requireFacilityId(ctx)
  const result = await getPool().query<T>(sql, [facilityId, ...params])
  return result.rows
}

export async function queryInTransaction<T extends QueryResultRow = QueryResultRow>(
  tx: Transaction,
  ctx: TenantContext,
  sql: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const facilityId = requireFacilityId(ctx)
  return tx.query<T>(sql, [facilityId, ...params])
}

export async function findFacilityById(facilityId: string): Promise<{
  id: string
  name: string
  brand_primary_hex: string
  brand_primary_deep_hex: string
  brand_subtle_hex: string
  brand_paper_hex: string
} | null> {
  const id = requireFacilityId({ facilityId })
  // ADR-0002: só a facility da sessão já validada. A tabela não é varrida.
  const result = await getPool().query<{
    id: string
    name: string
    brand_primary_hex: string
    brand_primary_deep_hex: string
    brand_subtle_hex: string
    brand_paper_hex: string
  }>(
    `SELECT id, name, brand_primary_hex, brand_primary_deep_hex, brand_subtle_hex, brand_paper_hex
     FROM facilities
     WHERE id = $1`,
    [id],
  )
  return result.rows[0] ?? null
}
