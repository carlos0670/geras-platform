import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeAudit } from '../src/core/audit/write-audit.ts'
import { openSecret, sealSecret, secretForUi } from '../src/core/crypto/secrets.ts'
import { closePool, getPool, withTransaction } from '../src/core/db/index.ts'
import { createStorage, verifyStorageUrl } from '../src/core/storage/index.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const key = Buffer.alloc(32, 9)
const plaintext = 'chave-de-integracao-ABCD'

const sealed = sealSecret(plaintext, key)
const opened = openSecret(sealed, key)
if (opened !== plaintext) throw new Error('a cifra não devolveu o original')
const ui = secretForUi(sealed)
const uiJson = JSON.stringify(ui)
if (uiJson.includes(plaintext) || uiJson.includes(key.toString('base64'))) {
  throw new Error('o objeto para a UI contém o claro ou a chave')
}
if (!('secrets_hint' in ui) || ui.secrets_hint !== 'ABCD') {
  throw new Error('o hint devia ser os últimos 4 caracteres')
}
console.log('cifra ok')

let outsideFailed = false
try {
  await writeAudit({}, { facilityId: FACILITY_ID, action: 'probe', entityType: 'probe' })
} catch (error) {
  outsideFailed = error instanceof Error && error.message.includes('transação')
}
if (!outsideFailed) throw new Error('writeAudit fora de transação devia falhar')

await withTransaction(async (tx) => {
  await writeAudit(tx, {
    facilityId: FACILITY_ID,
    action: 'mechanism-probe',
    entityType: 'probe',
    after: { ok: true },
  })
  const rows = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND action = 'mechanism-probe'`,
    [FACILITY_ID],
  )
  if (rows[0]?.n !== '1') throw new Error('a auditoria não ficou visível na transação')
  throw new Error('recuar auditoria')
}).catch((error: unknown) => {
  if (!(error instanceof Error) || error.message !== 'recuar auditoria') throw error
})

const left = await getPool().query<{ n: string }>(
  `SELECT count(*)::text AS n FROM audit_log WHERE facility_id = $1 AND action = 'mechanism-probe'`,
  [FACILITY_ID],
)
if (left.rows[0]?.n !== '0') throw new Error('a auditoria ficou depois do rollback')
console.log('auditoria ok')
await closePool()

const dir = await mkdtemp(join(tmpdir(), 'geras-storage-'))
let s3Threw = false
try {
  createStorage({ driver: 's3', localDir: dir, signingKey: key })
} catch (error) {
  s3Threw = error instanceof Error && error.message.includes('s3') && error.message.includes('em falta')
}
if (!s3Threw) throw new Error('s3 devia lançar adapter em falta')
if ((await readdir(dir)).length !== 0) throw new Error('s3 gravou no disco local')

const storage = createStorage({ driver: 'local', localDir: dir, signingKey: key })
await storage.put('notas/a.txt', Buffer.from('ola'))
const body = await storage.get('notas/a.txt')
if (body.toString() !== 'ola') throw new Error('get não devolveu o que put gravou')
const url = await storage.getSignedUrl('notas/a.txt', 60)
if (!verifyStorageUrl(url, key)) throw new Error('URL assinado não verifica')
await storage.delete('notas/a.txt')
let missing = false
try {
  await storage.get('notas/a.txt')
} catch {
  missing = true
}
if (!missing) throw new Error('delete não removeu o ficheiro')
console.log('storage ok')
