import { createHmac, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { loadEnv, type StorageDriver } from '../../config/env.ts'
import { requireSecretsKey } from '../crypto/secrets.ts'

export type StorageAdapter = {
  put(key: string, body: Buffer): Promise<void>
  get(key: string): Promise<Buffer>
  delete(key: string): Promise<void>
  getSignedUrl(key: string, expiresInSeconds: number): Promise<string>
}

export type StorageConfig = {
  driver: StorageDriver
  localDir: string
  signingKey: Buffer
}

const PURPOSE = 'storage'

export function storageConfigFromEnv(): StorageConfig {
  const env = loadEnv()
  return {
    driver: env.storageDriver,
    localDir: env.storageLocalDir,
    signingKey: requireSecretsKey(),
  }
}

export function signStorageUrl(key: string, expiresAtEpochSeconds: number, signingKey: Buffer): string {
  const payload = `${PURPOSE}\n${key}\n${expiresAtEpochSeconds}`
  const sig = createHmac('sha256', signingKey).update(payload).digest('base64url')
  const params = new URLSearchParams({
    key,
    exp: String(expiresAtEpochSeconds),
    purpose: PURPOSE,
    sig,
  })
  return `/storage?${params.toString()}`
}

export function verifyStorageUrl(url: string, signingKey: Buffer, nowEpochSeconds = Math.floor(Date.now() / 1000)): boolean {
  const parsed = new URL(url, 'http://local')
  if (parsed.searchParams.get('purpose') !== PURPOSE) return false
  const key = parsed.searchParams.get('key')
  const exp = Number(parsed.searchParams.get('exp'))
  const sig = parsed.searchParams.get('sig')
  if (!key || !sig || !Number.isFinite(exp) || exp < nowEpochSeconds) return false
  const expected = createHmac('sha256', signingKey).update(`${PURPOSE}\n${key}\n${exp}`).digest('base64url')
  const left = Buffer.from(sig)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

function resolveInside(root: string, key: string): string {
  if (!key || key.includes('\0') || key.startsWith('/') || key.includes('\\')) {
    throw new Error('chave de storage inválida')
  }
  const full = resolve(root, key)
  if (full !== root && !full.startsWith(root + sep)) {
    throw new Error('chave de storage inválida')
  }
  return full
}

export function createLocalStorage(localDir: string, signingKey: Buffer): StorageAdapter {
  const root = resolve(localDir)
  return {
    async put(key, body) {
      const full = resolveInside(root, key)
      await mkdir(dirname(full), { recursive: true })
      await writeFile(full, body)
    },
    async get(key) {
      return readFile(resolveInside(root, key))
    },
    async delete(key) {
      await rm(resolveInside(root, key), { force: true })
    },
    async getSignedUrl(key, expiresInSeconds) {
      resolveInside(root, key)
      const expiresAt = Math.floor(Date.now() / 1000) + expiresInSeconds
      return signStorageUrl(key, expiresAt, signingKey)
    },
  }
}

export function createStorage(config: StorageConfig = storageConfigFromEnv()): StorageAdapter {
  if (config.driver === 's3' || config.driver === 'r2') {
    throw new Error(`adapter de storage ${config.driver} em falta`)
  }
  return createLocalStorage(config.localDir, config.signingKey)
}
