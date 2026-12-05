import { closePool, getPool, withTransaction } from '../src/core/db/index.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'

let threw = false
try {
  await withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO audit_log (facility_id, action, entity_type)
       VALUES ($1, 'rollback-probe', 'probe')`,
      [FACILITY_ID],
    )
    const visible = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND action = 'rollback-probe'`,
      [FACILITY_ID],
    )
    if (visible[0]?.n !== '1') {
      throw new Error('a inserção não ficou visível dentro da transação')
    }
    throw new Error('falha provocada')
  })
} catch (error) {
  if (!(error instanceof Error) || error.message !== 'falha provocada') throw error
  threw = true
}

if (!threw) throw new Error('a transação não lançou')

const left = await getPool().query<{ n: string }>(
  `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND action = 'rollback-probe'`,
  [FACILITY_ID],
)
if (left.rows[0]?.n !== '0') {
  throw new Error('a linha ficou depois do rollback')
}

console.log('rollback confirmado')
await closePool()
