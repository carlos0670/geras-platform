import { getPool } from '../db/pool.ts'
import { requireSecretsKey } from '../crypto/secrets.ts'
import { createStorage, verifyStorageUrl } from './index.ts'

const ALLOWED_MIME = new Map<string, string>([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
])

const KEY_PATTERN = /^facilities\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\/[A-Za-z0-9._/-]+$/

function denied(status: 403 | 404, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function matchesMagic(mime: string, body: Buffer): boolean {
  if (mime === 'image/png') {
    return body.length >= 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }
  if (mime === 'image/jpeg') {
    return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff
  }
  if (mime === 'image/webp') {
    return (
      body.length >= 12 &&
      body.subarray(0, 4).toString('ascii') === 'RIFF' &&
      body.subarray(8, 12).toString('ascii') === 'WEBP'
    )
  }
  return false
}

export async function handleStorageGet(request: Request): Promise<Response> {
  if (!verifyStorageUrl(request.url, requireSecretsKey())) {
    return denied(403, 'assinatura inválida')
  }
  const key = new URL(request.url).searchParams.get('key') ?? ''
  if (key.includes('..') || !KEY_PATTERN.test(key)) return denied(403, 'assinatura inválida')
  const facilityId = KEY_PATTERN.exec(key)?.[1]
  const extension = key.split('.').pop()?.toLowerCase() ?? ''
  const extensionMime = ALLOWED_MIME.get(extension)
  if (!facilityId || !extensionMime) return denied(403, 'tipo recusado')

  // ADR-0002: o facility_id está na chave assinada, não num parâmetro solto.
  const found = await getPool().query<{ mime_type: string }>(
    `SELECT mime_type
     FROM attachments
     WHERE facility_id = $1 AND storage_key = $2`,
    [facilityId, key],
  )
  const storedMime = found.rows[0]?.mime_type
  if (storedMime && storedMime !== extensionMime) return denied(403, 'tipo recusado')
  const mime = storedMime && ALLOWED_MIME.has(extension) ? storedMime : extensionMime
  if (!ALLOWED_MIME.has(extension) || (storedMime && storedMime !== mime)) return denied(403, 'tipo recusado')

  let body: Buffer
  try {
    body = await createStorage().get(key)
  } catch (error) {
    const code = typeof error === 'object' && error && 'code' in error ? (error as { code: unknown }).code : ''
    if (code === 'ENOENT') return denied(404, 'ficheiro em falta')
    throw error
  }
  if (!matchesMagic(mime, body)) return denied(403, 'tipo recusado')

  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=60',
    },
  })
}
