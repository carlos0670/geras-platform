export type PendingCare = {
  clientEventUuid: string
  residentId: string
  kind: string
  summary: string
  occurredAt: string
  tempTenths: number | null
}

const DB_NAME = 'geras-pda'
const STORE = 'outbox'

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'clientEventUuid' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('fila indisponível'))
  })
}

export async function enqueueCare(item: PendingCare): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await database()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(item)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('fila indisponível'))
  })
  db.close()
}

export async function listPendingCare(): Promise<PendingCare[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await database()
  const rows = await new Promise<PendingCare[]>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const request = tx.objectStore(STORE).getAll()
    request.onsuccess = () => resolve((request.result as PendingCare[]) ?? [])
    request.onerror = () => reject(request.error ?? new Error('fila indisponível'))
  })
  db.close()
  return rows
}

export async function removePendingCare(clientEventUuid: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await database()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(clientEventUuid)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('fila indisponível'))
  })
  db.close()
}
